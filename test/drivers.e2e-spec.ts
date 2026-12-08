import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In, Repository } from 'typeorm';
import { Driver } from '../src/drivers/entities/driver.entity';
import { User } from '../src/user/entities/user.entity';
import { Role } from '../src/role/entities/role.entity';
import { Permission } from '../src/permission/entities/permission.entity';
import { REFERENTIAL } from '../src/referentials/referential-codes.const';
import { createApp, loadRefs } from './e2e-app';

// Id qui n'est la valeur d'aucun référentiel
const UNKNOWN_ID = 2147483000;

const DRIVER_PERMISSIONS = ['CREATE_DRIVER', 'UPDATE_DRIVER', 'DELETE_DRIVER'];

describe('Drivers endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let drivers: Repository<Driver>;
  let users: Repository<User>;
  let roles: Repository<Role>;
  let permissions: Repository<Permission>;
  let jwt: JwtService;

  // Data created by the current test, removed in afterEach.
  let createdDriverIds: number[];
  let createdUserIds: number[];
  let createdRoleIds: number[];
  let tag: string;
  let managerToken: string;    // role with the driver permissions
  let noPermissionToken: string; // role without them
  let noRoleToken: string;       // account without role
  let ref: Awaited<ReturnType<typeof loadRefs>>;
  const STATUS = (code: string) => ref(REFERENTIAL.DRIVER_STATUS, code);

  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const http = () => request(app.getHttpServer());

  const insertUser = async (label: string, role: Role | null = null) => {
    const user = await users.save(
      users.create({
        first_name: label, email: `${label}.${tag}@example.test`, phone: `${label}-${tag}`,
        password: 'x', is_active: true, role: role ?? undefined,
      }),
    );
    createdUserIds.push(user.id);
    return user;
  };

  const insertRole = async (permissionNames: string[]) => {
    const role = await roles.save(
      roles.create({
        name: `E2E-${randomUUID()}`,
        permissions: await permissions.find({ where: { name: In(permissionNames) } }),
      }),
    );
    createdRoleIds.push(role.id);
    return role;
  };

  const insertDriver = async (overrides: Partial<Driver> = {}) => {
    const account = overrides.userId ? null : await insertUser(`drv${createdUserIds.length}`);
    const driver = await drivers.save(
      drivers.create({
        userId: account?.id, name: `Rivo ${tag}`, matricule: `DRV-${randomUUID().slice(0, 8)}`, phone: `034-${tag}`,
        licenseNumber: 'B-458796', licenseValidated: '2028-06-30', statusId: STATUS('AVAILABLE'), ...overrides,
      }),
    );
    createdDriverIds.push(driver.id);
    return driver;
  };

  const payload = async (overrides: Record<string, unknown> = {}) => ({
    userId: (await insertUser(`acc${createdUserIds.length}`)).id,
    name: `Hery ${tag}`,
    matricule: `DRV-${randomUUID().slice(0, 8)}`,
    phone: '0341234567',
    licenseNumber: 'B-100012',
    licenseValidated: '2028-06-30',
    statusId: STATUS('AVAILABLE'),
    ...overrides,
  });

  const track = (res: request.Response) => {
    if (res.body?.id) createdDriverIds.push(res.body.id);
    return res;
  };

  beforeAll(async () => {
    app = await createApp();
    const dataSource = app.get(DataSource);
    drivers = dataSource.getRepository(Driver);
    users = dataSource.getRepository(User);
    roles = dataSource.getRepository(Role);
    permissions = dataSource.getRepository(Permission);
    jwt = app.get(JwtService);
    ref = await loadRefs(app);
    // The permissions are reference data (seed): created once if the test database does not have them yet.
    for (const name of DRIVER_PERMISSIONS) {
      if (!(await permissions.findOneBy({ name }))) await permissions.save(permissions.create({ name }));
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    createdDriverIds = [];
    createdUserIds = [];
    createdRoleIds = [];
    tag = randomUUID().replace(/-/g, '').slice(0, 12);
    managerToken = await jwt.signAsync({ sub: (await insertUser('manager', await insertRole(DRIVER_PERMISSIONS))).id });
    noPermissionToken = await jwt.signAsync({ sub: (await insertUser('viewer', await insertRole([]))).id });
    noRoleToken = await jwt.signAsync({ sub: (await insertUser('norole')).id });
  });

  afterEach(async () => {
    if (createdDriverIds.length) await drivers.delete({ id: In(createdDriverIds) });
    // Drivers created by the API for these users (tracked or not) go before the users.
    if (createdUserIds.length) await drivers.delete({ userId: In(createdUserIds) });
    if (createdUserIds.length) await users.delete({ id: In(createdUserIds) });
    if (createdRoleIds.length) await roles.delete({ id: In(createdRoleIds) });
  });

  describe('GET /drivers/status', () => {
    it('should return the driver statuses', async () => {
      const res = await http().get('/drivers/status').set(as(noRoleToken)).expect(200);

      expect(res.body.count).toBe(4);
      expect(res.body.data).toContainEqual(expect.objectContaining({ id: STATUS('ON_MISSION'), code: 'ON_MISSION', name: expect.any(String) }));
    });

    it('should return 401 without token', async () => {
      await http().get('/drivers/status').expect(401);
    });
  });

  describe('POST /drivers/create', () => {
    it('should create the driver and return it with its account, without password', async () => {
      const body = await payload();
      const res = track(await http().post('/drivers/create').set(as(managerToken)).send(body).expect(201));

      expect(res.body).toMatchObject({ ...body, id: expect.any(Number), user: { id: body.userId } });
      expect(res.body.user).not.toHaveProperty('password');
      await expect(drivers.findOneBy({ id: res.body.id })).resolves.toMatchObject({ matricule: body.matricule });
    });

    it('should return 401 without token', async () => {
      await http().post('/drivers/create').send(await payload()).expect(401);
    });

    it('should return 403 without the CREATE_DRIVER permission', async () => {
      await http().post('/drivers/create').set(as(noPermissionToken)).send(await payload()).expect(403);
    });

    it('should return 403 (not 500) for an account without role', async () => {
      await http().post('/drivers/create').set(as(noRoleToken)).send(await payload()).expect(403);
    });

    it.each([
      ['name is missing', { name: undefined }],
      ['matricule is empty', { matricule: '' }],
      ['statusId is not a driver status', { statusId: UNKNOWN_ID }],
      ['licenseValidated is not a date', { licenseValidated: '30/06/2028' }],
      ['userId is not an integer', { userId: 'abc' }],
    ])('should return 400 when %s', async (_label, override) => {
      track(await http().post('/drivers/create').set(as(managerToken)).send(await payload(override)).expect(400));
    });

    it('should return 404 when the user account does not exist', async () => {
      const user = await insertUser('gone');
      await users.delete(user.id);

      await http().post('/drivers/create').set(as(managerToken)).send(await payload({ userId: user.id })).expect(404);
    });

    it('should return 409 when the account is already linked to a driver', async () => {
      const existing = await insertDriver();

      await http().post('/drivers/create').set(as(managerToken)).send(await payload({ userId: existing.userId })).expect(409);
    });

    it('should return 409 when the matricule is already used', async () => {
      const existing = await insertDriver();

      await http().post('/drivers/create').set(as(managerToken)).send(await payload({ matricule: existing.matricule })).expect(409);
    });
  });

  describe('GET /drivers/all', () => {
    const list = (query: Record<string, unknown>) => http().get('/drivers/all').set(as(noRoleToken)).query(query);

    it('should search in name, matricule and phone, case-insensitively', async () => {
      const driver = await insertDriver({ name: `Lalaina ${tag}` });

      const res = await list({ searchTerm: `LALAINA ${tag.toUpperCase()}`, limit: 10, offset: 0 }).expect(200);

      expect(res.body).toMatchObject({ total: 1, limit: 10, offset: 0 });
      expect(res.body.data[0]).toMatchObject({ id: driver.id, user: { id: driver.userId } });
      expect(res.body.data[0].user).not.toHaveProperty('password');
    });

    it('should filter on the status', async () => {
      await insertDriver({ statusId: STATUS('AVAILABLE') });
      const onLeave = await insertDriver({ statusId: STATUS('ON_LEAVE') });

      const res = await list({ searchTerm: tag, status: STATUS('ON_LEAVE'), limit: 10, offset: 0 }).expect(200);

      expect(res.body.total).toBe(1);
      expect(res.body.data[0].id).toBe(onLeave.id);
    });

    it('should list every status when status is absent', async () => {
      await insertDriver({ statusId: STATUS('AVAILABLE') });
      await insertDriver({ statusId: STATUS('UNAVAILABLE') });

      const res = await list({ searchTerm: tag, limit: 10, offset: 0 }).expect(200);

      expect(res.body.total).toBe(2);
    });

    it('should paginate in a stable order (no driver repeated or skipped)', async () => {
      const ids = [(await insertDriver()).id, (await insertDriver()).id, (await insertDriver()).id];

      const page1 = await list({ searchTerm: tag, limit: 2, offset: 0 }).expect(200);
      const page2 = await list({ searchTerm: tag, limit: 2, offset: 2 }).expect(200);

      expect([...page1.body.data, ...page2.body.data].map((d: Driver) => d.id)).toEqual(ids);
      expect(page2.body.total).toBe(3);
    });

    it.each([
      ['limit is missing', { offset: 0 }],
      ['limit is 0', { limit: 0, offset: 0 }],
      ['limit is above 100', { limit: 101, offset: 0 }],
      ['offset is negative', { limit: 10, offset: -1 }],
      ['status is not a positive id', { limit: 10, offset: 0, status: 0 }],
    ])('should return 400 when %s', async (_label, query) => {
      await list(query).expect(400);
    });

    it('should return 401 without token', async () => {
      await http().get('/drivers/all').query({ limit: 10, offset: 0 }).expect(401);
    });
  });

  describe('GET /drivers/find/:id', () => {
    it('should return the driver with its account', async () => {
      const driver = await insertDriver();

      const res = await http().get(`/drivers/find/${driver.id}`).set(as(noRoleToken)).expect(200);

      expect(res.body).toMatchObject({ id: driver.id, user: { id: driver.userId } });
      expect(res.body.user).not.toHaveProperty('password');
    });

    it('should return 404 when the driver does not exist or is deleted', async () => {
      const driver = await insertDriver();
      await drivers.softDelete(driver.id);

      const res = await http().get(`/drivers/find/${driver.id}`).set(as(noRoleToken)).expect(404);
      expect(res.body.message).toBe(`Driver ${driver.id} not found`);
    });

    it('should return 400 when the id is not a number', async () => {
      await http().get('/drivers/find/abc').set(as(noRoleToken)).expect(400);
    });
  });

  describe('PATCH /drivers/update/:id', () => {
    it('should update and persist the sent fields only', async () => {
      const driver = await insertDriver();

      const res = await http().patch(`/drivers/update/${driver.id}`).set(as(managerToken))
        .send({ phone: '0330000000', statusId: STATUS('ON_MISSION') }).expect(200);

      expect(res.body).toMatchObject({ id: driver.id, phone: '0330000000', statusId: STATUS('ON_MISSION'), matricule: driver.matricule });
      await expect(drivers.findOneBy({ id: driver.id })).resolves.toMatchObject({ phone: '0330000000', statusId: STATUS('ON_MISSION') });
    });

    it('should link the driver to another free account', async () => {
      const driver = await insertDriver();
      const other = await insertUser('other');

      await http().patch(`/drivers/update/${driver.id}`).set(as(managerToken)).send({ userId: other.id }).expect(200);

      await expect(drivers.findOneBy({ id: driver.id })).resolves.toMatchObject({ userId: other.id });
    });

    it('should return 403 without the UPDATE_DRIVER permission', async () => {
      const driver = await insertDriver();
      await http().patch(`/drivers/update/${driver.id}`).set(as(noPermissionToken)).send({ phone: 'x' }).expect(403);
    });

    it('should return 404 when the driver does not exist', async () => {
      const driver = await insertDriver();
      await drivers.delete(driver.id);
      await http().patch(`/drivers/update/${driver.id}`).set(as(managerToken)).send({ phone: 'x' }).expect(404);
    });

    it('should return 409 when the matricule belongs to another driver', async () => {
      const other = await insertDriver();
      const driver = await insertDriver();

      await http().patch(`/drivers/update/${driver.id}`).set(as(managerToken)).send({ matricule: other.matricule }).expect(409);
    });

    it('should return 400 when statusId is not a driver status', async () => {
      const driver = await insertDriver();
      await http().patch(`/drivers/update/${driver.id}`).set(as(managerToken)).send({ statusId: UNKNOWN_ID }).expect(400);
      // Valeur d'un autre référentiel (statut de véhicule) : refusée aussi
      await http().patch(`/drivers/update/${driver.id}`).set(as(managerToken))
        .send({ statusId: ref(REFERENTIAL.VEHICLE_STATUS, 'MAINTENANCE') }).expect(400);
    });
  });

  describe('DELETE /drivers/remove/:id', () => {
    it('should soft delete the driver', async () => {
      const driver = await insertDriver();

      await http().delete(`/drivers/remove/${driver.id}`).set(as(managerToken)).expect(200);

      await http().get(`/drivers/find/${driver.id}`).set(as(managerToken)).expect(404);
      const row = await drivers.findOne({ where: { id: driver.id }, withDeleted: true });
      expect(row?.deleted_at).toBeInstanceOf(Date);
    });

    it('should return 404 when the driver is already deleted', async () => {
      const driver = await insertDriver();
      await http().delete(`/drivers/remove/${driver.id}`).set(as(managerToken)).expect(200);

      await http().delete(`/drivers/remove/${driver.id}`).set(as(managerToken)).expect(404);
    });

    it('should return 403 without the DELETE_DRIVER permission', async () => {
      const driver = await insertDriver();
      await http().delete(`/drivers/remove/${driver.id}`).set(as(noPermissionToken)).expect(403);
    });

    it('should return 400 when the id is not a number', async () => {
      await http().delete('/drivers/remove/abc').set(as(managerToken)).expect(400);
    });
  });

  describe('POST /drivers/import/csv', () => {
    const csvRow = (email: string, overrides: Record<string, string> = {}) => ({
      email, name: `Csv ${tag}`, matricule: `CSV-${randomUUID().slice(0, 8)}`, phone: '0341111111',
      licenseNumber: 'B-1', licenseValidated: '2029-01-31', statusId: String(STATUS('AVAILABLE')), ...overrides,
    });
    // Fichier CSV (séparateur « ; ») : colonnes = toutes les clés des lignes
    const toCsv = (rows: Record<string, string>[]) => {
      const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
      return [columns.join(';'), ...rows.map((row) => columns.map((column) => row[column] ?? '').join(';'))].join('\r\n');
    };
    const importCsv = (token: string, rows: Record<string, string>[]) =>
      http().post('/drivers/import/csv').set(as(token)).attach('file', Buffer.from(toCsv(rows)), 'drivers.csv');

    it('should create, update and report each row with its CSV line', async () => {
      const free = await insertUser('free');
      const existing = await insertDriver();
      const existingUser = await users.findOneByOrFail({ id: existing.userId });

      const res = await importCsv(managerToken, [
        csvRow(free.email),
        csvRow(existingUser.email, { id: String(existing.id), matricule: existing.matricule, phone: '0339999999' }),
        csvRow(`nobody.${tag}@example.test`),
        csvRow(free.email, { statusId: String(UNKNOWN_ID) }),
      ]).expect(201);

      expect(res.body.added).toBe(1);
      expect(res.body.updated).toBe(1);
      expect(res.body.errors.map((e: { line: number }) => e.line)).toEqual([4, 5]);
      await expect(drivers.findOneBy({ userId: free.id })).resolves.toMatchObject({ statusId: STATUS('AVAILABLE') });
      await expect(drivers.findOneBy({ id: existing.id })).resolves.toMatchObject({ phone: '0339999999' });
    });

    it('should return 403 without the driver permissions', async () => {
      await importCsv(noPermissionToken, [csvRow('a@example.test')]).expect(403);
    });

    it('should return 400 when the file is missing or a required column is missing', async () => {
      await http().post('/drivers/import/csv').set(as(managerToken)).expect(400);
      const { matricule, ...withoutMatricule } = csvRow('a@example.test');
      const res = await importCsv(managerToken, [withoutMatricule]).expect(400);
      expect(res.body.message).toBe('Missing columns: matricule');
    });
  });
});
