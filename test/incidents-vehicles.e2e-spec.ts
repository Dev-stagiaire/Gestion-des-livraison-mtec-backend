import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { existsSync, readdirSync } from 'fs';
import { unlink } from 'fs/promises';
import { join } from 'path';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In } from 'typeorm';
import { Customer } from '../src/customer/entities/customer.entity';
import { Delivery } from '../src/delivery/entities/delivery.entity';
import { Driver } from '../src/drivers/entities/driver.entity';
import { Incident } from '../src/incident/entities/incident.entity';
import { IncidentAttachement } from '../src/incident/entities/incident-attachement.entity';
import { Mission } from '../src/mission/entities/mission.entity';
import { User } from '../src/user/entities/user.entity';
import { Vehicle } from '../src/vehicle/entities/vehicule.entity';
import { REFERENTIAL } from '../src/referentials/referential-codes.const';
import { createApp, loadRefs } from './e2e-app';

// Plus petit PNG valide (1 × 1 pixel)
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const UPLOADS = join(process.cwd(), 'uploads', 'incidents');
const uploadedFiles = () => (existsSync(UPLOADS) ? readdirSync(UPLOADS) : []);

describe('Incidents and vehicles endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let tag: string;
  let user: User;
  let token: string;
  let vehicle: Vehicle;
  let delivery: Delivery;
  const cleanup: (() => Promise<unknown>)[] = [];
  let ref: Awaited<ReturnType<typeof loadRefs>>;
  const CUSTOMER_ABSENT = () => ref(REFERENTIAL.INCIDENT_TYPE, 'CUSTOMER_ABSENT');

  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await createApp();
    db = app.get(DataSource);
    ref = await loadRefs(app);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    tag = randomUUID().replace(/-/g, '').slice(0, 10);
    // Compte actif : ScopeService refuse les comptes inactifs (403) sur les routes de lecture
    user = await db.getRepository(User).save({ first_name: 'Ops', email: `ops.${tag}@example.test`, phone: `ops-${tag}`, password: 'x', is_active: true });
    token = await app.get(JwtService).signAsync({ sub: user.id });
    vehicle = await db.getRepository(Vehicle).save({ name: `Camion ${tag}`, plate_number: `P-${tag}`, payload_capacity: 1000 });
    const driverUser = await db.getRepository(User).save({ first_name: 'D', email: `d.${tag}@example.test`, phone: `d-${tag}`, password: 'x' });
    const driver = await db.getRepository(Driver).save({
      userId: driverUser.id, name: 'D', matricule: `M-${tag}`, phone: '0', licenseNumber: 'B', licenseValidated: '2030-01-01', statusId: ref(REFERENTIAL.DRIVER_STATUS, 'AVAILABLE'),
    });
    const mission = await db.getRepository(Mission).save({ reference: `MIS-${tag}`, driverId: driver.id, vehicleId: vehicle.id, date: '2026-12-10' as unknown as Date, statusId: ref(REFERENTIAL.MISSION_STATUS, 'PLANNED') });
    const customer = await db.getRepository(Customer).save({
      name: 'C', city: 'T', country: 'MG', postCode: '1', address: 'A', phone: '0', email: `c.${tag}@example.test`, latitude: 0, longitude: 0,
    });
    delivery = await db.getRepository(Delivery).save({
      reference: `LIV-${tag}`, customerId: customer.id, missionId: mission.id, rank: 1, date: new Date(), priority: ref(REFERENTIAL.DELIVERY_PRIORITY, 'NORMAL'), status: ref(REFERENTIAL.DELIVERY_STATUS, 'PLANNED'),
      recipientName: `Rabe ${tag}`, recipientPhone: '0', recipientAddressLatitude: 0, recipientAddressLongitude: 0, Delivery_address: 'A',
      arrivedAt: new Date(), // incident accepté seulement après l'arrivée sur le site
    } as Partial<Delivery>);
    cleanup.push(
      () => db.getRepository(Incident).find({ where: { deliveryId: delivery.id }, withDeleted: true })
        .then((incidents) => incidents.length
          ? db.getRepository(IncidentAttachement).delete({ incidentId: In(incidents.map((i) => i.id)) })
              .then(() => db.getRepository(Incident).delete({ id: In(incidents.map((i) => i.id)) }))
          : undefined),
      () => db.getRepository(Delivery).delete(delivery.id),
      () => db.getRepository(Mission).delete(mission.id),
      () => db.getRepository(Customer).delete(customer.id),
      () => db.getRepository(Driver).delete(driver.id),
      () => db.getRepository(Vehicle).delete({ name: In([`Camion ${tag}`, `Nouveau ${tag}`]) }),
      () => db.getRepository(User).delete({ id: In([user.id, driverUser.id]) }),
    );
  });

  afterEach(async () => {
    while (cleanup.length) await cleanup.shift()!();
  });

  const report = (body: Record<string, unknown> = {}) =>
    http().post(`/incident/report/${delivery.id}`).set(auth())
      .send({ checkLocalId: randomUUID(), type: CUSTOMER_ABSENT(), cause: 'Client absent', description: 'Porte fermée', latitude: -18.9, longitude: 47.5, ...body });

  describe('incidents', () => {
    it('should report incidents, allowing the same cause twice', async () => {
      const first = await report().expect(201);
      await report().expect(201);

      expect(first.body).toMatchObject({ deliveryId: delivery.id, type: CUSTOMER_ABSENT(), createdBy: user.id, cause: 'Client absent' });
    });

    it('should return 409 when the same checkLocalId is sent again (offline resend)', async () => {
      const checkLocalId = randomUUID();
      await report({ checkLocalId }).expect(201);
      await report({ checkLocalId }).expect(409);
    });

    it('should return 404 for an unknown delivery and 400 for an unknown type', async () => {
      await http().post('/incident/report/2147483000').set(auth())
        .send({ checkLocalId: randomUUID(), type: CUSTOMER_ABSENT(), cause: 'x', description: 'x', latitude: 0, longitude: 0 }).expect(404);
      await report({ type: 2147483000 }).expect(400);
      // Valeur d'un autre référentiel : refusée aussi
      await report({ type: ref(REFERENTIAL.DELIVERY_STATUS, 'PLANNED') }).expect(400);
    });

    it('should search in the recipient name and list by delivery', async () => {
      const incident = (await report().expect(201)).body;

      const res = await http().get('/incident/all').set(auth()).query({ searchTerm: `rabe ${tag}`, limit: 10, offset: 0 }).expect(200);
      expect(res.body.data.map((i: Incident) => i.id)).toEqual([incident.id]);

      const byDelivery = await http().get(`/incident/delivery/${delivery.id}`).set(auth()).expect(200);
      expect(byDelivery.body.total).toBe(1);
    });

    it('should upload a photo with a unique file name, serve it, and delete the file when refused', async () => {
      const incident = (await report().expect(201)).body;
      const before = uploadedFiles();

      const upload = (checkLocalId: string) => http().post(`/incident/${incident.id}/attachement`).set(auth())
        .field('checkLocalId', checkLocalId).attach('photo', PNG, { filename: 'photo.PNG', contentType: 'image/png' });

      const first = await upload(randomUUID()).expect(201);
      const second = await upload(randomUUID()).expect(201);
      expect(first.body.fileName).toMatch(/^[0-9a-f-]{36}\.png$/);
      expect(second.body.fileName).not.toBe(first.body.fileName);
      expect(uploadedFiles()).toEqual(expect.arrayContaining([first.body.fileName, second.body.fileName]));

      const file = await http().get(`/incident/attachement/${first.body.id}/file`).set(auth()).expect(200);
      expect(file.headers['content-type']).toContain('image/png');

      // Renvoi du même checkLocalId : 409 et le fichier reçu est supprimé
      const countBefore = uploadedFiles().length;
      await upload(first.body.checkLocalId).expect(409);
      expect(uploadedFiles().length).toBe(countBefore);

      for (const name of uploadedFiles().filter((f) => !before.includes(f))) await unlink(join(UPLOADS, name));
    });

    it('should return 404 (and keep no file) for an unknown incident, and 400 for a non image', async () => {
      const before = uploadedFiles().length;

      await http().post('/incident/2147483000/attachement').set(auth())
        .field('checkLocalId', randomUUID()).attach('photo', PNG, { filename: 'p.png', contentType: 'image/png' }).expect(404);
      await http().post('/incident/2147483000/attachement').set(auth())
        .field('checkLocalId', randomUUID()).attach('photo', Buffer.from('hello'), { filename: 'a.txt', contentType: 'text/plain' }).expect(400);

      expect(uploadedFiles().length).toBe(before);
    });
  });

  describe('vehicles', () => {
    it('should create a vehicle with its capacity, then find it with an OR search', async () => {
      const created = await http().post('/vehicle').set(auth())
        .send({ name: `Nouveau ${tag}`, plate_number: `NEW-${tag}`, marque: 'Isuzu', payload_capacity: 3500, cargo_volume: 18,
          statusId: ref(REFERENTIAL.VEHICLE_STATUS, 'AVAILABLE'), typeId: ref(REFERENTIAL.VEHICLE_TYPE, 'TRUCK') }).expect(201);
      expect(created.body).toMatchObject({
        payload_capacity: 3500, cargo_volume: 18,
        statusId: ref(REFERENTIAL.VEHICLE_STATUS, 'AVAILABLE'), typeId: ref(REFERENTIAL.VEHICLE_TYPE, 'TRUCK'),
      });
      await http().post('/vehicle').set(auth()).send({ name: `Nouveau ${tag}`, statusId: ref(REFERENTIAL.VEHICLE_TYPE, 'TRUCK') }).expect(400);

      const res = await http().get('/vehicle/find/all').set(auth()).query({ searchTerm: `new-${tag}`, limit: 10, offset: 0 }).expect(200);
      expect(res.body.data.map((v: Vehicle) => v.id)).toEqual([created.body.id]);
    });

    it('should return 409 for a duplicated plate and 400 for a negative capacity', async () => {
      await http().post('/vehicle').set(auth()).send({ name: `Nouveau ${tag}`, plate_number: vehicle.plate_number }).expect(409);
      await http().post('/vehicle').set(auth()).send({ name: `Nouveau ${tag}`, payload_capacity: -1 }).expect(400);
    });

    it('should update the capacity and soft delete', async () => {
      await http().patch(`/vehicle/update/${vehicle.id}`).set(auth()).send({ cargo_volume: 12 }).expect(200);
      await expect(db.getRepository(Vehicle).findOneBy({ id: vehicle.id })).resolves.toMatchObject({ cargo_volume: 12 });

      await http().delete(`/vehicle/delete/${vehicle.id}`).set(auth()).expect(200);
      await http().get(`/vehicle/find/${vehicle.id}`).set(auth()).expect(404);
      await db.getRepository(Vehicle).restore(vehicle.id);
    });

    it('should list the vehicle statuses and require authentication for external services', async () => {
      const statuses = await http().get('/vehicle/status').set(auth()).expect(200);
      expect(statuses.body.data).toContainEqual(expect.objectContaining({ id: ref(REFERENTIAL.VEHICLE_STATUS, 'MAINTENANCE'), code: 'MAINTENANCE' }));
      const types = await http().get('/vehicle/types').set(auth()).expect(200);
      expect(types.body.data.map((t: { code: string }) => t.code)).toEqual(expect.arrayContaining(['VAN', 'TRUCK', 'MOTORBIKE']));
      await http().get('/vehicle/external/service/1').expect(401);
    });
  });
});
