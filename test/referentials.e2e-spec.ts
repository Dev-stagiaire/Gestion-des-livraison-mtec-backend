import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In, Like } from 'typeorm';
import { Referential } from '../src/referentials/entities/referential.entity';
import { ReferentialValues } from '../src/referentials/entities/referential-values.entity';
import { Role } from '../src/role/entities/role.entity';
import { User } from '../src/user/entities/user.entity';
import { Vehicle } from '../src/vehicle/entities/vehicule.entity';
import { migrateLegacyReferentialColumns } from '../src/referentials/referential-bootstrap';
import { createApp } from './e2e-app';

describe('Referentials endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let tag: string;
  let admin: User;
  let reader: User;
  let adminRole: Role;
  let createdRole = false;
  let adminToken: string;
  let readerToken: string;

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const CODE = () => `E2E_${tag.toUpperCase()}`;

  beforeAll(async () => {
    app = await createApp();
    db = app.get(DataSource);
    tag = randomUUID().replace(/-/g, '').slice(0, 10);
    // Le rôle ADMIN est réutilisé s'il existe déjà dans la base de test
    const existing = await db.getRepository(Role).findOne({ where: { name: 'ADMIN' } });
    adminRole = existing ?? await db.getRepository(Role).save({ name: 'ADMIN', permissions: [] });
    createdRole = !existing;
    admin = await db.getRepository(User).save({ first_name: 'Admin', email: `adm.${tag}@example.test`, phone: `adm-${tag}`, password: 'x', role: adminRole });
    reader = await db.getRepository(User).save({ first_name: 'Reader', email: `rd.${tag}@example.test`, phone: `rd-${tag}`, password: 'x' });
    adminToken = await app.get(JwtService).signAsync({ sub: admin.id });
    readerToken = await app.get(JwtService).signAsync({ sub: reader.id });
  });

  afterAll(async () => {
    if (db) {
      const referentials = await db.getRepository(Referential).find({ where: { code: Like(`${CODE()}%`) }, withDeleted: true });
      const ids = referentials.map((r) => r.id);
      if (ids.length) {
        await db.getRepository(ReferentialValues).delete({ referentialId: In(ids) });
        await db.getRepository(Referential).delete({ id: In(ids) });
      }
      await db.getRepository(User).delete({ id: In([admin?.id, reader?.id].filter(Boolean)) });
      if (createdRole) await db.getRepository(Role).delete(adminRole.id);
    }
    await app?.close();
  });

  const createReferential = (suffix = '', kind = 'status') =>
    http().post('/referential/create').set(as(adminToken)).send({ kind, code: `${CODE()}${suffix}`.toLowerCase().replace(/_/g, ' '), name: `Réf ${tag}${suffix}` });

  it('should require a token', async () => {
    await http().get('/referential/find/all?limit=10&offset=0').expect(401);
  });

  it('should refuse the writes to a user who is not ADMIN', async () => {
    await http().post('/referential/create').set(as(readerToken)).send({ kind: 'status', code: `${CODE()}_X`, name: 'x' }).expect(403);
  });

  it('should validate the body and the query', async () => {
    await http().post('/referential/create').set(as(adminToken)).send({ kind: 'other', code: '', name: 'x' }).expect(400);
    await http().get('/referential/find/all?kind=other&limit=10&offset=0').set(as(adminToken)).expect(400);
    await http().get('/referential/find/all').set(as(adminToken)).expect(400);
  });

  it('should create a referential, list it by kind and search, then update and delete it', async () => {
    const created = await createReferential('_A').expect(201);
    expect(created.body).toEqual(expect.objectContaining({ code: `${CODE()}_A`, kind: 'status' }));

    await createReferential('_A').expect(409);

    const statuses = await http().get(`/referential/find/all?kind=status&search_term=${CODE()}&limit=10&offset=0`).set(as(readerToken)).expect(200);
    expect(statuses.body.data.map((r: Referential) => r.id)).toContain(created.body.id);
    const types = await http().get(`/referential/find/all?kind=type&search_term=${CODE()}&limit=10&offset=0`).set(as(readerToken)).expect(200);
    expect(types.body.count).toBe(0);

    await http().get(`/referential/find/${created.body.id}`).set(as(readerToken)).expect(200);
    const updated = await http().patch(`/referential/update/${created.body.id}`).set(as(adminToken)).send({ name: `Renommé ${tag}` }).expect(200);
    expect(updated.body.name).toBe(`Renommé ${tag}`);

    await http().delete(`/referential/remove/${created.body.id}`).set(as(adminToken)).expect(200);
    await http().get(`/referential/find/${created.body.id}`).set(as(readerToken)).expect(404);
  });

  it('should protect the system referentials: no removal, no code change, but renaming allowed', async () => {
    const list = await http().get('/referential/find/all?kind=status&search_term=VEHICLE_STATUS&limit=10&offset=0').set(as(readerToken)).expect(200);
    const vehicleStatus = list.body.data.find((r: Referential) => r.code === 'VEHICLE_STATUS');
    expect(vehicleStatus).toBeDefined();
    await http().delete(`/referential/remove/${vehicleStatus.id}`).set(as(adminToken)).expect(409);
    await http().patch(`/referential/update/${vehicleStatus.id}`).set(as(adminToken)).send({ code: 'OTHER' }).expect(409);

    const values = await http().get('/referential/code/VEHICLE_STATUS/values').set(as(readerToken)).expect(200);
    const maintenance = values.body.data.find((v: ReferentialValues) => v.code === 'MAINTENANCE');
    await http().delete(`/referential/value/remove/${maintenance.id}`).set(as(adminToken)).expect(409);
    await http().patch(`/referential/value/update/${maintenance.id}`).set(as(adminToken)).send({ code: 'REPAIR' }).expect(409);
    const renamed = await http().patch(`/referential/value/update/${maintenance.id}`).set(as(adminToken)).send({ name: `Atelier ${tag}` }).expect(200);
    expect(renamed.body).toEqual(expect.objectContaining({ code: 'MAINTENANCE', name: `Atelier ${tag}` }));
    await http().patch(`/referential/value/update/${maintenance.id}`).set(as(adminToken)).send({ name: maintenance.name }).expect(200);
  });

  it('should copy the legacy fixed ids into the referential columns, once', async () => {
    const vehicle = await db.getRepository(Vehicle).save({ name: `Legacy ${tag}` });
    try {
      // Ancien statut 3 (maintenance) dans la colonne "statusId", nouvelle colonne vide
      await db.query(`UPDATE "vehicle" SET "statusId" = 3, "status_id" = NULL WHERE id = $1`, [vehicle.id]);

      await migrateLegacyReferentialColumns(db);
      await migrateLegacyReferentialColumns(db); // sans effet la 2e fois

      const values = await http().get('/referential/code/VEHICLE_STATUS/values').set(as(readerToken)).expect(200);
      const maintenance = values.body.data.find((v: ReferentialValues) => v.code === 'MAINTENANCE');
      await expect(db.getRepository(Vehicle).findOneBy({ id: vehicle.id })).resolves.toMatchObject({ statusId: maintenance.id });
    } finally {
      await db.getRepository(Vehicle).delete(vehicle.id);
    }
  });

  it('should manage the values of a referential', async () => {
    const referential = (await createReferential('_B', 'type').expect(201)).body;

    await http().post('/referential/value/create').set(as(adminToken)).send({ referentialId: 999999, name: 'x' }).expect(404);

    const value = await http().post('/referential/value/create').set(as(adminToken)).send({ referentialId: referential.id, name: 'En attente' }).expect(201);
    expect(value.body).toEqual(expect.objectContaining({ referentialId: referential.id, code: 'EN_ATTENTE', name: 'En attente' }));
    await http().post('/referential/value/create').set(as(adminToken)).send({ referentialId: referential.id, name: 'En attente' }).expect(409);

    // Le même code peut exister dans un autre référentiel
    const other = (await createReferential('_C').expect(201)).body;
    await http().post('/referential/value/create').set(as(adminToken)).send({ referentialId: other.id, name: 'En attente' }).expect(201);

    const list = await http().get(`/referential/${referential.id}/values?limit=10&offset=0`).set(as(readerToken)).expect(200);
    expect(list.body).toEqual({ data: [expect.objectContaining({ id: value.body.id })], count: 1 });
    await http().get('/referential/999999/values?limit=10&offset=0').set(as(readerToken)).expect(404);

    const renamed = await http().patch(`/referential/value/update/${value.body.id}`).set(as(adminToken)).send({ name: 'Suspendue' }).expect(200);
    expect(renamed.body).toEqual(expect.objectContaining({ code: 'EN_ATTENTE', name: 'Suspendue' }));

    // Suppression refusée tant qu'il reste des valeurs
    await http().delete(`/referential/remove/${referential.id}`).set(as(adminToken)).expect(409);

    await http().delete(`/referential/value/remove/${value.body.id}`).set(as(adminToken)).expect(200);
    const empty = await http().get(`/referential/${referential.id}/values?limit=10&offset=0`).set(as(readerToken)).expect(200);
    expect(empty.body.count).toBe(0);
    await http().patch(`/referential/value/update/${value.body.id}`).set(as(adminToken)).send({ name: 'x' }).expect(404);
  });
});
