import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In } from 'typeorm';
import { Customer } from '../src/customer/entities/customer.entity';
import { Delivery } from '../src/delivery/entities/delivery.entity';
import { Driver } from '../src/drivers/entities/driver.entity';
import { IncidentAttachement } from '../src/incident/entities/incident-attachement.entity';
import { Incident } from '../src/incident/entities/incident.entity';
import { Mission } from '../src/mission/entities/mission.entity';
import { REFERENTIAL } from '../src/referentials/referential-codes.const';
import { User } from '../src/user/entities/user.entity';
import { Vehicle } from '../src/vehicle/entities/vehicule.entity';
import { createApp, loadRefs } from './e2e-app';

// Visibilité des incidents (ScopeService) : chauffeur → incidents des livraisons de ses missions ; client → de ses
// livraisons ; compte inactif → 403 ; administration → tout. Les données renvoyées ne sont pas modifiées.
describe('Incidents visibility by profile (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let ref: Awaited<ReturnType<typeof loadRefs>>;
  let tag: string;
  let vehicle: Vehicle;
  let tokens: Record<'admin' | 'driverA' | 'customerA' | 'inactive', string>;
  let missionIds: number[];
  let deliveryA: Delivery; // mission du chauffeur A, client A
  let deliveryB: Delivery; // mission du chauffeur B, client B
  let incidentA: Incident;
  let incidentB: Incident;
  let attachementB: IncidentAttachement;
  let userIds: number[];
  let driverIds: number[];
  let customerIds: number[];

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const ids = (body: { data: { id: number }[] }) => body.data.map((item) => item.id);
  // Recherche sur la cause (Panne <tag>) : seulement les incidents de ce test
  const list = (token: string) => http().get('/incident/all').set(as(token)).query({ searchTerm: tag, limit: 100, offset: 0 });

  const insertUser = async (label: string, is_active = true) => {
    const user = await db.getRepository(User).save({
      first_name: label, email: `${label}.${tag}@example.test`, phone: `${label}-${tag}`, password: 'x', is_active,
    });
    userIds.push(user.id);
    return user;
  };

  const tokenOf = (user: User) => app.get(JwtService).signAsync({ sub: user.id });

  const insertDriver = async (label: string) => {
    const user = await insertUser(label);
    const driver = await db.getRepository(Driver).save({
      userId: user.id, name: `${label} ${tag}`, matricule: `M-${label}-${tag}`, phone: '034', licenseNumber: 'B',
      licenseValidated: '2030-01-01', statusId: ref(REFERENTIAL.DRIVER_STATUS, 'AVAILABLE'),
    });
    driverIds.push(driver.id);
    return { user, driver };
  };

  const insertCustomer = async (label: string) => {
    const user = await insertUser(label);
    const customer = await db.getRepository(Customer).save({
      userId: user.id, name: `${label} ${tag}`, city: 'Tana', country: 'MG', postCode: '101', address: 'Lot 1', phone: '034',
      email: `c.${label}.${tag}@example.test`, latitude: -18.9, longitude: 47.5,
    });
    customerIds.push(customer.id);
    return { user, customer };
  };

  const insertDelivery = async (driverId: number, customerId: number) => {
    const mission = await db.getRepository(Mission).save({
      reference: `MIS-${tag}-${driverId}`, driverId, vehicleId: vehicle.id, date: '2026-12-10',
      statusId: ref(REFERENTIAL.MISSION_STATUS, 'PLANNED'),
    } as unknown as Partial<Mission>);
    missionIds.push(mission.id);
    return db.getRepository(Delivery).save({
      reference: `LIV-${randomUUID().slice(0, 8)}`, customerId, missionId: mission.id, rank: 1, date: '2026-12-10 12:00:00' as unknown as Date,
      status: ref(REFERENTIAL.DELIVERY_STATUS, 'IN_PROGRESS'), recipientName: 'Jean', recipientPhone: '034',
      recipientAddressLatitude: -18.9, recipientAddressLongitude: 47.5, Delivery_address: 'Lot 1', isClosed: false,
    } as Partial<Delivery>);
  };

  const insertIncident = (deliveryId: number) => db.getRepository(Incident).save({
    checkLocalId: randomUUID(), deliveryId, date: new Date(), type: ref(REFERENTIAL.INCIDENT_TYPE, 'CUSTOMER_ABSENT'),
    cause: `Panne ${tag}`, description: 'Test', latitude: -18.92, longitude: 47.52,
  });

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
    userIds = [];
    driverIds = [];
    customerIds = [];
    missionIds = [];

    vehicle = await db.getRepository(Vehicle).save({ name: `Camion ${tag}`, plate_number: `P-${tag}`, payload_capacity: 1000, cargo_volume: 10 });
    const admin = await insertUser('admin');
    const driverA = await insertDriver('drivera');
    const driverB = await insertDriver('driverb');
    const customerA = await insertCustomer('customera');
    const customerB = await insertCustomer('customerb');
    const inactive = await insertUser('inactive', false);

    deliveryA = await insertDelivery(driverA.driver.id, customerA.customer.id);
    deliveryB = await insertDelivery(driverB.driver.id, customerB.customer.id);
    incidentA = await insertIncident(deliveryA.id);
    incidentB = await insertIncident(deliveryB.id);
    attachementB = await db.getRepository(IncidentAttachement).save({
      checkLocalId: randomUUID(), incidentId: incidentB.id, fileName: 'absent.jpg', mimeType: 'image/jpeg',
    });

    tokens = {
      admin: await tokenOf(admin), driverA: await tokenOf(driverA.user),
      customerA: await tokenOf(customerA.user), inactive: await tokenOf(inactive),
    };
  });

  afterEach(async () => {
    // Incidents et photos supprimés avec les livraisons (onDelete CASCADE)
    await db.getRepository(Delivery).delete({ missionId: In(missionIds) });
    await db.getRepository(Mission).delete({ id: In(missionIds) });
    await db.getRepository(Customer).delete({ id: In(customerIds) });
    await db.getRepository(Driver).delete({ id: In(driverIds) });
    await db.getRepository(Vehicle).delete(vehicle.id);
    await db.getRepository(User).delete({ id: In(userIds) });
  });

  it('should let the administration see every incident', async () => {
    const res = await list(tokens.admin).expect(200);

    expect(ids(res.body).sort()).toEqual([incidentA.id, incidentB.id].sort());
    expect(res.body.total).toBe(2);
  });

  it('should not show a driver the incidents of another driver (list, detail, delivery and photo)', async () => {
    const res = await list(tokens.driverA).expect(200);
    expect(ids(res.body)).toEqual([incidentA.id]);
    expect(res.body.total).toBe(1);

    await http().get(`/incident/find/${incidentA.id}`).set(as(tokens.driverA)).expect(200);
    await http().get(`/incident/find/${incidentB.id}`).set(as(tokens.driverA)).expect(404);
    await http().get(`/incident/delivery/${deliveryA.id}`).set(as(tokens.driverA)).expect(200);
    await http().get(`/incident/delivery/${deliveryB.id}`).set(as(tokens.driverA)).expect(404);
    await http().get(`/incident/attachement/${attachementB.id}/file`).set(as(tokens.driverA)).expect(404);
  });

  it('should not show a customer the incidents of another customer, with unchanged data', async () => {
    const res = await list(tokens.customerA).expect(200);
    expect(ids(res.body)).toEqual([incidentA.id]);
    // Données de l'incident non modifiées (position GPS comprise)
    expect(res.body.data[0]).toMatchObject({ latitude: -18.92, longitude: 47.52 });

    await http().get(`/incident/find/${incidentB.id}`).set(as(tokens.customerA)).expect(404);
    await http().get(`/incident/delivery/${deliveryB.id}`).set(as(tokens.customerA)).expect(404);
    await http().get(`/incident/attachement/${attachementB.id}/file`).set(as(tokens.customerA)).expect(404);
  });

  it('should refuse an inactive account (403)', async () => {
    await list(tokens.inactive).expect(403);
    await http().get(`/incident/find/${incidentA.id}`).set(as(tokens.inactive)).expect(403);
  });
});
