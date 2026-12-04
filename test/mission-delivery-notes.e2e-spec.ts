import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In } from 'typeorm';
import { Customer } from '../src/customer/entities/customer.entity';
import { DeliveryNote } from '../src/delivery-note/entities/delivery-note.entity';
import { Delivery } from '../src/delivery/entities/delivery.entity';
import { Driver } from '../src/drivers/entities/driver.entity';
import { Mission } from '../src/mission/entities/mission.entity';
import { User } from '../src/user/entities/user.entity';
import { Vehicle } from '../src/vehicle/entities/vehicule.entity';
import { REFERENTIAL } from '../src/referentials/referential-codes.const';
import { createApp, loadRefs } from './e2e-app';

// POST /mission/:id/delivery-notes et POST /mission/:id/deliveries/:deliveryId
describe('Adding delivery notes and deliveries to a mission (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let token: string;
  let tag: string;
  // Everything created by a test, deleted in reverse order in afterEach.
  let created: { entity: Function; ids: number[] }[];

  const track = <T extends { id: number }>(entity: Function, row: T): T => {
    let bucket = created.find((b) => b.entity === entity);
    if (!bucket) created.push((bucket = { entity, ids: [] }));
    bucket.ids.push(row.id);
    return row;
  };
  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  let user: User;
  let customer: Customer;
  let ref: Awaited<ReturnType<typeof loadRefs>>;

  const insertVehicle = async (payload_capacity: number | null, cargo_volume: number | null) =>
    track(Vehicle, await db.getRepository(Vehicle).save({ name: `Camion ${tag}`, payload_capacity, cargo_volume }));

  const insertMission = async (vehicle: Vehicle, overrides: Partial<Mission> = {}) => {
    const driverUser = track(User, await db.getRepository(User).save({
      first_name: 'Driver', email: `drv.${randomUUID()}@example.test`, phone: randomUUID(), password: 'x',
    }));
    const driver = track(Driver, await db.getRepository(Driver).save({
      userId: driverUser.id, name: 'Rivo', matricule: randomUUID(), phone: '034', licenseNumber: 'B', licenseValidated: '2030-01-01', statusId: ref(REFERENTIAL.DRIVER_STATUS, 'AVAILABLE'),
    }));
    return track(Mission, await db.getRepository(Mission).save({
      reference: `MIS-${tag}`, driverId: driver.id, vehicleId: vehicle.id, date: '2026-12-10' as unknown as Date,
      statusId: ref(REFERENTIAL.MISSION_STATUS, 'PLANNED'), isClosed: false, ...overrides,
    } as Partial<Mission>));
  };

  const insertNote = async (totalWeight: number | null, totalVolume: number | null, overrides: Partial<DeliveryNote> = {}) =>
    track(DeliveryNote, await db.getRepository(DeliveryNote).save({
      ebpId: `EBP-${randomUUID()}`, documentNumber: `BL-${randomUUID().slice(0, 8)}`, documentDate: new Date(),
      ebpUpdatedAt: new Date(), customerId: customer.id, customerName: customer.name, totalWeight, totalVolume,
      deliveryDate: new Date(), deliveryAddress: 'Lot II A 12', deliveryLatitude: -18.9, deliveryLongitude: 47.5,
      status: ref(REFERENTIAL.DELIVERY_NOTE_STATUS, 'RECEIVED'), priority: ref(REFERENTIAL.DELIVERY_PRIORITY, 'NORMAL'), isReceiced: true, receivedAt: new Date(), receivedBy: user.id, ...overrides,
    } as Partial<DeliveryNote>));

  const addNotes = (missionId: number, deliveryNoteIds: unknown) =>
    http().post(`/mission/${missionId}/delivery-notes`).set(auth()).send({ deliveryNoteIds });

  const trackDeliveries = async (missionId: number) => {
    const deliveries = await db.getRepository(Delivery).find({ where: { missionId }, order: { rank: 'ASC' } });
    deliveries.forEach((d) => track(Delivery, d));
    return deliveries;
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
    created = [];
    tag = randomUUID().replace(/-/g, '').slice(0, 10);
    user = track(User, await db.getRepository(User).save({
      first_name: 'Planner', email: `planner.${tag}@example.test`, phone: `planner-${tag}`, password: 'x', is_active: true,
    }));
    token = await app.get(JwtService).signAsync({ sub: user.id });
    customer = track(Customer, await db.getRepository(Customer).save({
      name: `Client ${tag}`, city: 'Antananarivo', country: 'MG', postCode: '101', address: 'Lot 1', phone: '0340000000',
      email: `client.${tag}@example.test`, latitude: -18.8, longitude: 47.4,
    }));
  });

  afterEach(async () => {
    // Deliveries first (they may have been created by the API without being tracked)
    const missionIds = created.find((b) => b.entity === Mission)?.ids ?? [];
    if (missionIds.length) await db.getRepository(Delivery).delete({ missionId: In(missionIds) });
    const order = [Delivery, Mission, Driver, Vehicle, DeliveryNote, Customer, User];
    for (const entity of order) {
      const ids = created.find((b) => b.entity === entity)?.ids ?? [];
      if (ids.length) await db.getRepository(entity as any).delete({ id: In(ids) });
    }
  });

  describe('POST /mission/:id/delivery-notes', () => {
    it('should create one planned delivery per note, in selection order, and update the mission load', async () => {
      const mission = await insertMission(await insertVehicle(1000, 10));
      const a = await insertNote(300, 2);
      const b = await insertNote(200, 1.5);

      const res = await addNotes(mission.id, [b.id, a.id]).expect(201);

      expect(res.body).toMatchObject({ total: 2, totalWeightKg: 500, totalVolumeM3: 3.5, fillRate: 50 });
      const deliveries = await trackDeliveries(mission.id);
      expect(deliveries.map((d) => [d.deliveryNoteId, d.rank, d.status])).toEqual([
        [b.id, 1, ref(REFERENTIAL.DELIVERY_STATUS, 'PLANNED')], [a.id, 2, ref(REFERENTIAL.DELIVERY_STATUS, 'PLANNED')],
      ]);
      // Les bons ajoutés sont planifiés
      await expect(db.getRepository(DeliveryNote).findOneBy({ id: a.id }))
        .resolves.toMatchObject({ status: ref(REFERENTIAL.DELIVERY_NOTE_STATUS, 'PLANNED') });
      expect(deliveries[0]).toMatchObject({
        customerId: customer.id, recipientName: customer.name, recipientPhone: customer.phone,
        recipientAddressLatitude: -18.9, recipientAddressLongitude: 47.5, Delivery_address: 'Lot II A 12', priority: ref(REFERENTIAL.DELIVERY_PRIORITY, 'NORMAL'),
      });
      await expect(db.getRepository(Mission).findOneBy({ id: mission.id })).resolves.toMatchObject({ totalWeightKg: 500, fillRate: 50 });
    });

    it('should continue the ranks after the deliveries already in the mission', async () => {
      const mission = await insertMission(await insertVehicle(1000, 10));
      await addNotes(mission.id, [(await insertNote(100, 1)).id]).expect(201);

      await addNotes(mission.id, [(await insertNote(100, 1)).id]).expect(201);

      expect((await trackDeliveries(mission.id)).map((d) => d.rank)).toEqual([1, 2]);
    });

    it('should return 422 with the notes that still fit, and add nothing, when the vehicle is too small', async () => {
      const mission = await insertMission(await insertVehicle(1000, 10));
      await addNotes(mission.id, [(await insertNote(600, 1)).id]).expect(201); // 400 kg restants
      const big = await insertNote(300, 1);
      const tooBig = await insertNote(200, 1);
      const small = await insertNote(50, 1);

      const res = await addNotes(mission.id, [big.id, tooBig.id, small.id]).expect(422);

      expect(res.body).toMatchObject({
        message: 'Pas assez de place dans le véhicule pour tous les bons sélectionnés',
        fittingDeliveryNoteIds: [big.id, small.id],
        rejectedDeliveryNoteIds: [tooBig.id],
        remainingWeightKg: 400,
        requestedWeightKg: 550,
      });
      expect(await trackDeliveries(mission.id)).toHaveLength(1);
    });

    it('should accept the notes returned in fittingDeliveryNoteIds', async () => {
      const mission = await insertMission(await insertVehicle(500, null));
      const notes = [await insertNote(300, 1), await insertNote(300, 1)];
      const refused = await addNotes(mission.id, notes.map((n) => n.id)).expect(422);

      await addNotes(mission.id, refused.body.fittingDeliveryNoteIds).expect(201);

      expect(await trackDeliveries(mission.id)).toHaveLength(1);
    });

    it('should check the volume as well as the weight', async () => {
      const mission = await insertMission(await insertVehicle(10000, 2));

      const res = await addNotes(mission.id, [(await insertNote(10, 3)).id]).expect(422);

      expect(res.body.remainingVolumeM3).toBe(2);
    });

    it('should not limit when the vehicle capacity is unknown, with a fill rate of 0', async () => {
      const mission = await insertMission(await insertVehicle(null, null));

      const res = await addNotes(mission.id, [(await insertNote(99999, 999)).id]).expect(201);

      expect(res.body.fillRate).toBe(0);
      await trackDeliveries(mission.id);
    });

    it('should use the customer position when the note has none', async () => {
      const mission = await insertMission(await insertVehicle(1000, 10));
      const note = await insertNote(10, 1, { deliveryLatitude: null, deliveryLongitude: null });

      await addNotes(mission.id, [note.id]).expect(201);

      expect((await trackDeliveries(mission.id))[0]).toMatchObject({ recipientAddressLatitude: -18.8, recipientAddressLongitude: 47.4 });
    });

    it('should return 409 when a note is already planned in a mission', async () => {
      const vehicle = await insertVehicle(1000, 10);
      const first = await insertMission(vehicle);
      const second = await insertMission(vehicle);
      const note = await insertNote(10, 1);
      await addNotes(first.id, [note.id]).expect(201);
      await trackDeliveries(first.id);

      const res = await addNotes(second.id, [note.id]).expect(409);
      expect(res.body.message).toBe(`Delivery notes already planned: ${note.id}`);
    });

    it('should return 409 when the mission is closed', async () => {
      const mission = await insertMission(await insertVehicle(1000, 10), { isClosed: true });

      await addNotes(mission.id, [(await insertNote(10, 1)).id]).expect(409);
    });

    it('should return 404 for an unknown mission or note', async () => {
      const mission = await insertMission(await insertVehicle(1000, 10));
      const note = await insertNote(10, 1);
      await db.getRepository(DeliveryNote).delete(note.id);

      const res = await addNotes(mission.id, [note.id]).expect(404);
      expect(res.body.message).toBe(`Delivery notes not found: ${note.id}`);
      await addNotes(2147483000, [note.id]).expect(404);
    });

    it.each([
      ['the list is empty', []],
      ['the list is not an array', 'abc'],
      ['an id is not an integer', [1.5]],
      ['an id is repeated', [3, 3]],
    ])('should return 400 when %s', async (_label, ids) => {
      await addNotes(1, ids).expect(400);
    });

    it('should return 401 without token', async () => {
      await http().post('/mission/1/delivery-notes').send({ deliveryNoteIds: [1] }).expect(401);
    });
  });

  describe('POST /mission/:id/deliveries/:deliveryId', () => {
    it('should move the delivery to the end of the mission and update both missions loads', async () => {
      const vehicle = await insertVehicle(1000, 10);
      const from = await insertMission(vehicle);
      const to = await insertMission(vehicle);
      await addNotes(to.id, [(await insertNote(100, 1)).id]).expect(201);
      await addNotes(from.id, [(await insertNote(200, 1)).id]).expect(201);
      const [delivery] = await trackDeliveries(from.id);
      await trackDeliveries(to.id);

      const res = await http().post(`/mission/${to.id}/deliveries/${delivery.id}`).set(auth()).expect(201);

      expect(res.body).toMatchObject({ id: delivery.id, missionId: to.id, rank: 2 });
      await expect(db.getRepository(Mission).findOneBy({ id: to.id })).resolves.toMatchObject({ totalWeightKg: 300 });
      await expect(db.getRepository(Mission).findOneBy({ id: from.id })).resolves.toMatchObject({ totalWeightKg: 0 });
    });

    it('should return 422 when the delivery does not fit in the vehicle', async () => {
      const from = await insertMission(await insertVehicle(null, null));
      const to = await insertMission(await insertVehicle(100, null));
      await addNotes(from.id, [(await insertNote(500, 1)).id]).expect(201);
      const [delivery] = await trackDeliveries(from.id);

      const res = await http().post(`/mission/${to.id}/deliveries/${delivery.id}`).set(auth()).expect(422);

      expect(res.body).toMatchObject({ remainingWeightKg: 100, fittingDeliveryNoteIds: [] });
    });

    it('should return 409 when the delivery is already in the mission', async () => {
      const mission = await insertMission(await insertVehicle(1000, 10));
      await addNotes(mission.id, [(await insertNote(10, 1)).id]).expect(201);
      const [delivery] = await trackDeliveries(mission.id);

      await http().post(`/mission/${mission.id}/deliveries/${delivery.id}`).set(auth()).expect(409);
    });

    it('should return 404 for an unknown delivery and 400 for a non numeric id', async () => {
      const mission = await insertMission(await insertVehicle(1000, 10));

      await http().post(`/mission/${mission.id}/deliveries/2147483000`).set(auth()).expect(404);
      await http().post(`/mission/${mission.id}/deliveries/abc`).set(auth()).expect(400);
    });
  });
});
