import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In, Like } from 'typeorm';
import { Establishment } from '../src/establishment/entities/establishment.entity';
import { Permission } from '../src/permission/entities/permission.entity';
import { Role } from '../src/role/entities/role.entity';
import { User } from '../src/user/entities/user.entity';
import { createApp } from './e2e-app';

// Établissements : CRUD, recherche, import CSV et permissions (CREATE / UPDATE / DELETE_ESTABLISHMENT)
describe('Establishment endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let tag: string;
  let userIds: number[];
  let roleId: number;
  let managerToken: string;
  let noPermissionToken: string;

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const body = (overrides: Record<string, unknown> = {}) => ({
    name: `Établissement ${tag}`, address: 'Lot IVG 45 Analakely', latitude: -18.9086, longitude: 47.5255, ...overrides,
  });

  const insertUser = async (label: string, role?: Role) => {
    const user = await db.getRepository(User).save({
      first_name: label, email: `${label}.${tag}@example.test`, phone: `${label}-${tag}`, password: 'x', is_active: true, role,
    });
    userIds.push(user.id);
    return app.get(JwtService).signAsync({ sub: user.id });
  };

  beforeAll(async () => {
    app = await createApp();
    db = app.get(DataSource);
    const permissions = db.getRepository(Permission);
    for (const name of ['CREATE_ESTABLISHMENT', 'UPDATE_ESTABLISHMENT', 'DELETE_ESTABLISHMENT']) {
      if (!(await permissions.findOneBy({ name }))) await permissions.save(permissions.create({ name }));
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    tag = randomUUID().replace(/-/g, '').slice(0, 10);
    userIds = [];
    const permissions = await db.getRepository(Permission).find({ where: { name: In(['CREATE_ESTABLISHMENT', 'UPDATE_ESTABLISHMENT', 'DELETE_ESTABLISHMENT']) } });
    const role = await db.getRepository(Role).save({ name: `E2E-${randomUUID()}`, permissions });
    roleId = role.id;
    managerToken = await insertUser('manager', role);
    noPermissionToken = await insertUser('nobody');
  });

  afterEach(async () => {
    await db.getRepository(Establishment).delete({ name: Like(`%${tag}%`) });
    await db.getRepository(User).delete({ id: In(userIds) });
    await db.getRepository(Role).delete(roleId);
  });

  it('should create, find, search, update and soft delete an establishment', async () => {
    const created = await http().post('/establishment/create').set(as(managerToken)).send(body()).expect(201);
    expect(created.body).toMatchObject({ id: expect.any(Number), name: `Établissement ${tag}`, latitude: -18.9086, longitude: 47.5255 });

    await http().get(`/establishment/find/${created.body.id}`).set(as(managerToken)).expect(200);
    const list = await http().get('/establishment/all').set(as(managerToken)).query({ searchTerm: tag, limit: 10, offset: 0 }).expect(200);
    expect(list.body).toMatchObject({ total: 1, limit: 10, offset: 0 });

    const updated = await http().patch(`/establishment/update/${created.body.id}`).set(as(managerToken)).send({ address: 'Lot II A 12' }).expect(200);
    expect(updated.body).toMatchObject({ name: `Établissement ${tag}`, address: 'Lot II A 12' });

    await http().delete(`/establishment/remove/${created.body.id}`).set(as(managerToken)).expect(200);
    await http().get(`/establishment/find/${created.body.id}`).set(as(managerToken)).expect(404);
  });

  it.each([
    ['the name is empty', { name: '' }],
    ['the latitude is out of range', { latitude: 95 }],
    ['the longitude is not a number', { longitude: 'abc' }],
  ])('should return 400 when %s', async (_label, overrides) => {
    await http().post('/establishment/create').set(as(managerToken)).send(body(overrides)).expect(400);
  });

  it('should return 403 without the establishment permissions', async () => {
    await http().post('/establishment/create').set(as(noPermissionToken)).send(body()).expect(403);
    await http().patch('/establishment/update/1').set(as(noPermissionToken)).send({ name: 'X' }).expect(403);
    await http().delete('/establishment/remove/1').set(as(noPermissionToken)).expect(403);
  });

  it('should import a CSV file: create the valid rows and report the invalid ones with their line', async () => {
    const csv = ['name;address;latitude;longitude', `Csv ${tag};Lot 1;-18.9;47.5`, `Invalide ${tag};Lot 2;95;47.5`].join('\r\n');

    const res = await http().post('/establishment/import/csv').set(as(managerToken))
      .attach('file', Buffer.from(csv), 'establishments.csv').expect(201);

    expect(res.body.added).toBe(1);
    expect(res.body.errors.map((error: { line: number }) => error.line)).toEqual([3]);
    await expect(db.getRepository(Establishment).findOneBy({ name: `Csv ${tag}` })).resolves.toMatchObject({ latitude: -18.9 });
  });
});
