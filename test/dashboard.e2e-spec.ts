import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In } from 'typeorm';
import { Customer } from '../src/customer/entities/customer.entity';
import { Delivery } from '../src/delivery/entities/delivery.entity';
import { Driver } from '../src/drivers/entities/driver.entity';
import { Incident } from '../src/incident/entities/incident.entity';
import { Mission } from '../src/mission/entities/mission.entity';
import { REFERENTIAL } from '../src/referentials/referential-codes.const';
import { User } from '../src/user/entities/user.entity';
import { Vehicle } from '../src/vehicle/entities/vehicule.entity';
import { createApp, loadRefs } from './e2e-app';

// Statistiques du dashboard : vue vw_delivery_dashboard (vueSql.sql), créée au démarrage de l'application.
// Chaque test a son propre chauffeur : le filtre driverId isole ses livraisons des autres données de la base de test.
describe('Dashboard statistics (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let ref: Awaited<ReturnType<typeof loadRefs>>;
  let tag: string;
  let user: User;
  let driver: Driver;
  let vehicle: Vehicle;
  let customer: Customer;
  let otherCustomer: Customer;
  let mission: Mission;
  let token: string;

  const http = () => request(app.getHttpServer());
  const as = (value: string) => ({ Authorization: `Bearer ${value}` });
  const hoursFromNow = (hours: number) => new Date(Date.now() + hours * 3600 * 1000);

  const insertDelivery = (statusCode: string, fields: Partial<Delivery> = {}) =>
    db.getRepository(Delivery).save({
      reference: `LIV-${randomUUID().slice(0, 8)}`, customerId: customer.id, missionId: mission.id, rank: 1,
      date: '2026-12-10 12:00:00' as unknown as Date, status: ref(REFERENTIAL.DELIVERY_STATUS, statusCode),
      recipientName: 'Jean', recipientPhone: '034', recipientAddressLatitude: -18.9, recipientAddressLongitude: 47.5,
      Delivery_address: 'Lot 1', isClosed: statusCode === 'SUCCEEDED',
      ...fields,
    } as Partial<Delivery>);

  const createCustomer = (name: string) => db.getRepository(Customer).save({
    name: `${name} ${tag}`, city: 'Tana', country: 'MG', postCode: '101', address: 'Lot 1', phone: '034',
    email: `${name.toLowerCase()}.${tag}@example.test`, latitude: -18.9, longitude: 47.5,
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
    user = await db.getRepository(User).save({ first_name: 'Planner', email: `db.${tag}@example.test`, phone: `db-${tag}`, password: 'x' });
    driver = await db.getRepository(Driver).save({
      userId: user.id,
      name: `Rivo ${tag}`, matricule: `M-${tag}`, phone: '034', licenseNumber: 'B', licenseValidated: '2030-01-01', statusId: ref(REFERENTIAL.DRIVER_STATUS, 'AVAILABLE'),
    });
    vehicle = await db.getRepository(Vehicle).save({ name: `Camion ${tag}`, plate_number: `P-${tag}`, payload_capacity: 1000, cargo_volume: 10 });
    customer = await createCustomer('Client');
    otherCustomer = await createCustomer('Autre');
    mission = await db.getRepository(Mission).save({
      reference: `MIS-${tag}`, driverId: driver.id, vehicleId: vehicle.id, date: '2026-12-10', statusId: ref(REFERENTIAL.MISSION_STATUS, 'PLANNED'),
    } as unknown as Partial<Mission>);
    token = await app.get(JwtService).signAsync({ sub: user.id });

    const expected = new Date('2026-12-10T07:00:00.000Z');
    // Réussies : à l'heure, en retard, sans heure prévue (non évaluée)
    await insertDelivery('SUCCEEDED', { expectedArrivalTime: expected, closedAt: new Date('2026-12-10T06:50:00.000Z') });
    await insertDelivery('SUCCEEDED', { expectedArrivalTime: expected, closedAt: new Date('2026-12-10T07:30:00.000Z') });
    await insertDelivery('SUCCEEDED', { expectedArrivalTime: null, closedAt: new Date('2026-12-10T08:00:00.000Z') });
    // En cours : dans les délais, puis heure prévue dépassée (en retard)
    await insertDelivery('IN_PROGRESS', { expectedArrivalTime: hoursFromNow(2) });
    await insertDelivery('IN_PROGRESS', { expectedArrivalTime: hoursFromNow(-2) });
    await insertDelivery('PENDING', { expectedArrivalTime: null });
    // Autre client, autre jour
    await insertDelivery('PLANNED', { customerId: otherCustomer.id, date: '2026-11-15 12:00:00' as unknown as Date, expectedArrivalTime: hoursFromNow(5) });
    // Supprimée : exclue de la vue
    const removed = await insertDelivery('SUCCEEDED', { expectedArrivalTime: expected, closedAt: expected });
    await db.getRepository(Delivery).softDelete(removed.id);
  });

  afterEach(async () => {
    await db.getRepository(Delivery).delete({ missionId: mission.id });
    await db.getRepository(Mission).delete(mission.id);
    await db.getRepository(Customer).delete({ id: In([customer.id, otherCustomer.id]) });
    await db.getRepository(Vehicle).delete(vehicle.id);
    await db.getRepository(Driver).delete(driver.id);
    await db.getRepository(User).delete(user.id);
  });

  it('should compute the KPIs, results and punctuality of the driver from the view', async () => {
    const res = await http().get('/dashboard').set(as(token)).query({ driverId: driver.id }).expect(200);

    // La flotte (sans filtre) est vérifiée à part
    expect(res.body).toMatchObject({
      kpis: { total: 7, pending: 1, inProgress: 2, succeeded: 3 },
      results: {
        total: 7,
        completed: { count: 3, percentage: 42.9 },
        in_progress: { count: 1, percentage: 14.3 },
        late: { count: 1, percentage: 14.3 },
        failed: { count: 0, percentage: 0 },
      },
      punctuality: {
        evaluated: 2,
        onTime: { count: 1, percentage: 50 },
        late: { count: 1, percentage: 50 },
        rate: 50,
      },
    });
  });

  it('should apply the customer filter to the three sets', async () => {
    const res = await http().get('/dashboard').set(as(token)).query({ driverId: driver.id, customerId: otherCustomer.id }).expect(200);

    expect(res.body.kpis).toEqual({ total: 1, pending: 0, inProgress: 0, succeeded: 0 });
    expect(res.body.results.completed).toEqual({ count: 0, percentage: 0 });
    expect(res.body.punctuality).toMatchObject({ evaluated: 0, rate: 0 });
  });

  it('should filter on the planned day, both bounds included', async () => {
    const day = await http().get('/dashboard').set(as(token)).query({ driverId: driver.id, startDate: '2026-11-15', endDate: '2026-11-15' }).expect(200);
    expect(day.body.kpis.total).toBe(1);

    const from = await http().get('/dashboard').set(as(token)).query({ driverId: driver.id, startDate: '2026-12-10' }).expect(200);
    expect(from.body.kpis.total).toBe(6);
    expect(from.body.punctuality.rate).toBe(50);
  });

  // Incidents supprimés avec les livraisons (onDelete CASCADE) dans afterEach
  it('should count the incidents by type with the same filters as the deliveries', async () => {
    const [delivery] = await db.getRepository(Delivery).findBy({ missionId: mission.id, customerId: customer.id });
    const [otherDelivery] = await db.getRepository(Delivery).findBy({ missionId: mission.id, customerId: otherCustomer.id });
    const insertIncident = (deliveryId: number, typeCode: string) => db.getRepository(Incident).save({
      checkLocalId: randomUUID(), deliveryId, date: new Date(), type: ref(REFERENTIAL.INCIDENT_TYPE, typeCode),
      cause: 'Test', description: 'Test', latitude: -18.9, longitude: 47.5,
    });
    await insertIncident(delivery.id, 'DAMAGED_PACKAGE');
    await insertIncident(delivery.id, 'DAMAGED_PACKAGE');
    await insertIncident(otherDelivery.id, 'CUSTOMER_ABSENT');
    const removed = await insertIncident(delivery.id, 'WRONG_ADDRESS');
    await db.getRepository(Incident).softDelete(removed.id);

    const count = (body: { incidents: { types: { code: string; count: number }[] } }, code: string) =>
      body.incidents.types.find((type) => type.code === code)?.count;

    const all = (await http().get('/dashboard').set(as(token)).query({ driverId: driver.id }).expect(200)).body;
    expect(all.incidents.total).toBe(3);
    expect(count(all, 'DAMAGED_PACKAGE')).toBe(2);
    expect(count(all, 'CUSTOMER_ABSENT')).toBe(1);
    expect(count(all, 'WRONG_ADDRESS')).toBe(0);
    expect(all.incidents.types.find((type: { code: string }) => type.code === 'DAMAGED_PACKAGE')).toMatchObject({ name: 'Colis endommagé', percentage: 66.7 });

    // Client : incidents de ses livraisons ; période : date prévue de la livraison (autre client le 15/11)
    const byCustomer = (await http().get('/dashboard').set(as(token)).query({ driverId: driver.id, customerId: otherCustomer.id }).expect(200)).body;
    expect(byCustomer.incidents.total).toBe(1);
    const byDay = (await http().get('/dashboard').set(as(token)).query({ driverId: driver.id, startDate: '2026-12-10', endDate: '2026-12-10' }).expect(200)).body;
    expect(byDay.incidents.total).toBe(2);
  });

  it('should return zeros when nothing matches', async () => {
    const res = await http().get('/dashboard').set(as(token)).query({ driverId: driver.id, startDate: '2030-01-01' }).expect(200);

    expect(res.body.kpis).toEqual({ total: 0, pending: 0, inProgress: 0, succeeded: 0 });
    expect(res.body.results.late).toEqual({ count: 0, percentage: 0 });
    expect(res.body.punctuality.rate).toBe(0);
  });

  // La base de test contient d'autres véhicules : on compare les compteurs avant et après l'ajout
  it('should count the current vehicle statuses of the fleet, whatever the filters', async () => {
    const before = (await http().get('/dashboard').set(as(token)).expect(200)).body.fleet;

    const vehicles = await db.getRepository(Vehicle).save(
      ['ON_MISSION', 'AVAILABLE', 'MAINTENANCE', 'IMMOBILIZED', 'AVAILABLE'].map((code, index) => ({
        name: `Flotte ${tag} ${index}`, plate_number: `F-${tag}-${index}`, statusId: ref(REFERENTIAL.VEHICLE_STATUS, code),
      })),
    );
    // Supprimé : exclu de la vue
    await db.getRepository(Vehicle).softDelete(vehicles[4].id);

    try {
      const res = await http().get('/dashboard').set(as(token))
        .query({ driverId: driver.id, customerId: otherCustomer.id, startDate: '2030-01-01' }).expect(200);
      const fleet = res.body.fleet;

      expect(fleet.total - before.total).toBe(4);
      expect(fleet.inService.count - before.inService.count).toBe(1);
      expect(fleet.available.count - before.available.count).toBe(1);
      expect(fleet.immobilized.count - before.immobilized.count).toBe(2);
      expect(fleet.usageRate).toBe(Math.round((fleet.inService.count / fleet.total) * 1000) / 10);
      expect(fleet.immobilized.percentage).toBe(Math.round((fleet.immobilized.count / fleet.total) * 1000) / 10);
    } finally {
      await db.getRepository(Vehicle).delete({ id: In(vehicles.map((vehicle) => vehicle.id)) });
    }
  });

  it.each([
    ['the start date is invalid', { startDate: '15/11/2026' }],
    ['the customer id is not a positive integer', { customerId: 0 }],
    ['the driver id is not a number', { driverId: 'abc' }],
  ])('should fail with 400 when %s', async (_label, query) => {
    await http().get('/dashboard').set(as(token)).query(query).expect(400);
  });
});
