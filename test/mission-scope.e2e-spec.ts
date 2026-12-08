import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In } from 'typeorm';
import { Customer } from '../src/customer/entities/customer.entity';
import { Delivery } from '../src/delivery/entities/delivery.entity';
import { Driver } from '../src/drivers/entities/driver.entity';
import { Mission } from '../src/mission/entities/mission.entity';
import { REFERENTIAL } from '../src/referentials/referential-codes.const';
import { User } from '../src/user/entities/user.entity';
import { Vehicle } from '../src/vehicle/entities/vehicule.entity';
import { createApp, loadRefs } from './e2e-app';

// Visibilité des missions (ScopeService) : chauffeur → ses missions ; client → missions contenant ses livraisons
// (seulement ses livraisons, données inchangées) ; compte inactif → 403 ; administration → tout.
describe('Missions visibility by profile (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let ref: Awaited<ReturnType<typeof loadRefs>>;
  let tag: string;
  let vehicle: Vehicle;
  let tokens: Record<'admin' | 'driverA' | 'driverB' | 'customerA' | 'customerB' | 'inactive', string>;
  let missionA: Mission; // chauffeur A : une livraison du client A, une du client B
  let missionB: Mission; // chauffeur B : une livraison du client B
  let userIds: number[];
  let driverIds: number[];
  let customerIds: number[];

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const ids = (body: { data: { id: number }[] }) => body.data.map((item) => item.id);
  // Recherche sur le nom du véhicule (Camion <tag>) : seulement les missions de ce test
  const list = (token: string) => http().get('/mission/all').set(as(token)).query({ searchTerm: tag, limit: 100, offset: 0 });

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
      userId: user.id, name: `${label} ${tag}`, matricule: `M-${label}-${tag}`, phone: `034-${label}`, licenseNumber: 'B',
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

  const insertMission = (driverId: number) => db.getRepository(Mission).save({
    reference: `MIS-${tag}-${driverId}`, driverId, vehicleId: vehicle.id, date: '2026-12-10',
    statusId: ref(REFERENTIAL.MISSION_STATUS, 'PLANNED'), observation: 'Note interne',
  } as unknown as Partial<Mission>);

  const insertDelivery = (missionId: number, customerId: number, rank: number) => db.getRepository(Delivery).save({
    reference: `LIV-${randomUUID().slice(0, 8)}`, customerId, missionId, rank, date: '2026-12-10 12:00:00' as unknown as Date,
    status: ref(REFERENTIAL.DELIVERY_STATUS, 'IN_PROGRESS'), recipientName: 'Jean', recipientPhone: '034',
    recipientAddressLatitude: -18.9, recipientAddressLongitude: 47.5, Delivery_address: 'Lot 1', isClosed: false,
    arrivedAt: new Date(), arrivalLatitude: -18.91, arrivalLongitude: 47.51,
  } as Partial<Delivery>);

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

    vehicle = await db.getRepository(Vehicle).save({ name: `Camion ${tag}`, plate_number: `P-${tag}`, payload_capacity: 1000, cargo_volume: 10 });
    const admin = await insertUser('admin');
    const driverA = await insertDriver('drivera');
    const driverB = await insertDriver('driverb');
    const customerA = await insertCustomer('customera');
    const customerB = await insertCustomer('customerb');
    const inactive = await insertUser('inactive', false);

    missionA = await insertMission(driverA.driver.id);
    missionB = await insertMission(driverB.driver.id);
    await insertDelivery(missionA.id, customerA.customer.id, 1);
    await insertDelivery(missionA.id, customerB.customer.id, 2);
    await insertDelivery(missionB.id, customerB.customer.id, 1);

    tokens = {
      admin: await tokenOf(admin), driverA: await tokenOf(driverA.user), driverB: await tokenOf(driverB.user),
      customerA: await tokenOf(customerA.user), customerB: await tokenOf(customerB.user), inactive: await tokenOf(inactive),
    };
  });

  afterEach(async () => {
    await db.getRepository(Delivery).delete({ missionId: In([missionA.id, missionB.id]) });
    await db.getRepository(Mission).delete({ id: In([missionA.id, missionB.id]) });
    await db.getRepository(Customer).delete({ id: In(customerIds) });
    await db.getRepository(Driver).delete({ id: In(driverIds) });
    await db.getRepository(Vehicle).delete(vehicle.id);
    await db.getRepository(User).delete({ id: In(userIds) });
  });

  it('should let the administration see every mission and every delivery', async () => {
    const res = await list(tokens.admin).expect(200);
    expect(ids(res.body).sort()).toEqual([missionA.id, missionB.id].sort());
    expect(res.body.total).toBe(2);

    const deliveries = await http().get(`/mission/all/deliveries/${missionA.id}`).set(as(tokens.admin)).expect(200);
    expect(deliveries.body.total).toBe(2);
  });

  it('should not show a driver the missions of another driver (list and detail)', async () => {
    const res = await list(tokens.driverA).expect(200);
    expect(ids(res.body)).toEqual([missionA.id]);
    expect(res.body.total).toBe(1);

    await http().get(`/mission/find/${missionA.id}`).set(as(tokens.driverA)).expect(200);
    await http().get(`/mission/find/${missionB.id}`).set(as(tokens.driverA)).expect(404);
    await http().get(`/mission/all/deliveries/${missionB.id}`).set(as(tokens.driverA)).expect(404);
    await http().get(`/mission/${missionB.id}/validations`).set(as(tokens.driverA)).expect(404);
  });

  it('should show a customer only the missions of its deliveries, with only its deliveries', async () => {
    const res = await list(tokens.customerA).expect(200);
    expect(ids(res.body)).toEqual([missionA.id]);

    await http().get(`/mission/find/${missionB.id}`).set(as(tokens.customerA)).expect(404);
    await http().get(`/mission/find/${missionA.id}`).set(as(tokens.customerA)).expect(200);

    // Mission partagée avec le client B : seulement sa livraison, données inchangées (position GPS comprise)
    const deliveries = await http().get(`/mission/all/deliveries/${missionA.id}`).set(as(tokens.customerA)).expect(200);
    expect(deliveries.body.total).toBe(1);
    expect(deliveries.body.data[0]).toMatchObject({ customerId: customerIds[0], arrivalLatitude: -18.91, arrivalLongitude: 47.51 });
  });

  it('should show a customer every mission that holds one of its deliveries', async () => {
    const res = await list(tokens.customerB).expect(200);
    expect(ids(res.body).sort()).toEqual([missionA.id, missionB.id].sort());
  });

  it('should refuse an inactive account (403)', async () => {
    await list(tokens.inactive).expect(403);
    await http().get(`/mission/find/${missionA.id}`).set(as(tokens.inactive)).expect(403);
  });
});
