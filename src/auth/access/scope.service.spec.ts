import { ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { User } from '../../user/entities/user.entity';
import { Driver } from '../../drivers/entities/driver.entity';
import { Customer } from '../../customer/entities/customer.entity';
import { Role } from '../../role/entities/role.entity';
import { ScopeService } from './scope.service';

const buildUser = (overrides: Partial<User> = {}): User =>
  Object.assign(new User(), { id: 34, is_active: true, driver: null, customer: null, ...overrides });

describe('ScopeService', () => {
  let service: ScopeService;
  let users: { findOne: jest.Mock };

  beforeEach(async () => {
    users = { findOne: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ScopeService,
        { provide: getRepositoryToken(User), useValue: users },
      ],
    }).compile();

    service = module.get(ScopeService);
  });

  it('should read the account of the token with its driver and customer records', async () => {
    users.findOne.mockResolvedValue(buildUser());

    await service.getScope(34);

    expect(users.findOne).toHaveBeenCalledWith({ where: { id: 34 }, relations: { driver: true, customer: true } });
  });

  it('should give "all" to an account with neither driver nor customer record', async () => {
    users.findOne.mockResolvedValue(buildUser());

    await expect(service.getScope(34)).resolves.toEqual({ type: 'all' });
  });

  it('should give the driver id (not the user id) to a driver account', async () => {
    users.findOne.mockResolvedValue(buildUser({ driver: Object.assign(new Driver(), { id: 12 }) }));

    await expect(service.getScope(34)).resolves.toEqual({ type: 'driver', driverId: 12 });
  });

  it('should refuse a CLIENT role account without customer record', async () => {
    users.findOne.mockResolvedValue(buildUser({ role: Object.assign(new Role(), { name: 'CLIENT' }) }));

    await expect(service.getScope(34)).rejects.toThrow(ForbiddenException);
  });

  it('should give the customer id to a customer account', async () => {
    users.findOne.mockResolvedValue(buildUser({ customer: Object.assign(new Customer(), { id: 5 }) }));

    await expect(service.getScope(34)).resolves.toEqual({ type: 'customer', customerId: 5 });
  });

  it('should refuse an account that is both driver and customer (ambiguous profile)', async () => {
    users.findOne.mockResolvedValue(buildUser({
      driver: Object.assign(new Driver(), { id: 12 }),
      customer: Object.assign(new Customer(), { id: 5 }),
    }));

    await expect(service.getScope(34)).rejects.toThrow(new ForbiddenException('Profil ambigu'));
  });

  it('should refuse an inactive account, whatever its profile', async () => {
    users.findOne.mockResolvedValue(buildUser({ is_active: false }));
    await expect(service.getScope(34)).rejects.toThrow(new ForbiddenException('Compte inactif'));

    users.findOne.mockResolvedValue(buildUser({ is_active: false, customer: Object.assign(new Customer(), { id: 5 }) }));
    await expect(service.getScope(34)).rejects.toThrow(new ForbiddenException('Compte inactif'));
  });

  it('should refuse an unknown account', async () => {
    users.findOne.mockResolvedValue(null);

    await expect(service.getScope(999)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
