import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In, Repository } from 'typeorm';
import { User } from '../src/user/entities/user.entity';
import { Role } from '../src/role/entities/role.entity';
import { Permission } from '../src/permission/entities/permission.entity';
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
    if (!(await permissions.findOneBy({ name: 'READ_USER' }))) await permissions.save(permissions.create({ name: 'READ_USER' }));
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    createdUserIds = [];
    tag = randomUUID().replace(/-/g, '').slice(0, 12);
    const permissions = await app.get(DataSource).getRepository(Permission).find({ where: { name: 'READ_USER' } });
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

  it('should return 400 when limit is above 100', async () => {
    await list({ limit: 101, offset: 0 }).expect(400);
  });
});
