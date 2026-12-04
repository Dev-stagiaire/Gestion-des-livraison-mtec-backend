import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In, Repository } from 'typeorm';
import { Customer } from '../src/customer/entities/customer.entity';
import { User } from '../src/user/entities/user.entity';
import { createApp } from './e2e-app';

describe('Locations endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let customers: Repository<Customer>;
  let users: Repository<User>;
  let createdCustomerIds: number[];
  let userId: number;
  let token: string;
  let tag: string;

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const cities = (query: Record<string, unknown>) =>
    request(app.getHttpServer()).get('/common/utils/cities').set(auth()).query(query);

  const insertCustomer = async (city: string, country = 'MG') => {
    const customer = await customers.save(
      customers.create({
        name: `Loc ${tag}`, city, country, postCode: '101', address: 'Lot 1', phone: '034',
        email: `loc.${randomUUID()}@example.test`, latitude: -18.9, longitude: 47.5,
      }),
    );
    createdCustomerIds.push(customer.id);
    return customer;
  };

  beforeAll(async () => {
    app = await createApp();
    customers = app.get(DataSource).getRepository(Customer);
    users = app.get(DataSource).getRepository(User);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    createdCustomerIds = [];
    tag = randomUUID().replace(/-/g, '').slice(0, 12);
    const user = await users.save(
      users.create({ first_name: 'E2E', email: `e2e.${tag}@example.test`, phone: `e2e-${tag}`, password: 'x', is_active: true }),
    );
    userId = user.id;
    token = await app.get(JwtService).signAsync({ sub: user.id });
  });

  afterEach(async () => {
    if (createdCustomerIds.length) await customers.delete({ id: In(createdCustomerIds) });
    await users.delete(userId);
  });

  describe('GET /common/utils/cities', () => {
    it('should return each city once, sorted, with the number of distinct cities', async () => {
      await insertCustomer(`Toamasina-${tag}`);
      await insertCustomer(`Antsirabe-${tag}`);
      await insertCustomer(`Antsirabe-${tag}`);

      const res = await cities({ searchTerm: tag }).expect(200);

      expect(res.body).toEqual({ data: [`Antsirabe-${tag}`, `Toamasina-${tag}`], count: 2 });
    });

    it('should search case-insensitively', async () => {
      await insertCustomer(`Mahajanga-${tag}`);

      const res = await cities({ searchTerm: `MAHAJANGA-${tag.toUpperCase()}` }).expect(200);

      expect(res.body.data).toEqual([`Mahajanga-${tag}`]);
    });

    it('should only return the cities of the requested country (lower case accepted)', async () => {
      await insertCustomer(`Paris-${tag}`, 'FR');
      await insertCustomer(`Toliara-${tag}`, 'MG');

      const res = await cities({ searchTerm: tag, country: 'fr' }).expect(200);

      expect(res.body).toEqual({ data: [`Paris-${tag}`], count: 1 });
    });

    it('should apply the limit but return the full count', async () => {
      await insertCustomer(`A-${tag}`);
      await insertCustomer(`B-${tag}`);
      await insertCustomer(`C-${tag}`);

      const res = await cities({ searchTerm: tag, limit: 2 }).expect(200);

      expect(res.body).toEqual({ data: [`A-${tag}`, `B-${tag}`], count: 3 });
    });

    it('should search % and _ literally', async () => {
      await insertCustomer(`Ville_1-${tag}`);
      await insertCustomer(`VilleX1-${tag}`);

      const res = await cities({ searchTerm: `Ville_1-${tag}` }).expect(200);

      expect(res.body.data).toEqual([`Ville_1-${tag}`]);
    });

    it('should ignore the cities of deleted customers and empty cities', async () => {
      const deleted = await insertCustomer(`Morondava-${tag}`);
      await customers.softDelete(deleted.id);
      await insertCustomer('   ');

      const res = await cities({ searchTerm: tag }).expect(200);

      expect(res.body).toEqual({ data: [], count: 0 });
    });

    it.each([
      ['country has 3 letters', { country: 'MDG' }],
      ['country has digits', { country: '1A' }],
      ['limit is 0', { limit: 0 }],
      ['limit is above 200', { limit: 201 }],
    ])('should return 400 when %s', async (_label, query) => {
      await cities(query).expect(400);
    });

    it('should return 401 without token', async () => {
      await request(app.getHttpServer()).get('/common/utils/cities').expect(401);
    });
  });

  describe('GET /common/utils/countries', () => {
    it('should return the 249 ISO 3166-1 alpha-2 codes', async () => {
      const res = await request(app.getHttpServer()).get('/common/utils/countries').set(auth()).expect(200);

      expect(res.body.count).toBe(249);
      expect(res.body.data).toHaveLength(249);
      expect(res.body.data).toEqual(expect.arrayContaining(['MG', 'FR', 'US']));
      expect(new Set(res.body.data).size).toBe(249);
    });

    it('should return 401 without token', async () => {
      await request(app.getHttpServer()).get('/common/utils/countries').expect(401);
    });
  });
});
