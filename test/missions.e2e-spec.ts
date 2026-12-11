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
import { MissionValidation } from '../src/mission/entities/mission-validation.entity';
import { Incident } from '../src/incident/entities/incident.entity';
import { REFERENTIAL } from '../src/referentials/referential-codes.const';
import { Role } from '../src/role/entities/role.entity';
import { User } from '../src/user/entities/user.entity';
import { Vehicle } from '../src/vehicle/entities/vehicule.entity';
import { createApp, loadRefs } from './e2e-app';

// Missions (hors ajout de bons : voir mission-delivery-notes.e2e-spec.ts) et événements de livraison
describe('Missions and deliveries endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let ref: Awaited<ReturnType<typeof loadRefs>>;
  let tag: string;
  let planner: User;
  let driverUser: User;
  let driver: Driver;
  let vehicle: Vehicle;
  let customer: Customer;
  let plannerToken: string;
  let driverToken: string;

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const tomorrow = () => new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);

  const createMission = (body: Record<string, unknown> = {}) =>
    http().post('/mission/create').set(as(plannerToken))
      .send({ driverId: driver.id, vehicleId: vehicle.id, date: tomorrow(), plannedDepartureTime: '08:20', ...body });

  const insertNote = (totalWeight: number, totalVolume: number) =>
    db.getRepository(DeliveryNote).save({
      ebpId: `EBP-${randomUUID()}`, documentNumber: `BL-${tag}-${randomUUID().slice(0, 4)}`, documentDate: new Date(),
      ebpUpdatedAt: new Date('2000-01-01'), customerId: customer.id, customerName: customer.name, deliveryAddress: 'Lot 1',
      deliveryDate: new Date(), deliveryLatitude: -18.9, deliveryLongitude: 47.5, totalWeight, totalVolume,
      status: ref(REFERENTIAL.DELIVERY_NOTE_STATUS, 'RECEIVED'), priority: ref(REFERENTIAL.DELIVERY_PRIORITY, 'NORMAL'),
    } as Partial<DeliveryNote>);

  // Compte avec un rôle (validations réservées par @AuthorizedRoles) ; rôle partagé par les tests : créé s'il manque, jamais supprimé
  const tokenWithRole = async (name: string) => {
    const role = await db.getRepository(Role).findOne({ where: { name } }) ?? await db.getRepository(Role).save({ name, permissions: [] });
    const id = randomUUID().slice(0, 12);
    const user = await db.getRepository(User).save({
      first_name: name, email: `${name.toLowerCase()}.${id}@example.test`, phone: `${name}-${id}`, password: 'x', is_active: true, role,
    });
    return app.get(JwtService).signAsync({ sub: user.id });
  };

  beforeAll(async () => {
    app = await createApp();
    db = app.get(DataSource);
    // Statuts de mission : référentiel MISSION_STATUS, créé au démarrage de l'application
    ref = await loadRefs(app);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    tag = randomUUID().replace(/-/g, '').slice(0, 10);
    // Comptes actifs : ScopeService refuse les comptes inactifs (403) sur les routes de lecture
    // Rôle PLANIFICATEUR : exigé par la création de mission (@AuthorizedRoles) ; rôle partagé : créé s'il manque, jamais supprimé
    const plannerRole = await db.getRepository(Role).findOne({ where: { name: 'PLANIFICATEUR' } })
      ?? await db.getRepository(Role).save({ name: 'PLANIFICATEUR', permissions: [] });
    planner = await db.getRepository(User).save({ first_name: 'Planner', email: `pl.${tag}@example.test`, phone: `pl-${tag}`, password: 'x', is_active: true, role: plannerRole });
    // Rôle DRIVER : exigé par les routes du chauffeur (@AuthorizedRoles) ; rôle partagé : créé s'il manque, jamais supprimé
    const driverRole = await db.getRepository(Role).findOne({ where: { name: 'DRIVER' } })
      ?? await db.getRepository(Role).save({ name: 'DRIVER', permissions: [] });
    driverUser = await db.getRepository(User).save({ first_name: 'Rivo', email: `dr.${tag}@example.test`, phone: `dr-${tag}`, password: 'x', is_active: true, role: driverRole });
    driver = await db.getRepository(Driver).save({
      userId: driverUser.id, name: `Rivo ${tag}`, matricule: `M-${tag}`, phone: '034', licenseNumber: 'B', licenseValidated: '2030-01-01', statusId: ref(REFERENTIAL.DRIVER_STATUS, 'AVAILABLE'),
    });
    vehicle = await db.getRepository(Vehicle).save({ name: `Camion ${tag}`, plate_number: `P-${tag}`, payload_capacity: 1000, cargo_volume: 10 });
    customer = await db.getRepository(Customer).save({
      name: `Client ${tag}`, city: 'Tana', country: 'MG', postCode: '101', address: 'Lot 1', phone: '034',
      email: `c.${tag}@example.test`, latitude: -18.9, longitude: 47.5,
    });
    plannerToken = await app.get(JwtService).signAsync({ sub: planner.id });
    driverToken = await app.get(JwtService).signAsync({ sub: driverUser.id });
  });

  afterEach(async () => {
    const missions = await db.getRepository(Mission).find({ where: { driverId: driver.id }, withDeleted: true });
    const missionIds = missions.map((m) => m.id);
    if (missionIds.length) {
      await db.getRepository(Delivery).delete({ missionId: In(missionIds) });
      await db.getRepository(MissionValidation).delete({ missionId: In(missionIds) });
      await db.getRepository(Mission).delete({ id: In(missionIds) });
    }
    await db.getRepository(DeliveryNote).delete({ customerId: customer.id });
    await db.getRepository(Customer).delete(customer.id);
    await db.getRepository(Vehicle).delete(vehicle.id);
    await db.getRepository(Driver).delete(driver.id);
    await db.getRepository(User).delete({ id: In([planner.id, driverUser.id]) });
  });

  describe('POST /mission/create', () => {
    it('should store the departure and return points of the mission', async () => {
      const res = await createMission({ departureLatitude: -18.91, departureLongitude: 47.52, returnLatitude: '-18.95', returnLongitude: '47.55' }).expect(201);

      expect(res.body).toMatchObject({ departureLatitude: -18.91, departureLongitude: 47.52, returnLatitude: -18.95, returnLongitude: 47.55 });
      await createMission({ departureLatitude: 95 }).expect(400);
      await createMission({ returnLongitude: 200 }).expect(400);
    });

    it('should create a planned mission with a reference and the local departure time', async () => {
      const res = await createMission({ date: '2026-12-10', plannedDepartureTime: '08:20' }).expect(201);

      expect(res.body).toMatchObject({
        driverId: driver.id, vehicleId: vehicle.id, date: '2026-12-10', isClosed: false, isAccepted: false,
        status: { code: 'PLANNED' }, statusId: ref(REFERENTIAL.MISSION_STATUS, 'PLANNED'), reference: expect.stringMatching(/^MIS-20261210-/),
      });
      // 08:20 à Antananarivo (UTC+3) = 05:20 UTC
      expect(new Date(res.body.plannedDepartureTime).toISOString()).toBe('2026-12-10T05:20:00.000Z');
      expect(res.body.driver.user).not.toHaveProperty('password');
    });

    it.each([
      ['the driver does not exist', { driverId: 2147483000 }, 404],
      ['the vehicle does not exist', { vehicleId: 2147483000 }, 404],
      ['the date is invalid', { date: '10/12/2026' }, 400],
      ['the departure time is invalid', { plannedDepartureTime: '25:00' }, 400],
    ])('should fail when %s', async (_label, body, status) => {
      await createMission(body).expect(status);
    });
  });

  describe('GET /mission/all', () => {
    it('should search by driver or vehicle and filter on open missions and inclusive dates', async () => {
      const open = (await createMission({ date: '2026-12-10' }).expect(201)).body;
      const closed = (await createMission({ date: '2026-12-11' }).expect(201)).body;
      await db.getRepository(Mission).update(closed.id, { isClosed: true });

      const res = await http().get('/mission/all').set(as(plannerToken))
        .query({ searchTerm: `camion ${tag}`, startDate: '2026-12-10', endDate: '2026-12-11', isClosed: 'false', limit: 10, offset: 0 }).expect(200);

      expect(res.body.data.map((m: Mission) => m.id)).toEqual([open.id]);
      expect(res.body.data[0].vehicle).toMatchObject({ id: vehicle.id });
    });

    // Nouvelle livraison : missions planifiées ou assignées
    it('should filter on several statuses with statusIds', async () => {
      const planned = (await createMission().expect(201)).body;
      const assigned = (await createMission().expect(201)).body;
      const onRoute = (await createMission().expect(201)).body;
      await db.getRepository(Mission).update(assigned.id, { statusId: ref(REFERENTIAL.MISSION_STATUS, 'ASSIGNED') });
      await db.getRepository(Mission).update(onRoute.id, { statusId: ref(REFERENTIAL.MISSION_STATUS, 'ON_ROUTE') });
      const statusIds = [ref(REFERENTIAL.MISSION_STATUS, 'PLANNED'), ref(REFERENTIAL.MISSION_STATUS, 'ASSIGNED')];

      const ids = async (value: string | string[]) =>
        (await http().get('/mission/all').set(as(plannerToken))
          .query({ statusIds: value, driverId: driver.id, limit: 10, offset: 0 }).expect(200)).body.data.map((m: Mission) => m.id).sort();

      // "3,4" (envoyé par le front) ou paramètre répété
      expect(await ids(statusIds.join(','))).toEqual([planned.id, assigned.id].sort());
      expect(await ids(statusIds.map(String))).toEqual([planned.id, assigned.id].sort());
      await http().get('/mission/all').set(as(plannerToken)).query({ statusIds: 'abc', limit: 10, offset: 0 }).expect(400);
    });

    it('should return 400 when limit is above 100', async () => {
      await http().get('/mission/all').set(as(plannerToken)).query({ limit: 101, offset: 0 }).expect(400);
    });
  });

  describe('PATCH /mission/:id and DELETE /mission/:id', () => {
    it('should update the departure time and recompute the fill rate when the vehicle changes', async () => {
      const mission = (await createMission({ date: '2026-12-10' }).expect(201)).body;
      await http().post(`/mission/${mission.id}/delivery-notes`).set(as(plannerToken))
        .send({ deliveryNoteIds: [(await insertNote(500, 1)).id] }).expect(201);
      const bigger = await db.getRepository(Vehicle).save({ name: `Gros ${tag}`, payload_capacity: 2000, cargo_volume: 20 });

      const res = await http().patch(`/mission/${mission.id}`).set(as(plannerToken))
        .send({ vehicleId: bigger.id, plannedDepartureTime: '09:00' }).expect(200);

      expect(new Date(res.body.plannedDepartureTime).toISOString()).toBe('2026-12-10T06:00:00.000Z');
      await expect(db.getRepository(Mission).findOneBy({ id: mission.id })).resolves.toMatchObject({ fillRate: 25 });
      await db.getRepository(Delivery).delete({ missionId: mission.id });
      await db.getRepository(Mission).update(mission.id, { vehicleId: vehicle.id });
      await db.getRepository(Vehicle).delete(bigger.id);
    });

    it('should refuse to delete a mission that still has deliveries, then delete it once empty', async () => {
      const mission = (await createMission().expect(201)).body;
      await http().post(`/mission/${mission.id}/delivery-notes`).set(as(plannerToken))
        .send({ deliveryNoteIds: [(await insertNote(1, 0)).id] }).expect(201);

      await http().delete(`/mission/${mission.id}`).set(as(plannerToken)).expect(409);
      await db.getRepository(Delivery).delete({ missionId: mission.id });
      await http().delete(`/mission/${mission.id}`).set(as(plannerToken)).expect(200);
      await http().get(`/mission/find/${mission.id}`).set(as(plannerToken)).expect(404);
    });
  });

  describe('GET /mission/find/assign/to', () => {
    it('should flag the missions of the driver having a delivery with an incident', async () => {
      const [withIncident, without] = [(await createMission().expect(201)).body, (await createMission().expect(201)).body];
      const note = await insertNote(1, 0);
      await http().post(`/mission/${withIncident.id}/delivery-notes`).set(as(plannerToken)).send({ deliveryNoteIds: [note.id] }).expect(201);
      const [delivery] = await db.getRepository(Delivery).findBy({ missionId: withIncident.id });
      await db.getRepository(Incident).save({
        checkLocalId: randomUUID(), deliveryId: delivery.id, date: new Date(), cause: 'Panne', description: 'Test', latitude: 0, longitude: 0,
      });

      const res = await http().get('/mission/find/assign/to').set(as(driverToken)).expect(200);
      const flags = Object.fromEntries((res.body.data as { id: number; hasIncident: boolean }[]).map((mission) => [mission.id, mission.hasIncident]));
      expect(flags).toEqual({ [withIncident.id]: true, [without.id]: false });
    });
  });

  describe('accept and validations', () => {
    it('should let only the driver of the mission accept it, once', async () => {
      const mission = (await createMission().expect(201)).body;

      await http().patch(`/mission/accept/${mission.id}`).set(as(plannerToken)).expect(403);
      const res = await http().patch(`/mission/accept/${mission.id}`).set(as(driverToken)).expect(200);
      expect(res.body).toMatchObject({ isAccepted: true });
      await http().patch(`/mission/accept/${mission.id}`).set(as(driverToken)).expect(409);
    });

    it('should record one plan validation per day, and close the mission on closure validation', async () => {
      const mission = (await createMission().expect(201)).body;

      // Planning et clôture : rôles ADMIN et RESPONSABLE seulement (plannerToken : rôle PLANIFICATEUR)
      const responsableToken = await tokenWithRole('RESPONSABLE');
      await http().patch(`/mission/${mission.id}/validate/planing`).set(as(plannerToken)).expect(403);
      await http().patch(`/mission/${mission.id}/validate/planing`).set(as(responsableToken)).expect(200);
      await http().patch(`/mission/${mission.id}/validate/planing`).set(as(responsableToken)).expect(409);
      await http().patch(`/mission/${mission.id}/validate/closure`).set(as(plannerToken)).expect(403);
      // Validation possible seulement après la clôture par le chauffeur (closeMission) : simulée ici
      await db.getRepository(Mission).update(mission.id, { isClosed: true, closedAt: new Date() });
      await http().patch(`/mission/${mission.id}/validate/closure`).set(as(responsableToken)).expect(200);

      const validations = await http().get(`/mission/${mission.id}/validations`).set(as(plannerToken)).expect(200);
      expect(validations.body.data.map((v: MissionValidation) => v.type).sort()).toEqual(['closure', 'delivery_plan']);
      expect(validations.body.data[0].validatedByUser).not.toHaveProperty('password');
      await expect(db.getRepository(Mission).findOne({ where: { id: mission.id }, relations: { status: true } }))
        .resolves.toMatchObject({ isClosed: true, status: { code: 'CLOSED' } });
      await http().patch(`/mission/${mission.id}`).set(as(plannerToken)).send({ observation: 'x' }).expect(409);
    });
  });

  describe('eligible and suggested missions', () => {
    it('should list the open missions with room for all the notes, or suggest the one taking the most', async () => {
      const mission = (await createMission().expect(201)).body;
      const small = await insertNote(400, 1);
      const big = await insertNote(900, 1);

      const eligible = await http().post('/mission/eligible').set(as(plannerToken)).send({ deliveryNoteIds: [small.id] }).expect(201);
      expect(eligible.body.data.map((m: Mission) => m.id)).toContain(mission.id);

      const none = await http().post('/mission/eligible').set(as(plannerToken)).send({ deliveryNoteIds: [small.id, big.id] }).expect(201);
      expect(none.body.data.map((m: Mission) => m.id)).not.toContain(mission.id);

      const suggested = await http().post('/mission/suggested').set(as(plannerToken)).send({ deliveryNoteIds: [small.id, big.id] }).expect(201);
      expect(suggested.body.deliveryNoteIds.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('delivery events on site', () => {
    const event = (path: string, id: number, token: string, body: Record<string, unknown> = {}) =>
      http().post(`/delivery/${path}/${id}`).set(as(token))
        .send({ occurredAt: new Date().toISOString(), latitude: -18.9, longitude: 47.5, accuracy: 5, ...body });

    it('should record arrival then closure for the driver of the mission, and mark the note delivered', async () => {
      const mission = (await createMission().expect(201)).body;
      const note = await insertNote(1, 0);
      await http().post(`/mission/${mission.id}/delivery-notes`).set(as(plannerToken)).send({ deliveryNoteIds: [note.id] }).expect(201);
      const [delivery] = await db.getRepository(Delivery).findBy({ missionId: mission.id });

      await event('arrive-at', delivery.id, plannerToken).expect(403);
      await event('close', delivery.id, driverToken).expect(400); // closure before arrival
      await event('arrive-at', delivery.id, driverToken).expect(409); // pas encore « en cours »
      // Livraison « en cours » : posée au départ de la mission (startNextDelivery), simulée ici
      await db.getRepository(Delivery).update(delivery.id, { status: ref(REFERENTIAL.DELIVERY_STATUS, 'IN_PROGRESS') });
      await event('arrive-at', delivery.id, driverToken).expect(201);
      await event('arrive-at', delivery.id, driverToken).expect(409);
      await event('close', delivery.id, driverToken).expect(422); // signature required before closure
      // Signature du destinataire : simulée en base (l'envoi du PNG écrirait un fichier dans uploads/)
      await db.getRepository(Delivery).update(delivery.id, { signature: 1 });
      await event('close', delivery.id, driverToken).expect(201);

      await expect(db.getRepository(Delivery).findOneBy({ id: delivery.id })).resolves.toMatchObject({ isClosed: true, status: ref(REFERENTIAL.DELIVERY_STATUS, 'SUCCEEDED') });
      await expect(db.getRepository(DeliveryNote).findOneBy({ id: note.id })).resolves.toMatchObject({ status: ref(REFERENTIAL.DELIVERY_NOTE_STATUS, 'DELIVERED') });
    });
  });

  describe('mission departure and return', () => {
    const event = (path: string, id: number, token: string, body: Record<string, unknown> = {}) =>
      http().post(`/mission/${path}/${id}`).set(as(token))
        .send({ occurredAt: new Date().toISOString(), latitude: -18.9, longitude: 47.5, ...body });

    it('should put the mission on route at departure, then delivered at return, for the driver only', async () => {
      // Points de départ et de retour : zone contrôlée au départ et au retour (événements envoyés en -18.9, 47.5)
      const mission = (await createMission({ departureLatitude: -18.9, departureLongitude: 47.5, returnLatitude: -18.9, returnLongitude: 47.5 }).expect(201)).body;

      await event('departure', mission.id, plannerToken).expect(403);
      await event('return', mission.id, driverToken).expect(400); // return before departure
      await event('departure', mission.id, driverToken, { occurredAt: new Date(Date.now() + 3600_000).toISOString() }).expect(400);

      // Départ seulement après la validation du planning
      await http().patch(`/mission/${mission.id}/validate/planing`).set(as(await tokenWithRole('RESPONSABLE'))).expect(200);
      const departure = await event('departure', mission.id, driverToken).expect(201);
      expect(departure.body).toMatchObject({ statusId: ref(REFERENTIAL.MISSION_STATUS, 'ON_ROUTE'), status: { code: 'ON_ROUTE' }, departureLatitude: -18.9 });
      await event('departure', mission.id, driverToken).expect(409);

      // Missions en cours : filtre existant par statut
      const onRoute = await http().get('/mission/all').set(as(plannerToken))
        .query({ statusId: ref(REFERENTIAL.MISSION_STATUS, 'ON_ROUTE'), driverId: driver.id, limit: 10, offset: 0 }).expect(200);
      expect(onRoute.body.data.map((m: Mission) => m.id)).toEqual([mission.id]);

      const back = await event('return', mission.id, driverToken).expect(201);
      expect(back.body).toMatchObject({ status: { code: 'DELIVERED' }, isClosed: false });
      await event('return', mission.id, driverToken).expect(409);
    });

    it('should fail with 400 when the position is missing and 404 when the mission does not exist', async () => {
      const mission = (await createMission().expect(201)).body;
      await event('departure', mission.id, driverToken, { latitude: undefined }).expect(400);
      await event('departure', 2147483000, driverToken).expect(404);
    });
  });

  describe('GET /delivery/all', () => {
    it('should filter on the driver of the mission and search in the note number', async () => {
      const mission = (await createMission().expect(201)).body;
      const note = await insertNote(1, 0);
      await http().post(`/mission/${mission.id}/delivery-notes`).set(as(plannerToken)).send({ deliveryNoteIds: [note.id] }).expect(201);

      const res = await http().get('/delivery/all').set(as(plannerToken))
        .query({ driverId: driver.id, searchTerm: note.documentNumber, limit: 10, offset: 0 }).expect(200);

      expect(res.body.total).toBe(1);
      expect(res.body.data[0]).toMatchObject({ deliveryNoteId: note.id, mission: { id: mission.id } });
    });
  });
});
