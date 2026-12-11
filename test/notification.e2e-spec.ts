import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In } from 'typeorm';
import { Notification } from '../src/common/entities/notification';
import { Customer } from '../src/customer/entities/customer.entity';
import { Delivery } from '../src/delivery/entities/delivery.entity';
import { Driver } from '../src/drivers/entities/driver.entity';
import { Vehicle } from '../src/vehicle/entities/vehicule.entity';
import { Incident } from '../src/incident/entities/incident.entity';
import { Mission } from '../src/mission/entities/mission.entity';
import { NotificationRow } from '../src/notification/notification.service';
import { REFERENTIAL } from '../src/referentials/referential-codes.const';
import { Role } from '../src/role/entities/role.entity';
import { User } from '../src/user/entities/user.entity';
import { createApp, loadRefs } from './e2e-app';

// Liste des notifications : ADMIN toutes, planificateur / responsable les leurs, référence et page cible par type d'entité
describe('Notifications (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  const tag = randomUUID().replace(/-/g, '').slice(0, 10);
  const users: Record<string, User> = {};
  const tokens: Record<string, string> = {};
  let customer: Customer;
  let otherCustomer: Customer;
  let driver: Driver;
  let vehicle: Vehicle;
  let mission: Mission;
  let delivery: Delivery;
  let incident: Incident;
  const notificationIds: number[] = [];

  const http = () => request(app.getHttpServer());
  const list = (role: string, query: Record<string, unknown> = {}) =>
    http()
      .get('/notification/all')
      .set({ Authorization: `Bearer ${tokens[role]}` })
      .query({ limit: 100, offset: 0, ...query });
  const body = async (role: string) =>
    (await list(role).expect(200)).body as {
      data: NotificationRow[];
      total: number;
    };
  const ours = (rows: NotificationRow[]) =>
    rows.filter((row) => notificationIds.includes(row.id));

  const notify = async (
    entity: string,
    entityId: number,
    sentTo: string,
    extra: Partial<Notification> = {},
  ) => {
    const saved = await db.getRepository(Notification).save({
      type: 'email',
      entity,
      entityId,
      message: `Objet ${entity}`,
      sentTo,
      status: 'sent',
      sentAt: new Date(),
      ...extra,
    } as Partial<Notification>);
    notificationIds.push(saved.id);
    return saved;
  };

  beforeAll(async () => {
    app = await createApp();
    db = app.get(DataSource);
    const ref = await loadRefs(app);

    // OTHER_CLIENT : compte client d'un autre client (rôle CLIENT)
    for (const key of [
      'ADMIN',
      'RESPONSABLE',
      'PLANIFICATEUR',
      'DRIVER',
      'CLIENT',
      'OTHER_CLIENT',
    ]) {
      const name = key === 'OTHER_CLIENT' ? 'CLIENT' : key;
      const role =
        (await db.getRepository(Role).findOne({ where: { name } })) ??
        (await db.getRepository(Role).save({ name, permissions: [] }));
      users[key] = await db.getRepository(User).save({
        first_name: key,
        last_name: 'Test',
        email: `${key.toLowerCase()}.${tag}@example.test`,
        phone: `${key}-${tag}`,
        password: 'x',
        is_active: true,
        role,
      });
      tokens[key] = await app.get(JwtService).signAsync({ sub: users[key].id });
    }

    customer = await db.getRepository(Customer).save({
      name: `Client ${tag}`,
      city: 'Tana',
      country: 'MG',
      postCode: '101',
      address: 'Lot 1',
      phone: '034',
      email: `n.${tag}@example.test`,
      latitude: -18.9,
      longitude: 47.5,
      userId: users.CLIENT.id,
    });
    otherCustomer = await db.getRepository(Customer).save({
      name: `Autre ${tag}`,
      city: 'Tana',
      country: 'MG',
      postCode: '101',
      address: 'Lot 2',
      phone: '034',
      email: `o.${tag}@example.test`,
      latitude: -18.9,
      longitude: 47.5,
      userId: users.OTHER_CLIENT.id,
    });
    driver = await db.getRepository(Driver).save({
      userId: users.DRIVER.id,
      name: `Rivo ${tag}`,
      matricule: `N-${tag}`,
      phone: '034',
      licenseNumber: 'B',
      licenseValidated: '2030-01-01',
      statusId: ref(REFERENTIAL.DRIVER_STATUS, 'AVAILABLE'),
    });
    vehicle = await db
      .getRepository(Vehicle)
      .save({ name: `Camion ${tag}`, plate_number: `N-${tag}` });
    mission = await db.getRepository(Mission).save({
      reference: `MIS-N-${tag}`,
      driverId: driver.id,
      vehicleId: vehicle.id,
      date: '2026-12-10' as unknown as Date,
    });
    delivery = await db.getRepository(Delivery).save({
      reference: `LIV-N-${tag}`,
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
    incident = await db.getRepository(Incident).save({
      checkLocalId: randomUUID(),
      deliveryId: delivery.id,
      date: new Date(),
      cause: 'Panne',
      description: 'Test',
      latitude: 0,
      longitude: 0,
    });

    // Dates dans le futur : en tête de la liste de l'ADMIN, même si la base de test garde d'autres notifications
    const responsable = users.RESPONSABLE.email;
    await notify('mission', mission.id, responsable, {
      created_at: new Date('2099-01-01T08:00:00Z'),
    });
    await notify('delivery', delivery.id, responsable.toUpperCase(), {
      created_at: new Date('2099-01-01T09:00:00Z'),
    });
    await notify('incident', incident.id, responsable, {
      created_at: new Date('2099-01-01T10:00:00Z'),
      status: 'failed',
      sentAt: null,
      error: 'SMTP down',
    });
    await notify('mission', 2147483000, responsable, {
      created_at: new Date('2099-01-01T07:00:00Z'),
    }); // mission supprimée
    await notify('mission', mission.id, users.PLANIFICATEUR.email);
  });

  // Nettoyage même si la préparation a échoué (sinon l'application reste ouverte et Jest ne se termine pas)
  afterAll(async () => {
    if (notificationIds.length)
      await db.getRepository(Notification).delete({ id: In(notificationIds) });
    if (incident) await db.getRepository(Incident).delete({ id: incident.id });
    if (delivery) await db.getRepository(Delivery).delete({ id: delivery.id });
    if (mission) await db.getRepository(Mission).delete({ id: mission.id });
    if (vehicle) await db.getRepository(Vehicle).delete({ id: vehicle.id });
    if (driver) await db.getRepository(Driver).delete({ id: driver.id });
    if (customer) await db.getRepository(Customer).delete({ id: customer.id });
    if (otherCustomer)
      await db.getRepository(Customer).delete({ id: otherCustomer.id });
    const userIds = Object.values(users).map((user) => user.id);
    if (userIds.length)
      await db.getRepository(User).delete({ id: In(userIds) });
    await app?.close();
  });

  it('should be reserved to the admin, the planner and the responsable', async () => {
    await list('DRIVER').expect(403);
    await http()
      .get('/notification/all')
      .query({ limit: 10, offset: 0 })
      .expect(401);
    await list('RESPONSABLE', { limit: 101 }).expect(400);
  });

  it('should list the notifications sent to the responsable, latest first, with the reference and the page to open', async () => {
    const { data, total } = await body('RESPONSABLE');

    expect(total).toBe(4);
    expect(data.map((row) => [row.entity, row.reference, row.target])).toEqual([
      ['incident', `LIV-N-${tag}`, { type: 'delivery', id: delivery.id }],
      ['delivery', `LIV-N-${tag}`, { type: 'delivery', id: delivery.id }],
      ['mission', `MIS-N-${tag}`, { type: 'mission', id: mission.id }],
      ['mission', null, null],
    ]);
    expect(data[0]).toMatchObject({
      status: 'failed',
      error: 'SMTP down',
      sentAt: null,
      message: 'Objet incident',
    });
  });

  it('should show the planner only his notifications, and the admin all of them', async () => {
    expect((await body('PLANIFICATEUR')).data.map((row) => row.sentTo)).toEqual(
      [users.PLANIFICATEUR.email],
    );
    expect(ours((await body('ADMIN')).data)).toHaveLength(5);
  });

  it('should paginate', async () => {
    const page = (
      await list('RESPONSABLE', { limit: 2, offset: 2 }).expect(200)
    ).body as { data: NotificationRow[]; total: number };
    expect(page.total).toBe(4);
    expect(page.data.map((row) => row.entity)).toEqual(['mission', 'mission']);
  });

  describe('GET /notification/delivery/:deliveryId', () => {
    const clientMail = (role: string, id = delivery.id) =>
      http()
        .get(`/notification/delivery/${id}`)
        .set({ Authorization: `Bearer ${tokens[role]}` });

    it('should show the customer and the staff the last mail sent to the customer of the delivery', async () => {
      // Seulement des mails au responsable : rien pour le client
      expect((await clientMail('CLIENT').expect(200)).text).toBe('');

      await notify('delivery', delivery.id, customer.email.toUpperCase(), {
        created_at: new Date('2099-01-01T11:00:00Z'),
        status: 'failed',
        sentAt: null,
        error: 'SMTP down',
      });
      const sent = await notify('delivery', delivery.id, customer.email, {
        created_at: new Date('2099-01-01T12:00:00Z'),
      });

      for (const role of ['CLIENT', 'PLANIFICATEUR', 'RESPONSABLE', 'ADMIN']) {
        expect((await clientMail(role).expect(200)).body).toEqual({
          sentTo: customer.email,
          status: 'sent',
          sentAt: sent.sentAt?.toISOString(),
          error: null,
        });
      }
    });

    it('should hide the delivery from another customer (404) and refuse the driver role (403)', async () => {
      await clientMail('OTHER_CLIENT').expect(404);
      await clientMail('DRIVER').expect(403);
      await clientMail('ADMIN', 2147483000).expect(404);
    });
  });
});
