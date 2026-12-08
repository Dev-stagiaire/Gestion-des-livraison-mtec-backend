import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In, Repository } from 'typeorm';
import { User } from '../src/user/entities/user.entity';
import { Role } from '../src/role/entities/role.entity';
import { Permission } from '../src/permission/entities/permission.entity';
import { Driver } from '../src/drivers/entities/driver.entity';
import { Customer } from '../src/customer/entities/customer.entity';
import { createApp } from './e2e-app';

// GET /user/find/all : liste des comptes (utilisée par le choix du compte d'un chauffeur ou d'un client)
describe('GET /user/find/all (e2e)', () => {
  let app: INestApplication<App>;
  let users: Repository<User>;
  let roles: Repository<Role>;
  let createdUserIds: number[];
  let roleId: number;
  let token: string;
  let tag: string;

  const list = (query: Record<string, unknown>) =>
    request(app.getHttpServer()).get('/user/find/all').set({ Authorization: `Bearer ${token}` }).query(query);

  const insertUser = async (label: string, overrides: Partial<User> = {}) => {
    const user = await users.save(
      users.create({
        first_name: `${label} ${tag}`, email: `${label}.${tag}@example.test`, phone: `${label}-${tag}`,
        password: 'secret-hash', otp_token: '123456', is_active: true, ...overrides,
      }),
    );
    createdUserIds.push(user.id);
    return user;
  };

  beforeAll(async () => {
    app = await createApp();
    users = app.get(DataSource).getRepository(User);
    roles = app.get(DataSource).getRepository(Role);
    const permissions = app.get(DataSource).getRepository(Permission);
    for (const name of ['READ_USER', 'UPDATE_USER']) {
      if (!(await permissions.findOneBy({ name }))) await permissions.save(permissions.create({ name }));
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    createdUserIds = [];
    tag = randomUUID().replace(/-/g, '').slice(0, 12);
    const permissions = await app.get(DataSource).getRepository(Permission).find({ where: { name: In(['READ_USER', 'UPDATE_USER']) } });
    const role = await roles.save(roles.create({ name: `E2E-${randomUUID()}`, permissions }));
    roleId = role.id;
    token = await app.get(JwtService).signAsync({ sub: (await insertUser('admin', { role })).id });
  });

  afterEach(async () => {
    await users.delete({ id: In(createdUserIds) });
    await roles.delete(roleId);
  });

  it('should search by email, case-insensitively, without password or OTP', async () => {
    const user = await insertUser('lova');

    const res = await list({ searchTerm: `LOVA.${tag.toUpperCase()}`, limit: 10, offset: 0 }).expect(200);

    expect(res.body.total).toBe(1);
    expect(res.body.data[0]).toMatchObject({ id: user.id, email: user.email });
    expect(res.body.data[0]).not.toHaveProperty('password');
    expect(res.body.data[0]).not.toHaveProperty('otp_token');
  });

  it('should filter on isActive=false (not read as true)', async () => {
    await insertUser('active', { is_active: true });
    const inactive = await insertUser('inactive', { is_active: false });

    const res = await list({ searchTerm: tag, isActive: 'false', limit: 10, offset: 0 }).expect(200);

    expect(res.body.data.map((u: User) => u.id)).toEqual([inactive.id]);
  });

  it('should filter on the role', async () => {
    await insertUser('norole');

    const res = await list({ searchTerm: tag, roleId, limit: 10, offset: 0 }).expect(200);

    expect(res.body.total).toBe(1);
    expect(res.body.data[0].role).toMatchObject({ id: roleId });
  });

  // Choix du compte d'un nouveau chauffeur ou client : comptes actifs sans fiche chauffeur ni client
  it('should filter on hasProfile (driver or customer record linked to the account)', async () => {
    const db = app.get(DataSource);
    const withDriver = await insertUser('driver');
    const withCustomer = await insertUser('customer');
    const free = await insertUser('free');
    await insertUser('inactive', { is_active: false });
    await db.getRepository(Driver).save({
      userId: withDriver.id, name: `Rivo ${tag}`, matricule: `M-${tag}`, phone: '034', licenseNumber: 'B', licenseValidated: '2030-01-01',
    });
    const customer = await db.getRepository(Customer).save({
      userId: withCustomer.id, name: `Client ${tag}`, city: 'Tana', country: 'MG', postCode: '101', address: 'Lot 1', phone: '034',
      email: `c.${tag}@example.test`, latitude: -18.9, longitude: 47.5,
    });

    try {
      const ids = async (query: Record<string, unknown>) =>
        (await list({ searchTerm: tag, limit: 10, offset: 0, ...query }).expect(200)).body.data.map((u: User) => u.id).sort();

      // Le compte « admin » du test n'a pas de fiche non plus
      expect(await ids({ hasProfile: 'false', isActive: 'true' })).toEqual([createdUserIds[0], free.id].sort());
      expect(await ids({ hasProfile: 'true' })).toEqual([withDriver.id, withCustomer.id].sort());
      await list({ hasProfile: 'maybe', limit: 10, offset: 0 }).expect(400);
    } finally {
      await db.getRepository(Customer).delete(customer.id);
    }
  });

  // Corps envoyé par la page Profil (sans otp_token) : activer un compte ne doit pas renvoyer 400
  it('should activate an account with PATCH /user/update/:id without otp_token', async () => {
    const inactive = await insertUser('toactivate', { is_active: false });

    await request(app.getHttpServer()).patch(`/user/update/${inactive.id}`).set({ Authorization: `Bearer ${token}` })
      .send({ first_name: inactive.first_name, last_name: null, avatar_url: null, is_active: true, phone: inactive.phone })
      .expect(200);

    await expect(users.findOneBy({ id: inactive.id })).resolves.toMatchObject({ is_active: true });
  });

  it('should return 400 when limit is above 100', async () => {
    await list({ limit: 101, offset: 0 }).expect(400);
  });
});
