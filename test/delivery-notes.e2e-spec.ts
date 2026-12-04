import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In } from 'typeorm';
import { Customer } from '../src/customer/entities/customer.entity';
import { DeliveryNote } from '../src/delivery-note/entities/delivery-note.entity';
import { DeliveryNoteLine } from '../src/delivery-note/entities/delivery-note-line.entity';
import { Product } from '../src/delivery-note/entities/item.entity';
import { DeliveryNoteService } from '../src/delivery-note/delivery-note.service';
import { User } from '../src/user/entities/user.entity';
import { REFERENTIAL } from '../src/referentials/referential-codes.const';
import { createApp, ebpQuery, loadRefs } from './e2e-app';

// Fuseau de l'application par défaut : Indian/Antananarivo (UTC+3)
describe('Delivery notes endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let user: User;
  let customer: Customer;
  let token: string;
  let tag: string;
  let noteIds: number[];
  let ref: Awaited<ReturnType<typeof loadRefs>>;
  const STATUS = (code: string) => ref(REFERENTIAL.DELIVERY_NOTE_STATUS, code);
  const PRIORITY = (code: string) => ref(REFERENTIAL.DELIVERY_PRIORITY, code);

  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  const insertNote = async (overrides: Partial<DeliveryNote> = {}) => {
    const note = await db.getRepository(DeliveryNote).save({
      ebpId: `EBP-${randomUUID()}`, documentNumber: `BL-${tag}-${randomUUID().slice(0, 4)}`, documentDate: new Date(),
      ebpUpdatedAt: new Date('2000-01-01'), customerId: customer.id, customerName: customer.name, deliveryAddress: 'Lot 1',
      deliveryDate: new Date('2026-12-10T09:00:00Z'), status: STATUS('PENDING'), priority: PRIORITY('NORMAL'), ...overrides,
    } as Partial<DeliveryNote>);
    noteIds.push(note.id);
    return note;
  };

  beforeAll(async () => {
    app = await createApp();
    db = app.get(DataSource);
    ref = await loadRefs(app);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    noteIds = [];
    tag = randomUUID().replace(/-/g, '').slice(0, 10);
    user = await db.getRepository(User).save({
      first_name: 'Stock', email: `stock.${tag}@example.test`, phone: `stock-${tag}`, password: 'x', is_active: true,
    });
    token = await app.get(JwtService).signAsync({ sub: user.id });
    customer = await db.getRepository(Customer).save({
      ebpId: `CL-${tag}`, name: `Client ${tag}`, city: 'Antananarivo', country: 'MG', postCode: '101', address: 'Lot IVG 45',
      phone: '034', email: `c.${tag}@example.test`, latitude: -18.91, longitude: 47.52,
    });
  });

  afterEach(async () => {
    const notes = await db.getRepository(DeliveryNote).find({ where: { customerId: customer.id } });
    const ids = [...new Set([...noteIds, ...notes.map((n) => n.id)])];
    if (ids.length) {
      await db.getRepository(DeliveryNoteLine).delete({ deliveryNoteId: In(ids) });
      await db.getRepository(DeliveryNote).delete({ id: In(ids) });
    }
    await db.getRepository(Customer).delete(customer.id);
    await db.getRepository(User).delete(user.id);
    ebpQuery.mockReset();
  });

  describe('GET /delivery-note/all', () => {
    const list = (query: Record<string, unknown>) => http().get('/delivery-note/all').set(auth()).query(query);

    it('should search in the document number and the customer name, with the customer', async () => {
      const note = await insertNote();

      const res = await list({ search_term: note.documentNumber.toUpperCase(), limit: 10, offset: 0 }).expect(200);

      expect(res.body.total).toBe(1);
      expect(res.body.data[0]).toMatchObject({ id: note.id, customer: { id: customer.id } });
      await list({ search_term: customer.name, limit: 10, offset: 0 }).expect(200);
    });

    it('should filter on status and priority', async () => {
      await insertNote({ status: STATUS('PENDING'), priority: PRIORITY('NORMAL') });
      const urgent = await insertNote({ status: STATUS('RECEIVED'), priority: PRIORITY('URGENT') });

      const res = await list({ search_term: tag, status: STATUS('RECEIVED'), priority: PRIORITY('URGENT'), limit: 10, offset: 0 }).expect(200);

      expect(res.body.data.map((n: DeliveryNote) => n.id)).toEqual([urgent.id]);
    });

    it('should use the local day of Antananarivo for the date range (22:30 UTC is the next day)', async () => {
      const lateEvening = await insertNote({ deliveryDate: new Date('2026-12-09T22:30:00Z') }); // 10/12 01:30 local
      await insertNote({ deliveryDate: new Date('2026-12-09T20:30:00Z') });                     // 09/12 23:30 local

      const res = await list({ search_term: tag, startDate: '2026-12-10', endDate: '2026-12-10', limit: 10, offset: 0 }).expect(200);

      expect(res.body.data.map((n: DeliveryNote) => n.id)).toEqual([lateEvening.id]);
    });

    it('should sort by delivery date and paginate', async () => {
      const second = await insertNote({ deliveryDate: new Date('2026-12-11T08:00:00Z') });
      const first = await insertNote({ deliveryDate: new Date('2026-12-10T08:00:00Z') });

      const res = await list({ search_term: tag, limit: 1, offset: 1 }).expect(200);

      expect(res.body).toMatchObject({ total: 2, limit: 1, offset: 1 });
      expect(res.body.data[0].id).toBe(second.id);
      expect(first.id).toBeDefined();
    });

    it.each([
      ['limit is missing', { offset: 0 }],
      ['limit is above 100', { limit: 101, offset: 0 }],
      ['status is not a positive id', { limit: 10, offset: 0, status: 0 }],
      ['startDate is not a date', { limit: 10, offset: 0, startDate: '10/12/2026' }],
    ])('should return 400 when %s', async (_label, query) => {
      await list(query).expect(400);
    });

    it('should return 401 without token', async () => {
      await http().get('/delivery-note/all').query({ limit: 10, offset: 0 }).expect(401);
    });
  });

  describe('GET /delivery-note/by/date and /group/by', () => {
    it('should return the notes of one local day', async () => {
      const note = await insertNote({ deliveryDate: new Date('2026-12-09T21:00:00Z') }); // 10/12 00:00 local

      const res = await http().get('/delivery-note/by/date').set(auth())
        .query({ byDate: '2026-12-10', search_term: tag, limit: 10, offset: 0 }).expect(200);

      expect(res.body.data.map((n: DeliveryNote) => n.id)).toEqual([note.id]);
    });

    it('should count the notes and the high or urgent ones per local day, most recent first', async () => {
      await insertNote({ deliveryDate: new Date('2031-01-02T08:00:00Z'), priority: PRIORITY('URGENT') });
      await insertNote({ deliveryDate: new Date('2031-01-02T09:00:00Z'), priority: PRIORITY('LOW') });
      await insertNote({ deliveryDate: new Date('2031-01-01T22:00:00Z'), priority: PRIORITY('HIGH') }); // 02/01 01:00 local
      await insertNote({ deliveryDate: new Date('2031-01-01T08:00:00Z'), priority: PRIORITY('NORMAL') });

      const res = await http().get('/delivery-note/group/by').set(auth())
        .query({ startDate: '2031-01-01', endDate: '2031-01-02', limit: 10, offset: 0 }).expect(200);

      expect(res.body).toEqual({
        data: [
          { date: '2031-01-02', total: 3, priorityCount: 2 },
          { date: '2031-01-01', total: 1, priorityCount: 0 },
        ],
        total: 2,
        limit: 10,
        offset: 0,
      });
    });
  });

  describe('GET /delivery-note/find/:id and /:id/lines', () => {
    it('should return the note and its lines with their product', async () => {
      const note = await insertNote();
      const product = await db.getRepository(Product).save({ ebpId: `IT-${tag}`, name: 'Riz 25 kg', weight: 25 });
      await db.getRepository(DeliveryNoteLine).save({
        ebpId: `L-${tag}`, ebpUpdatedAt: new Date(), documentId: note.ebpId, deliveryNoteId: note.id, productId: product.id, lineType: 1, quantity: 4,
      });

      await http().get(`/delivery-note/find/${note.id}`).set(auth()).expect(200);
      const res = await http().get(`/delivery-note/${note.id}/lines`).set(auth()).expect(200);

      expect(res.body.total).toBe(1);
      expect(res.body.data[0]).toMatchObject({ quantity: 4, ebpItem: { name: 'Riz 25 kg' } });
      await db.getRepository(DeliveryNoteLine).delete({ deliveryNoteId: note.id });
      await db.getRepository(Product).delete(product.id);
    });

    it('should return 404 for an unknown note and 400 for a non numeric id', async () => {
      await http().get('/delivery-note/find/2147483000').set(auth()).expect(404);
      await http().get('/delivery-note/find/abc').set(auth()).expect(400);
    });
  });

  describe('PATCH /delivery-note/receive', () => {
    it('should mark the notes as received by the current user, now', async () => {
      const pending = await insertNote({ status: STATUS('PENDING') });
      const planned = await insertNote({ status: STATUS('PLANNED') });
      const before = Date.now();

      await http().patch('/delivery-note/receive').set(auth()).send({ deliveryNoteIds: [pending.id, planned.id], receivedBy: 1 }).expect(200);

      const [a, b] = await Promise.all([pending, planned].map((n) => db.getRepository(DeliveryNote).findOneByOrFail({ id: n.id })));
      expect(a).toMatchObject({ isReceiced: true, receivedBy: user.id, status: STATUS('RECEIVED') });
      expect(b).toMatchObject({ isReceiced: true, status: STATUS('PLANNED') }); // already planned: status kept
      expect(a.receivedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    });

    it('should return 404 and change nothing when a note does not exist', async () => {
      const note = await insertNote();

      await http().patch('/delivery-note/receive').set(auth()).send({ deliveryNoteIds: [note.id, 2147483000] }).expect(404);

      await expect(db.getRepository(DeliveryNote).findOneByOrFail({ id: note.id })).resolves.toMatchObject({ isReceiced: false });
    });

    it('should return 400 for an empty list', async () => {
      await http().patch('/delivery-note/receive').set(auth()).send({ deliveryNoteIds: [] }).expect(400);
    });
  });

  describe('statuses and priorities', () => {
    it('should list the statuses and priorities', async () => {
      const statuses = await http().get('/delivery-note/status').set(auth()).expect(200);
      const priorities = await http().get('/delivery-note/priorities').set(auth()).expect(200);

      expect(statuses.body.data).toContainEqual(expect.objectContaining({ id: STATUS('PENDING'), code: 'PENDING' }));
      expect(priorities.body.data).toContainEqual(expect.objectContaining({ id: PRIORITY('URGENT'), code: 'URGENT' }));
      expect(statuses.body.count).toBe(statuses.body.data.length);
    });
  });

  describe('EBP synchronisation', () => {
    it('should import the notes of imported customers with their lines, weight and volume', async () => {
      const docId = `DOC-${tag}`;
      ebpQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('FROM SaleDocumentLine')) {
          return [
            { ebpId: `L1-${tag}`, documentId: docId, productId: `IT1-${tag}`, lineType: 1, quantity: 4 },
            { ebpId: `L2-${tag}`, documentId: docId, productId: `IT2-${tag}`, lineType: 1, quantity: 2 },
          ];
        }
        if (sql.includes('FROM Item')) {
          return [
            { ebpId: `IT1-${tag}`, name: 'Riz', weight: 25, volume: 0.04, netWeight: 24.8 },
            { ebpId: `IT2-${tag}`, name: 'Huile', weight: 5, volume: 0.006, netWeight: 4.9 },
          ];
        }
        return [
          { ebpId: docId, documentNumber: `BL-${tag}`, customerCode: customer.ebpId, documentDate: new Date('2026-12-10T05:00:00Z'), documentType: 2, ebpUpdatedAt: new Date('2099-01-01') },
          { ebpId: `DOC-UNKNOWN-${tag}`, documentNumber: 'BL-X', customerCode: 'NOT-IMPORTED', documentDate: new Date(), documentType: 2, ebpUpdatedAt: new Date('2099-01-01') },
        ];
      });
      const service = app.get(DeliveryNoteService);
      service.startSync();
      try {
        await service.sync();
      } finally {
        service.stopSync();
      }

      const note = await db.getRepository(DeliveryNote).findOne({ where: { ebpId: docId }, relations: { lines: true } });
      expect(note).toMatchObject({
        documentNumber: `BL-${tag}`, customerId: customer.id, customerName: customer.name, deliveryAddress: 'Lot IVG 45',
        totalWeight: 110, totalVolume: 0.172, totolNetWeight: 109, status: STATUS('PENDING'), priority: PRIORITY('NORMAL'), isReceiced: false,
      });
      expect(note!.lines).toHaveLength(2);
      await expect(db.getRepository(DeliveryNote).findOneBy({ ebpId: `DOC-UNKNOWN-${tag}` })).resolves.toBeNull();
      await db.getRepository(DeliveryNoteLine).delete({ deliveryNoteId: note!.id });
      await db.getRepository(Product).delete({ ebpId: In([`IT1-${tag}`, `IT2-${tag}`]) });
    });
  });
});
