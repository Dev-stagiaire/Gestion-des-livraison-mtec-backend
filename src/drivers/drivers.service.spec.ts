import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Brackets, FindOperator } from 'typeorm';
import { DriversService } from './drivers.service';
import { Driver } from './entities/driver.entity';
import { User } from '../user/entities/user.entity';
import { Generic } from '../generic/generic.service';
import { CreateDriverDto } from './dto/create-driver.dto';
import { FilterDriverDto } from './dto/filter-driver.dto';
import { ReferentialsService } from '../referentials/referentials.service';
import { REFERENTIAL } from '../referentials/referential-codes.const';
import { refId, referentialsServiceMock } from '../referentials/testing/referentials.mock';

const DRIVER_STATUS = (code: string) => refId(REFERENTIAL.DRIVER_STATUS, code);

const buildUser = (overrides: Partial<User> = {}): User =>
  Object.assign(new User(), {
    id: 34, first_name: 'Rivo', email: 'rivo@example.com', phone: '034', password: 'hash', otp_token: '123456',
    ...overrides,
  });

const buildDriver = (overrides: Partial<Driver> = {}): Driver =>
  Object.assign(new Driver(), {
    id: 12, userId: 34, name: 'Rivo Rakoto', matricule: 'DRV-0012', phone: '0341234567',
    licenseNumber: 'B-458796', licenseValidated: '2028-06-30', statusId: DRIVER_STATUS('AVAILABLE'),
    ...overrides,
  });

const createDto = (overrides: Partial<CreateDriverDto> = {}): CreateDriverDto =>
  Object.assign(new CreateDriverDto(), {
    userId: 34, name: 'Rivo Rakoto', matricule: 'DRV-0012', phone: '0341234567',
    licenseNumber: 'B-458796', licenseValidated: '2028-06-30', statusId: DRIVER_STATUS('AVAILABLE'),
    ...overrides,
  });

const buildQueryBuilder = (result: [Driver[], number] = [[], 0]) => {
  const qb: Record<string, jest.Mock> = {};
  for (const method of ['leftJoinAndSelect', 'andWhere', 'orWhere', 'orderBy', 'skip', 'take']) {
    qb[method] = jest.fn().mockReturnValue(qb);
  }
  qb.getManyAndCount = jest.fn().mockResolvedValue(result);
  return qb;
};

describe('DriversService', () => {
  let service: DriversService;
  let drivers: {
    save: jest.Mock; findOne: jest.Mock; findOneBy: jest.Mock; softDelete: jest.Mock; createQueryBuilder: jest.Mock;
  };
  let users: { findOne: jest.Mock };

  beforeEach(async () => {
    drivers = {
      save: jest.fn(async (d: Driver) => ({ ...d, id: d.id ?? 12 })),
      findOne: jest.fn().mockResolvedValue(null),
      findOneBy: jest.fn().mockResolvedValue(null),
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(),
    };
    users = { findOne: jest.fn().mockResolvedValue(buildUser()) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DriversService,
        Generic,
        { provide: getRepositoryToken(Driver), useValue: drivers },
        { provide: getRepositoryToken(User), useValue: users },
        { provide: ReferentialsService, useValue: referentialsServiceMock() },
      ],
    }).compile();

    service = module.get(DriversService);
  });

  /** findOne mock: answers the "by id with user" lookup, nothing for the uniqueness lookups. */
  const driverById = (driver: Driver | null) =>
    drivers.findOne.mockImplementation(async (options: { where: Record<string, unknown> }) =>
      options.where.id !== undefined && !(options.where.id instanceof FindOperator) && options.where.matricule === undefined
        ? driver
        : null,
    );

  describe('getStatuses', () => {
    it('should return the four driver statuses of the referential', async () => {
      const result = await service.getStatuses();
      expect(result.count).toBe(4);
      expect(result.data.map((status) => status.code)).toEqual(['AVAILABLE', 'ON_MISSION', 'ON_LEAVE', 'UNAVAILABLE']);
    });
  });

  describe('create', () => {
    it('should save the driver and return it with its user, without password or OTP', async () => {
      driverById(buildDriver({ user: buildUser() }));

      const result = await service.create(createDto());

      expect(drivers.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 34, matricule: 'DRV-0012' }));
      expect(result).toMatchObject({ id: 12, name: 'Rivo Rakoto', user: { id: 34, email: 'rivo@example.com' } });
      expect(result.user).not.toHaveProperty('password');
      expect(result.user).not.toHaveProperty('otp_token');
    });

    it('should throw NotFoundException and save nothing when the user does not exist', async () => {
      users.findOne.mockResolvedValue(null);

      await expect(service.create(createDto({ userId: 99 }))).rejects.toThrow(new NotFoundException('User 99 not found'));
      expect(drivers.save).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when the user is already linked to a driver, even a deleted one', async () => {
      drivers.findOne.mockImplementation(async (options: { where: { userId?: number }; withDeleted?: boolean }) =>
        options.where.userId === 34 && options.withDeleted ? buildDriver({ id: 5 }) : null,
      );

      await expect(service.create(createDto())).rejects.toThrow(
        new ConflictException('User 34 is already linked to a driver'),
      );
      expect(drivers.save).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when the matricule is already used', async () => {
      drivers.findOne.mockImplementation(async (options: { where: { matricule?: string } }) =>
        options.where.matricule === 'DRV-0012' ? buildDriver({ id: 5 }) : null,
      );

      await expect(service.create(createDto())).rejects.toThrow(
        new ConflictException('A driver with matricule DRV-0012 already exists'),
      );
      expect(drivers.save).not.toHaveBeenCalled();
    });
  });

  describe('filterDrivers', () => {
    const filter = (overrides: Partial<FilterDriverDto> = {}): FilterDriverDto =>
      Object.assign(new FilterDriverDto(), { limit: 10, offset: 0, ...overrides });

    it('should paginate in a stable order and return data, total, limit and offset', async () => {
      const qb = buildQueryBuilder([[buildDriver()], 25]);
      drivers.createQueryBuilder.mockReturnValue(qb);

      const result = await service.filterDrivers(filter({ limit: 10, offset: 20 }));

      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('d.user', 'u');
      expect(qb.orderBy).toHaveBeenCalledWith('d.id', 'ASC');
      expect(qb.skip).toHaveBeenCalledWith(20);
      expect(qb.take).toHaveBeenCalledWith(10);
      expect(result).toMatchObject({ total: 25, limit: 10, offset: 20 });
      expect(result.data).toHaveLength(1);
    });

    it('should not filter when neither searchTerm nor status is given', async () => {
      const qb = buildQueryBuilder();
      drivers.createQueryBuilder.mockReturnValue(qb);

      await service.filterDrivers(filter({ searchTerm: '   ' }));

      expect(qb.andWhere).not.toHaveBeenCalled();
    });

    it('should search in name, matricule and phone with ILIKE wildcards escaped', async () => {
      const qb = buildQueryBuilder();
      drivers.createQueryBuilder.mockReturnValue(qb);

      await service.filterDrivers(filter({ searchTerm: ' 100%_ ' }));

      const [brackets, params] = qb.andWhere.mock.calls[0];
      expect(brackets).toBeInstanceOf(Brackets);
      expect(params).toEqual({ searchTerm: '%100\\%\\_%' });
      const inner = buildQueryBuilder();
      (brackets as Brackets).whereFactory(inner as any);
      expect(inner.orWhere.mock.calls.map((c) => c[0])).toEqual([
        'd.name ILIKE :searchTerm',
        'd.matricule ILIKE :searchTerm',
        'd.phone ILIKE :searchTerm',
      ]);
    });

    it('should filter on the statusId column', async () => {
      const qb = buildQueryBuilder();
      drivers.createQueryBuilder.mockReturnValue(qb);

      await service.filterDrivers(filter({ status: 2 }));

      expect(qb.andWhere).toHaveBeenCalledWith('d.statusId = :status', { status: 2 });
    });

    it('should never return the password or OTP of the drivers accounts', async () => {
      drivers.createQueryBuilder.mockReturnValue(buildQueryBuilder([[buildDriver({ user: buildUser() })], 1]));

      const { data } = await service.filterDrivers(filter());

      expect(data[0].user).toMatchObject({ id: 34 });
      expect(data[0].user).not.toHaveProperty('password');
      expect(data[0].user).not.toHaveProperty('otp_token');
    });
  });

  describe('findOne', () => {
    it('should return the driver with its user', async () => {
      drivers.findOne.mockResolvedValue(buildDriver({ user: buildUser() }));

      await expect(service.findOne(12)).resolves.toMatchObject({ id: 12, user: { id: 34 } });
      expect(drivers.findOne).toHaveBeenCalledWith({ where: { id: 12 }, relations: { user: true } });
    });

    it('should throw NotFoundException when the driver does not exist', async () => {
      await expect(service.findOne(99)).rejects.toThrow(new NotFoundException('Driver 99 not found'));
    });
  });

  describe('update', () => {
    it('should apply the dto and return the updated driver', async () => {
      drivers.findOneBy.mockResolvedValue(buildDriver());
      driverById(buildDriver({ phone: '0330000000' }));

      const result = await service.update(12, { phone: '0330000000', statusId: DRIVER_STATUS('ON_LEAVE') });

      expect(drivers.save).toHaveBeenCalledWith(expect.objectContaining({ id: 12, phone: '0330000000', statusId: DRIVER_STATUS('ON_LEAVE') }));
      expect(result).toMatchObject({ id: 12, phone: '0330000000' });
    });

    it('should throw NotFoundException and save nothing when the driver does not exist', async () => {
      await expect(service.update(99, { phone: '0330000000' })).rejects.toThrow(NotFoundException);
      expect(drivers.save).not.toHaveBeenCalled();
    });

    it('should not check uniqueness when userId and matricule are unchanged', async () => {
      drivers.findOneBy.mockResolvedValue(buildDriver());
      driverById(buildDriver());

      await service.update(12, { userId: 34, matricule: 'DRV-0012' });

      expect(users.findOne).not.toHaveBeenCalled();
      expect(drivers.save).toHaveBeenCalled();
    });

    it('should throw ConflictException when the new matricule belongs to another driver', async () => {
      drivers.findOneBy.mockResolvedValue(buildDriver());
      drivers.findOne.mockImplementation(async (options: { where: { matricule?: string } }) =>
        options.where.matricule === 'DRV-0099' ? buildDriver({ id: 99 }) : null,
      );

      await expect(service.update(12, { matricule: 'DRV-0099' })).rejects.toThrow(ConflictException);
      expect(drivers.save).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when the new user is already a driver', async () => {
      drivers.findOneBy.mockResolvedValue(buildDriver());
      drivers.findOne.mockImplementation(async (options: { where: { userId?: number } }) =>
        options.where.userId === 40 ? buildDriver({ id: 13, userId: 40 }) : null,
      );

      await expect(service.update(12, { userId: 40 })).rejects.toThrow(
        new ConflictException('User 40 is already linked to a driver'),
      );
    });
  });

  describe('remove', () => {
    it('should soft delete the driver', async () => {
      drivers.findOne.mockResolvedValue(buildDriver());

      await expect(service.remove(12)).resolves.toBeUndefined();
      expect(drivers.softDelete).toHaveBeenCalledWith(12);
    });

    it('should throw NotFoundException and delete nothing when the driver does not exist', async () => {
      await expect(service.remove(99)).rejects.toThrow(NotFoundException);
      expect(drivers.softDelete).not.toHaveBeenCalled();
    });
  });

  describe('importFromCsv', () => {
    const csvRow = (overrides: Record<string, unknown> = {}) => ({
      email: 'rivo@example.com', name: 'Rivo Rakoto', matricule: 'DRV-0012', phone: '0341234567',
      licenseNumber: 'B-458796', licenseValidated: '2028-06-30', statusId: String(DRIVER_STATUS('AVAILABLE')), unknownColumn: 'x',
      ...overrides,
    });

    it('should create a driver linked to the account of the email and convert statusId to a number', async () => {
      drivers.findOne.mockImplementation(async (options: { where: { id?: number } }) =>
        options.where.id === 12 ? buildDriver() : null,
      );

      await expect(service.importFromCsv([csvRow()])).resolves.toEqual({ added: 1, updated: 0, errors: [] });

      const saved = drivers.save.mock.calls[0][0];
      expect(saved).toMatchObject({ userId: 34, matricule: 'DRV-0012', statusId: DRIVER_STATUS('AVAILABLE') });
      expect(saved).not.toHaveProperty('email');
      expect(saved).not.toHaveProperty('unknownColumn');
    });

    it('should report a row whose email has no user account', async () => {
      users.findOne.mockResolvedValue(null);

      await expect(service.importFromCsv([csvRow({ email: 'nobody@example.com' })])).resolves.toEqual({
        added: 0,
        updated: 0,
        errors: [{ line: 2, messages: ['No user account with email nobody@example.com'] }],
      });
    });

    it('should report invalid rows with their CSV line', async () => {
      const result = await service.importFromCsv([csvRow({ statusId: '9', licenseValidated: '30/06/2028', email: '' })]);

      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].line).toBe(2);
      expect(result.errors[0].messages).toEqual(
        expect.arrayContaining(['email must be an email', 'licenseValidated must be a valid ISO 8601 date string']),
      );
      expect(drivers.save).not.toHaveBeenCalled();
    });

    it('should report a status that is not a value of DRIVER_STATUS', async () => {
      const result = await service.importFromCsv([csvRow({ statusId: '9' })]);
      expect(result).toEqual({ added: 0, updated: 0, errors: [{ line: 2, messages: [expect.stringContaining('statusId')] }] });
      expect(drivers.save).not.toHaveBeenCalled();
    });

    it('should update the driver of the id column', async () => {
      drivers.findOneBy.mockResolvedValue(buildDriver());
      driverById(buildDriver());

      await expect(service.importFromCsv([csvRow({ id: '12', phone: '0330000000' })])).resolves.toEqual({
        added: 0,
        updated: 1,
        errors: [],
      });
      expect(drivers.save).toHaveBeenCalledWith(expect.objectContaining({ id: 12, phone: '0330000000' }));
    });

    it('should report a conflict without stopping the next rows', async () => {
      drivers.findOne.mockImplementation(async (options: { where: { matricule?: string; id?: number } }) =>
        options.where.matricule === 'DRV-TAKEN' ? buildDriver({ id: 5 }) : options.where.id === 12 ? buildDriver() : null,
      );

      const result = await service.importFromCsv([csvRow({ matricule: 'DRV-TAKEN' }), csvRow()]);

      expect(result).toEqual({
        added: 1,
        updated: 0,
        errors: [{ line: 2, messages: ['A driver with matricule DRV-TAKEN already exists'] }],
      });
    });
  });
});
