import { ForbiddenException, INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { App } from 'supertest/types';
import { DataSource, In } from 'typeorm';
import { ScopeService } from '../src/auth/access/scope.service';
import { Customer } from '../src/customer/entities/customer.entity';
import { Driver } from '../src/drivers/entities/driver.entity';
import { REFERENTIAL } from '../src/referentials/referential-codes.const';
import { User } from '../src/user/entities/user.entity';
import { createApp, loadRefs } from './e2e-app';

// ScopeService sur la base de test : relations user.driver / user.customer réellement chargées par TypeORM
describe('ScopeService (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let scope: ScopeService;
  let ref: Awaited<ReturnType<typeof loadRefs>>;
  let tag: string;
  let userIds: number[];
  let driverIds: number[];
  let customerIds: number[];

  const insertUser = async (label: string, is_active = true) => {
    const user = await db.getRepository(User).save({
      first_name: label, email: `${label}.${tag}@example.test`, phone: `${label}-${tag}`, password: 'x', is_active,
    });
    userIds.push(user.id);
    return user;
  };

  const insertDriver = async (userId: number) => {
    const driver = await db.getRepository(Driver).save({
      userId, name: `Rivo ${tag}`, matricule: `M-${tag}-${userId}`, phone: '034', licenseNumber: 'B', licenseValidated: '2030-01-01',
      statusId: ref(REFERENTIAL.DRIVER_STATUS, 'AVAILABLE'),
    });
    driverIds.push(driver.id);
    return driver;
  };

  const insertCustomer = async (userId: number) => {
    const customer = await db.getRepository(Customer).save({
      userId, name: `Client ${tag}`, city: 'Tana', country: 'MG', postCode: '101', address: 'Lot 1', phone: '034',
      email: `c.${tag}.${userId}@example.test`, latitude: -18.9, longitude: 47.5,
    });
    customerIds.push(customer.id);
    return customer;
  };

  beforeAll(async () => {
    app = await createApp();
    db = app.get(DataSource);
    scope = app.get(ScopeService);
    ref = await loadRefs(app);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    tag = randomUUID().replace(/-/g, '').slice(0, 10);
    userIds = [];
    driverIds = [];
    customerIds = [];
  });

  afterEach(async () => {
    if (customerIds.length) await db.getRepository(Customer).delete({ id: In(customerIds) });
    if (driverIds.length) await db.getRepository(Driver).delete({ id: In(driverIds) });
    if (userIds.length) await db.getRepository(User).delete({ id: In(userIds) });
  });

  it('should give "all" to an account with neither driver nor customer record', async () => {
    const admin = await insertUser('admin');

    await expect(scope.getScope(admin.id)).resolves.toEqual({ type: 'all' });
  });

  it('should give its driver id to a driver account', async () => {
    const user = await insertUser('driver');
    const driver = await insertDriver(user.id);

    await expect(scope.getScope(user.id)).resolves.toEqual({ type: 'driver', driverId: driver.id });
  });

  it('should give its customer id to a customer account', async () => {
    const user = await insertUser('customer');
    const customer = await insertCustomer(user.id);

    await expect(scope.getScope(user.id)).resolves.toEqual({ type: 'customer', customerId: customer.id });
  });

  it('should refuse an account that is both driver and customer', async () => {
    const user = await insertUser('both');
    await insertDriver(user.id);
    await insertCustomer(user.id);

    await expect(scope.getScope(user.id)).rejects.toThrow(new ForbiddenException('Profil ambigu'));
  });

  it('should refuse an inactive account (customer or not)', async () => {
    const inactiveCustomer = await insertUser('inactive', false);
    await insertCustomer(inactiveCustomer.id);
    const inactiveAdmin = await insertUser('inactiveadmin', false);

    await expect(scope.getScope(inactiveCustomer.id)).rejects.toThrow(new ForbiddenException('Compte inactif'));
    await expect(scope.getScope(inactiveAdmin.id)).rejects.toThrow(new ForbiddenException('Compte inactif'));
  });

  it('should refuse an unknown account', async () => {
    await expect(scope.getScope(2147483000)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
