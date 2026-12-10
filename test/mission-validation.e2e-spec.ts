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
import { MissionValidation } from '../src/mission/entities/mission-validation.entity';
import { MissionValidationRow } from '../src/mission-validation/mission-validation.service';
import { REFERENTIAL } from '../src/referentials/referential-codes.const';
import { Role } from '../src/role/entities/role.entity';
import { User } from '../src/user/entities/user.entity';
import { Vehicle } from '../src/vehicle/entities/vehicule.entity';
import { createApp, loadRefs } from './e2e-app';

// Validations des missions du responsable : attendues (calculées) et faites (mission_validation)
describe('Mission validations list (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let ref: Awaited<ReturnType<typeof loadRefs>>;
  const tag = randomUUID().replace(/-/g, '').slice(0, 10);
  const users: number[] = [];
  let driver: Driver;
  let vehicle: Vehicle;
  let otherVehicle: Vehicle;
  let customer: Customer;
  let responsableToken: string;
  let plannerToken: string;
  let responsable: User;
  const missions: Record<string, Mission> = {};

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const list = (token: string, query: Record<string, unknown>) =>
    http()
      .get('/mission-validation/all')
      .set(as(token))
      .query({ limit: 20, offset: 0, driverId: driver.id, ...query });
  // Corps de la réponse (200), typé
  const fetchList = async (query: Record<string, unknown>) =>
    (await list(responsableToken, query).expect(200)).body as {
      data: MissionValidationRow[];
      total: number;
    };
  const fetchCount = async () =>
    (
      (
        await http()
          .get('/mission-validation/pending/count')
          .set(as(responsableToken))
          .expect(200)
      ).body as { count: number }
    ).count;
  const summary = (rows: MissionValidationRow[]) =>
    rows.map(
      (row) =>
        `${row.mission.reference}:${row.type}:${row.id === null ? 'pending' : 'done'}`,
    );

  const userWithRole = async (name: string) => {
    const role =
      (await db.getRepository(Role).findOne({ where: { name } })) ??
      (await db.getRepository(Role).save({ name, permissions: [] }));
    const user = await db.getRepository(User).save({
      first_name: name,
      last_name: 'Test',
      email: `${name.toLowerCase()}.${tag}@example.test`,
      phone: `${name}-${tag}`,
      password: 'x',
      is_active: true,
      role,
    });
    users.push(user.id);
    return user;
  };

  const insertMission = async (
    key: string,
    date: string,
    overrides: Partial<Mission> = {},
    withDelivery = true,
  ) => {
    const mission = await db.getRepository(Mission).save({
      reference: `MV-${tag}-${key}`,
      driverId: driver.id,
      vehicleId: vehicle.id,
      date: date as unknown as Date,
      ...overrides,
    });
    if (withDelivery) {
      await db.getRepository(Delivery).save({
        reference: `LIV-${tag}-${key}`,
        customerId: customer.id,
        missionId: mission.id,
        rank: 1,
        date: new Date(),
        priority: ref(REFERENTIAL.DELIVERY_PRIORITY, 'NORMAL'),
        status: ref(REFERENTIAL.DELIVERY_STATUS, 'PLANNED'),
        recipientName: 'Rabe',
        recipientPhone: '0',
        recipientAddressLatitude: 0,
        recipientAddressLongitude: 0,
        Delivery_address: 'A',
      } as Partial<Delivery>);
    }
    missions[key] = mission;
    return mission;
  };

  const validate = (
    mission: Mission,
    type: MissionValidation['type'],
    validatedAt: string,
  ) =>
    db.getRepository(MissionValidation).save({
      missionId: mission.id,
      type,
      validatedBy: responsable.id,
      validatedAt: new Date(validatedAt),
      validationDate: validatedAt.slice(0, 10),
    });

  beforeAll(async () => {
    app = await createApp();
    db = app.get(DataSource);
    ref = await loadRefs(app);

    responsable = await userWithRole('RESPONSABLE');
    const planner = await userWithRole('PLANIFICATEUR');
    const driverUser = await userWithRole('DRIVER');
    responsableToken = await app
      .get(JwtService)
      .signAsync({ sub: responsable.id });
    plannerToken = await app.get(JwtService).signAsync({ sub: planner.id });

    driver = await db.getRepository(Driver).save({
      userId: driverUser.id,
      name: `Rivo ${tag}`,
      matricule: `MV-${tag}`,
      phone: '034',
      licenseNumber: 'B',
      licenseValidated: '2030-01-01',
      statusId: ref(REFERENTIAL.DRIVER_STATUS, 'AVAILABLE'),
    });
    vehicle = await db
      .getRepository(Vehicle)
      .save({ name: `Camion ${tag}`, plate_number: `MV-${tag}` });
    otherVehicle = await db
      .getRepository(Vehicle)
      .save({ name: `Autre ${tag}`, plate_number: `MV2-${tag}` });
    customer = await db.getRepository(Customer).save({
      name: `Client ${tag}`,
      city: 'Tana',
      country: 'MG',
      postCode: '101',
      address: 'Lot 1',
      phone: '034',
      email: `mv.${tag}@example.test`,
      latitude: -18.9,
      longitude: 47.5,
    });

    // Planning attendu
    await insertMission('open', '2026-12-01');
    // Sans livraison : pas de planning à valider
    await insertMission('empty', '2026-12-02', {}, false);
    // Clôturée par le chauffeur, planning validé : clôture attendue
    await validate(
      await insertMission('closed', '2026-12-03', { isClosed: true }),
      'delivery_plan',
      '2026-12-03T06:00:00.000Z',
    );
    // Tout validé
    const done = await insertMission('done', '2026-12-04', { isClosed: true });
    await validate(done, 'delivery_plan', '2026-12-04T06:00:00.000Z');
    await validate(done, 'closure', '2026-12-04T18:00:00.000Z');
    // Autre véhicule : planning attendu
    await insertMission('other', '2026-12-05', { vehicleId: otherVehicle.id });
  });

  afterAll(async () => {
    const ids = Object.values(missions).map((mission) => mission.id);
    if (ids.length) {
      await db.getRepository(Delivery).delete({ missionId: In(ids) });
      await db.getRepository(MissionValidation).delete({ missionId: In(ids) });
      await db.getRepository(Mission).delete({ id: In(ids) });
    }
    if (customer) await db.getRepository(Customer).delete(customer.id);
    if (vehicle)
      await db
        .getRepository(Vehicle)
        .delete({ id: In([vehicle.id, otherVehicle.id]) });
    if (driver) await db.getRepository(Driver).delete(driver.id);
    await db.getRepository(User).delete({ id: In(users) });
    await app?.close();
  });

  it('should be reserved to the responsable (and the admin)', async () => {
    await list(plannerToken, {}).expect(403);
    await http()
      .get('/mission-validation/pending/count')
      .set(as(plannerToken))
      .expect(403);
    await http().get('/mission-validation/pending/count').expect(401);
  });

  it('should list the pending validations by default, oldest mission first, without validator nor date', async () => {
    const body = await fetchList({});

    expect(summary(body.data)).toEqual([
      `MV-${tag}-open:delivery_plan:pending`,
      `MV-${tag}-closed:closure:pending`,
      `MV-${tag}-other:delivery_plan:pending`,
    ]);
    expect(body.total).toBe(3);
    expect(body.data[0]).toMatchObject({
      validatedBy: null,
      validatedAt: null,
      validatedByUser: null,
      mission: {
        driver: { id: driver.id, name: `Rivo ${tag}` },
        vehicle: { id: vehicle.id },
      },
    });
  });

  it('should filter by vehicle and by type', async () => {
    expect(
      summary((await fetchList({ vehicleId: otherVehicle.id })).data),
    ).toEqual([`MV-${tag}-other:delivery_plan:pending`]);
    expect(summary((await fetchList({ type: 'closure' })).data)).toEqual([
      `MV-${tag}-closed:closure:pending`,
    ]);
    await list(responsableToken, { status: 'done' }).expect(400);
  });

  it('should list all: pending first, then the validations done (latest first), with a continuous pagination', async () => {
    const page = (offset: number) =>
      fetchList({ status: 'all', limit: 2, offset });

    const [first, second, third] = [
      await page(0),
      await page(2),
      await page(4),
    ];

    expect(first.total).toBe(6);
    expect([
      ...summary(first.data),
      ...summary(second.data),
      ...summary(third.data),
    ]).toEqual([
      `MV-${tag}-open:delivery_plan:pending`,
      `MV-${tag}-closed:closure:pending`,
      `MV-${tag}-other:delivery_plan:pending`,
      `MV-${tag}-done:closure:done`,
      `MV-${tag}-done:delivery_plan:done`,
      `MV-${tag}-closed:delivery_plan:done`,
    ]);
    expect(third.data[0].validatedBy).toBe(responsable.id);
    expect(third.data[0].validatedByUser).toEqual({
      id: responsable.id,
      first_name: 'RESPONSABLE',
      last_name: 'Test',
    });
  });

  it('should count the pending validations', async () => {
    const before = await fetchCount();
    await insertMission('new', '2026-12-06');
    expect(await fetchCount()).toBe(before + 1);
  });
});
