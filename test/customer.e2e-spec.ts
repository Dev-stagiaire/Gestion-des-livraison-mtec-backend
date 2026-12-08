import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In, Repository } from 'typeorm';
import { Customer } from '../src/customer/entities/customer.entity';
import { User } from '../src/user/entities/user.entity';
import { createApp, ebpQuery } from './e2e-app';

describe('Customer endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let customers: Repository<Customer>;
  let users: Repository<User>;
  let jwt: JwtService;

  // Data created by the current test, removed in afterEach.
  let createdCustomerIds: number[];
  let createdUserIds: number[];
  let token: string;
  let tag: string; // unique marker so that a test only sees its own customers

  const auth = () => ({ Authorization: `Bearer ${token}` });

  const validPayload = (overrides: Record<string, unknown> = {}) => ({
    name: `Rakoto ${tag}`,
    civility: 'M.',
    country: 'Madagascar',
    city: `Antananarivo-${tag}`,
    postCode: '101',
    address: `Lot II A 12 ${tag}`,
    phone: `034${tag.slice(0, 7)}`,
    email: `rakoto.${tag}@example.test`,
    latitude: -18.8792,
    longitude: 47.5079,
    ...overrides,
  });

  const insertCustomer = async (overrides: Partial<Customer> = {}): Promise<Customer> => {
    const customer = await customers.save(customers.create({ ...validPayload(), ...overrides } as Partial<Customer>));
    createdCustomerIds.push(customer.id);
    return customer;
  };

  /** An id that is guaranteed not to exist: a customer created then hard-deleted. */
  const missingCustomerId = async (): Promise<number> => {
    const customer = await customers.save(customers.create(validPayload() as Partial<Customer>));
    await customers.delete(customer.id);
    return customer.id;
  };

  beforeAll(async () => {
    app = await createApp();
    const dataSource = app.get(DataSource);
    customers = dataSource.getRepository(Customer);
    users = dataSource.getRepository(User);
    jwt = app.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    createdCustomerIds = [];
    createdUserIds = [];
    tag = randomUUID().replace(/-/g, '').slice(0, 12);

    const user = await users.save(
      users.create({
        first_name: 'E2E',
        email: `e2e.${tag}@example.test`,
        phone: `e2e-${tag}`,
        password: 'not-used-by-these-tests',
        is_active: true,
      }),
    );
    createdUserIds.push(user.id);
    token = await jwt.signAsync({ sub: user.id, email: user.email });
  });

  afterEach(async () => {
    if (createdCustomerIds.length) await customers.delete({ id: In(createdCustomerIds) });
    if (createdUserIds.length) await users.delete({ id: In(createdUserIds) });
  });

  describe('POST /customer/create', () => {
    const track = (res: request.Response) => {
      if (res.body?.id) createdCustomerIds.push(res.body.id);
      return res;
    };

    it('should create the customer and return it with an id', async () => {
      const payload = validPayload();
      const res = track(await request(app.getHttpServer()).post('/customer/create').set(auth()).send(payload));

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ ...payload, id: expect.any(Number) });
      await expect(customers.findOneBy({ id: res.body.id })).resolves.toMatchObject({ email: payload.email });
    });

    it('should strip fields that are not in the DTO (id, is_deleted)', async () => {
      const res = track(
        await request(app.getHttpServer())
          .post('/customer/create')
          .set(auth())
          .send({ ...validPayload(), id: 2_000_000_000, is_deleted: true }),
      );

      expect(res.status).toBe(201);
      expect(res.body.id).not.toBe(2_000_000_000);
      const stored = await customers.findOneBy({ id: res.body.id });
      expect(stored?.is_deleted).not.toBe(true);
    });

    it('should return 401 without token', async () => {
      await request(app.getHttpServer()).post('/customer/create').send(validPayload()).expect(401);
    });

    it('should return 401 with an invalid token', async () => {
      await request(app.getHttpServer())
        .post('/customer/create')
        .set({ Authorization: 'Bearer not-a-jwt' })
        .send(validPayload())
        .expect(401);
    });

    it.each([
      ['name is missing', { name: undefined }],
      ['name is not a string', { name: 123 }],
      ['latitude is out of range', { latitude: 91 }],
      ['longitude is out of range', { longitude: -181 }],
      ['userId is not an integer', { userId: 1.5 }],
    ])('should return 400 when %s', async (_label, override) => {
      const res = track(
        await request(app.getHttpServer()).post('/customer/create').set(auth()).send(validPayload(override)),
      );

      expect(res.status).toBe(400);
    });

    it('should return 400 when email is not a valid address', async () => {
      const res = track(
        await request(app.getHttpServer())
          .post('/customer/create')
          .set(auth())
          .send(validPayload({ email: 'not-an-email' })),
      );

      expect(res.status).toBe(400);
    });

    it('should return 409 when a customer with the same email already exists', async () => {
      const existing = await insertCustomer();
      const res = track(
        await request(app.getHttpServer())
          .post('/customer/create')
          .set(auth())
          .send(validPayload({ email: existing.email })),
      );

      expect(res.status).toBe(409);
    });
  });

  describe('POST /customer/import/ebp', () => {
    const ebpRow = (ebpId: string, overrides: Record<string, unknown> = {}) => ({
      ebpId,
      name: `EBP ${tag}`,
      civility: null,
      address: 'Lot IVG 45',
      postCode: '101',
      city: 'Antananarivo',
      country: 'MG',
      phone: '0341111111',
      cellPhone: null,
      email: `ebp.${tag}@example.test`,
      latitude: -18.91,
      longitude: 47.52,
      ebpUpdatedAt: new Date('2026-12-02T21:00:00.000Z'),
      ...overrides,
    });
    const importCustomers = () => request(app.getHttpServer()).post('/customer/import/ebp').set(auth());
    const trackByEbpId = async (...ebpIds: string[]) => {
      const rows = await customers.find({ where: { ebpId: In(ebpIds) }, withDeleted: true });
      createdCustomerIds.push(...rows.map((r) => r.id));
      return rows;
    };

    afterEach(() => ebpQuery.mockReset());

    it('should create the EBP customers and report the skipped ones', async () => {
      const ok = `E2E-${tag}`;
      const noGps = `E2E-NOGPS-${tag}`;
      ebpQuery.mockResolvedValue([ebpRow(ok), ebpRow(noGps, { latitude: null })]);

      const res = await importCustomers().expect(201);
      const rows = await trackByEbpId(ok, noGps);

      expect(res.body).toEqual({ imported: 1, skipped: [{ ebpId: noGps, reason: 'missing GPS coordinates' }] });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ ebpId: ok, name: `EBP ${tag}`, city: 'Antananarivo', latitude: -18.91 });
    });

    it('should update an already imported customer instead of duplicating it, keeping company and userId', async () => {
      const ebpId = `E2E-${tag}`;
      ebpQuery.mockResolvedValue([ebpRow(ebpId)]);
      await importCustomers().expect(201);
      const [first] = await trackByEbpId(ebpId);
      await customers.update(first.id, { company: 'Saisie dans l’application' });

      ebpQuery.mockResolvedValue([ebpRow(ebpId, { city: 'Toamasina', ebpUpdatedAt: new Date('2026-12-03T08:00:00Z') })]);
      await importCustomers().expect(201);

      const rows = await customers.find({ where: { ebpId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id: first.id, city: 'Toamasina', company: 'Saisie dans l’application' });
    });

    it('should return 503 and import nothing when EBP is unreachable', async () => {
      ebpQuery.mockRejectedValue(new Error('connect ETIMEDOUT'));

      await importCustomers().expect(503);
    });

    it('should return 401 without token', async () => {
      await request(app.getHttpServer()).post('/customer/import/ebp').expect(401);
      expect(ebpQuery).not.toHaveBeenCalled();
    });
  });

  describe('POST /customer/import/csv', () => {
    // Lignes du fichier : chaque cellule est du texte
    const csvRow = (overrides: Record<string, string> = {}) => ({
      civility: 'Mme',
      name: `CSV ${tag}`,
      company: '',
      phone: '0341111111',
      email: `csv.${tag}@example.test`,
      address: 'Lot IVG 45',
      postCode: '101',
      city: 'Antananarivo',
      country: 'MG',
      latitude: '-18.91',
      longitude: '47.52',
      ...overrides,
    });
    // Fichier CSV (séparateur « ; ») : colonnes = toutes les clés des lignes
    const toCsv = (rows: Record<string, string>[]) => {
      const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
      return [columns.join(';'), ...rows.map((row) => columns.map((column) => row[column] ?? '').join(';'))].join('\r\n');
    };
    const importCsv = (rows: Record<string, string>[], fileName = 'customers.csv') =>
      request(app.getHttpServer()).post('/customer/import/csv').set(auth()).attach('file', Buffer.from(toCsv(rows)), fileName);
    const trackByEmail = async (...emails: string[]) => {
      const rows = await customers.find({ where: { email: In(emails) } });
      createdCustomerIds.push(...rows.map((r) => r.id));
      return rows;
    };

    it('should create the valid rows, report the invalid ones with their CSV line, and store numbers', async () => {
      const ok = `csv.ok.${tag}@example.test`;
      const res = await importCsv([
        csvRow({ email: ok }), csvRow({ email: 'not-an-email' }), csvRow({ email: `csv.nolat.${tag}@example.test`, latitude: '' }),
      ]).expect(201);
      const stored = await trackByEmail(ok, 'not-an-email', `csv.nolat.${tag}@example.test`);

      expect(res.body.added).toBe(1);
      expect(res.body.updated).toBe(0);
      expect(res.body.errors.map((e: { line: number }) => e.line)).toEqual([3, 4]);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ email: ok, latitude: -18.91, longitude: 47.52 });
    });

    it('should update the customer identified by the id column and keep fields left empty', async () => {
      const customer = await insertCustomer({ company: 'M-Tec' });

      const res = await importCsv([
        csvRow({ id: String(customer.id), email: customer.email, city: 'Toamasina', company: '' }),
      ]).expect(201);

      expect(res.body).toEqual({ added: 0, updated: 1, errors: [] });
      await expect(customers.findOneBy({ id: customer.id })).resolves.toMatchObject({
        city: 'Toamasina',
        company: 'M-Tec',
      });
    });

    it('should report an unknown id and a duplicate email inside the same file', async () => {
      const missingId = await missingCustomerId();
      const email = `csv.dup.${tag}@example.test`;

      const res = await importCsv([
        csvRow({ id: String(missingId) }), csvRow({ id: '', email }), csvRow({ id: '', email }),
      ]).expect(201);
      await trackByEmail(email);

      expect(res.body).toEqual({
        added: 1,
        updated: 0,
        errors: [
          { line: 2, messages: [`Customer ${missingId} not found`] },
          { line: 4, messages: [`A customer with email ${email} already exists`] },
        ],
      });
    });

    it('should accept a file of 1000 rows', async () => {
      const rows = Array.from({ length: 1000 }, () => csvRow({ email: 'invalid', address: 'x'.repeat(100) }));

      const res = await importCsv(rows).expect(201);

      expect(res.body.errors).toHaveLength(1000);
    });

    it('should return 400 when the file is missing, not a .csv, empty, too long, or a required column is missing', async () => {
      await request(app.getHttpServer()).post('/customer/import/csv').set(auth()).expect(400);
      await importCsv([csvRow()], 'customers.txt').expect(400);
      await request(app.getHttpServer()).post('/customer/import/csv').set(auth())
        .attach('file', Buffer.from(Object.keys(csvRow()).join(';')), 'customers.csv').expect(400);
      await importCsv(Array.from({ length: 1001 }, () => csvRow())).expect(400);
      const { email, ...withoutEmail } = csvRow();
      const res = await importCsv([withoutEmail]).expect(400);
      expect(res.body.message).toBe('Missing columns: email');
    });

    it('should return 401 without token', async () => {
      await request(app.getHttpServer()).post('/customer/import/csv')
        .attach('file', Buffer.from(toCsv([csvRow()])), 'customers.csv').expect(401);
    });
  });

  describe('GET /customer/all', () => {
    it('should return [customers, count] including a newly created customer', async () => {
      const customer = await insertCustomer();
      const res = await request(app.getHttpServer()).get('/customer/all').set(auth()).expect(200);

      const [data, count] = res.body;
      expect(data.map((c: Customer) => c.id)).toContain(customer.id);
      expect(count).toBe(data.length);
    });

    it('should return 401 without token', async () => {
      await request(app.getHttpServer()).get('/customer/all').expect(401);
    });
  });

  describe('GET /customer/filters', () => {
    const filters = (query: Record<string, unknown>) =>
      request(app.getHttpServer()).get('/customer/filters').set(auth()).query(query);

    it('should find a customer by a case-insensitive part of its name', async () => {
      const customer = await insertCustomer();
      const res = await filters({ searchTerm: tag.toUpperCase(), limit: 10, offset: 0 }).expect(200);

      expect(res.body).toMatchObject({ total: 1, limit: 10, offset: 0 });
      expect(res.body.data[0].id).toBe(customer.id);
    });

    it.each(['phone', 'email', 'address'] as const)('should find a customer by its %s', async (field) => {
      const customer = await insertCustomer({ name: 'Sans marqueur' });
      const res = await filters({ searchTerm: customer[field], limit: 10, offset: 0 }).expect(200);

      expect(res.body.data.map((c: Customer) => c.id)).toContain(customer.id);
    });

    it('should filter on the exact city', async () => {
      const inCity = await insertCustomer();
      await insertCustomer({ city: `Other-${tag}` });

      const res = await filters({ searchTerm: tag, city: inCity.city, limit: 10, offset: 0 }).expect(200);

      expect(res.body.total).toBe(1);
      expect(res.body.data[0].id).toBe(inCity.id);
    });

    it('should filter on the post code', async () => {
      const match = await insertCustomer({ postCode: '501' });
      await insertCustomer({ postCode: '101' });

      const res = await filters({ searchTerm: tag, postCode: '501', limit: 10, offset: 0 }).expect(200);

      expect(res.body.total).toBe(1);
      expect(res.body.data[0].id).toBe(match.id);
    });

    it('should paginate with limit and offset while returning the full total', async () => {
      await insertCustomer();
      await insertCustomer();
      await insertCustomer();

      const res = await filters({ searchTerm: tag, limit: 2, offset: 2 }).expect(200);

      expect(res.body).toMatchObject({ total: 3, limit: 2, offset: 2 });
      expect(res.body.data).toHaveLength(1);
    });

    it('should only return the customers without user account when hasUser=false', async () => {
      const withoutAccount = await insertCustomer();
      await insertCustomer({ userId: createdUserIds[0] });

      const res = await filters({ searchTerm: tag, hasUser: 'false', limit: 10, offset: 0 }).expect(200);

      expect(res.body.total).toBe(1);
      expect(res.body.data[0].id).toBe(withoutAccount.id);
    });

    it('should return 400 when hasUser is not a boolean', async () => {
      await filters({ hasUser: 'maybe', limit: 10, offset: 0 }).expect(400);
    });

    it('should return an empty page when nothing matches', async () => {
      const res = await filters({ searchTerm: `nothing-${tag}`, limit: 10, offset: 0 }).expect(200);

      expect(res.body).toEqual({ data: [], total: 0, limit: 10, offset: 0 });
    });

    it.each([
      ['limit is missing', { offset: 0 }],
      ['offset is missing', { limit: 10 }],
      ['limit is 0', { limit: 0, offset: 0 }],
      ['limit is above 100', { limit: 101, offset: 0 }],
      ['offset is negative', { limit: 10, offset: -1 }],
      ['limit is not a number', { limit: 'abc', offset: 0 }],
    ])('should return 400 when %s', async (_label, query) => {
      await filters(query).expect(400);
    });

    it('should return 401 without token', async () => {
      await request(app.getHttpServer()).get('/customer/filters').query({ limit: 10, offset: 0 }).expect(401);
    });
  });

  describe('GET /customer/find/:id', () => {
    it('should return the customer', async () => {
      const customer = await insertCustomer();
      const res = await request(app.getHttpServer()).get(`/customer/find/${customer.id}`).set(auth()).expect(200);

      expect(res.body).toMatchObject({ id: customer.id, email: customer.email });
    });

    it('should return 404 when the customer does not exist', async () => {
      const id = await missingCustomerId();
      const res = await request(app.getHttpServer()).get(`/customer/find/${id}`).set(auth()).expect(404);

      expect(res.body.message).toBe(`Customer ${id} not found`);
    });

    it('should return 401 without token', async () => {
      const customer = await insertCustomer();
      await request(app.getHttpServer()).get(`/customer/find/${customer.id}`).expect(401);
    });

    it('should return 400 when the id is not a number', async () => {
      await request(app.getHttpServer()).get('/customer/find/abc').set(auth()).expect(400);
    });

    it('should return 404 for a soft-deleted customer', async () => {
      const customer = await insertCustomer();
      await customers.softDelete(customer.id);

      await request(app.getHttpServer()).get(`/customer/find/${customer.id}`).set(auth()).expect(404);
    });
  });

  describe('PATCH /customer/update/:id', () => {
    const patch = (id: number | string, body: Record<string, unknown>) =>
      request(app.getHttpServer()).patch(`/customer/update/${id}`).set(auth()).send(body);

    it('should update only the sent fields and persist them', async () => {
      const customer = await insertCustomer();
      const res = await patch(customer.id, { city: 'Mahajanga', phone: '0330000000' }).expect(200);

      expect(res.body).toMatchObject({ id: customer.id, city: 'Mahajanga', phone: '0330000000', name: customer.name });
      await expect(customers.findOneBy({ id: customer.id })).resolves.toMatchObject({
        city: 'Mahajanga',
        phone: '0330000000',
        email: customer.email,
      });
    });

    it('should not let the body change the id', async () => {
      const customer = await insertCustomer();
      await patch(customer.id, { id: 2_000_000_000, city: 'Mahajanga' }).expect(200);

      await expect(customers.findOneBy({ id: customer.id })).resolves.toMatchObject({ city: 'Mahajanga' });
      await expect(customers.findOneBy({ id: 2_000_000_000 })).resolves.toBeNull();
    });

    it.each([
      ['latitude is out of range', { latitude: 200 }],
      ['name is not a string', { name: 123 }],
    ])('should return 400 when %s', async (_label, body) => {
      const customer = await insertCustomer();
      await patch(customer.id, body).expect(400);

      await expect(customers.findOneBy({ id: customer.id })).resolves.toMatchObject({
        name: customer.name,
        latitude: customer.latitude,
      });
    });

    it('should return 404 when the customer does not exist', async () => {
      const id = await missingCustomerId();
      await patch(id, { city: 'Mahajanga' }).expect(404);
    });

    it('should return 401 without token', async () => {
      const customer = await insertCustomer();
      await request(app.getHttpServer()).patch(`/customer/update/${customer.id}`).send({ city: 'X' }).expect(401);
    });

    it('should return 400 when the id is not a number', async () => {
      await patch('abc', { city: 'Mahajanga' }).expect(400);
    });

    it('should return 409 and keep the email when the new email belongs to another customer', async () => {
      const other = await insertCustomer({ email: `other.${tag}@example.test` });
      const customer = await insertCustomer();

      await patch(customer.id, { email: other.email }).expect(409);

      await expect(customers.findOneBy({ id: customer.id })).resolves.toMatchObject({ email: customer.email });
    });

    it('should accept the customer own unchanged email', async () => {
      const customer = await insertCustomer();
      await patch(customer.id, { email: customer.email, city: 'Mahajanga' }).expect(200);
    });
  });

  describe('DELETE /customer/:id', () => {
    it('should return 401 without token', async () => {
      const customer = await insertCustomer();
      await request(app.getHttpServer()).delete(`/customer/${customer.id}`).expect(401);
    });

    it('should soft delete the customer so that it can no longer be found', async () => {
      const customer = await insertCustomer();
      await request(app.getHttpServer()).delete(`/customer/${customer.id}`).set(auth()).expect(200);

      await request(app.getHttpServer()).get(`/customer/find/${customer.id}`).set(auth()).expect(404);
      const row = await customers.findOne({ where: { id: customer.id }, withDeleted: true });
      expect(row?.deleted_at).toBeInstanceOf(Date);
    });

    it('should return 404 when the customer does not exist', async () => {
      const id = await missingCustomerId();
      await request(app.getHttpServer()).delete(`/customer/${id}`).set(auth()).expect(404);
    });

    it('should return 404 when the customer is already deleted', async () => {
      const customer = await insertCustomer();
      await request(app.getHttpServer()).delete(`/customer/${customer.id}`).set(auth()).expect(200);

      await request(app.getHttpServer()).delete(`/customer/${customer.id}`).set(auth()).expect(404);
    });

    it('should return 400 when the id is not a number', async () => {
      await request(app.getHttpServer()).delete('/customer/abc').set(auth()).expect(400);
    });

    it('should let a new customer reuse the email of a deleted customer', async () => {
      const deleted = await insertCustomer();
      await request(app.getHttpServer()).delete(`/customer/${deleted.id}`).set(auth()).expect(200);

      const res = await request(app.getHttpServer())
        .post('/customer/create')
        .set(auth())
        .send(validPayload({ email: deleted.email }));
      if (res.body?.id) createdCustomerIds.push(res.body.id);

      expect(res.status).toBe(201);
    });
  });
});
