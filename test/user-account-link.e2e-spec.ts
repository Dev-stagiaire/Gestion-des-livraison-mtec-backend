import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In, Repository } from 'typeorm';
import { Customer } from '../src/customer/entities/customer.entity';
import { User } from '../src/user/entities/user.entity';
import { createApp, sendMail } from './e2e-app';

// POST /user/create (public route) with a customer to link to the new account.
describe('User account linked to a customer (e2e)', () => {
  let app: INestApplication<App>;
  let customers: Repository<Customer>;
  let users: Repository<User>;
  let createdCustomerIds: number[];
  let tag: string;

  const createUser = (body: Record<string, unknown>) =>
    request(app.getHttpServer()).post('/user/create').send({
      first_name: 'Lova',
      email: `link.${tag}@example.test`,
      phone: `link-${tag}`,
      ...body,
    });

  const insertCustomer = async (overrides: Partial<Customer> = {}) => {
    const customer = await customers.save(
      customers.create({
        name: `Link ${tag}`, city: 'Antananarivo', country: 'MG', postCode: '101', address: 'Lot 1', phone: '034',
        email: `customer.${randomUUID()}@example.test`, latitude: -18.9, longitude: 47.5, ...overrides,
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

  beforeEach(() => {
    createdCustomerIds = [];
    tag = randomUUID().replace(/-/g, '').slice(0, 12);
    sendMail.mockClear();
  });

  afterEach(async () => {
    // Customers first (they reference the user), then the users created by the test.
    if (createdCustomerIds.length) await customers.delete({ id: In(createdCustomerIds) });
    const created = await users.find({ where: { phone: In([`link-${tag}`, `other-${tag}`]) } });
    for (const user of created) {
      await app.get(DataSource).query('DELETE FROM reset_tokens WHERE user_id = $1', [user.id]).catch(() => undefined);
      await users.delete(user.id);
    }
  });

  it('should create the account and link it to the customer', async () => {
    const customer = await insertCustomer();

    await createUser({ customerId: customer.id }).expect(201);

    const user = await users.findOneBy({ email: `link.${tag}@example.test` });
    expect(user).not.toBeNull();
    await expect(customers.findOneBy({ id: customer.id })).resolves.toMatchObject({ userId: user!.id });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('should return 409 and create no account when the customer already has one', async () => {
    const owner = await users.save(
      users.create({ first_name: 'Owner', email: `other.${tag}@example.test`, phone: `other-${tag}`, password: 'x' }),
    );
    const customer = await insertCustomer({ userId: owner.id });

    await createUser({ customerId: customer.id }).expect(409);

    await expect(users.findOneBy({ email: `link.${tag}@example.test` })).resolves.toBeNull();
    await expect(customers.findOneBy({ id: customer.id })).resolves.toMatchObject({ userId: owner.id });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('should return 404 and create no account when the customer does not exist', async () => {
    const customer = await insertCustomer();
    await customers.delete(customer.id);

    await createUser({ customerId: customer.id }).expect(404);

    await expect(users.findOneBy({ email: `link.${tag}@example.test` })).resolves.toBeNull();
  });

  it('should return 400 when both a customer and a driver are given', async () => {
    await createUser({ customerId: 1, driverId: 1 }).expect(400);
  });

  it.each([
    ['customerId is not an integer', { customerId: 'abc' }],
    ['customerId is 0', { customerId: 0 }],
    ['driverId is negative', { driverId: -1 }],
  ])('should return 400 when %s', async (_label, body) => {
    await createUser(body).expect(400);
  });
});
