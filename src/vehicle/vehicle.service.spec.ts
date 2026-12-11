import { BadRequestException, ConflictException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { of } from 'rxjs';
import { Brackets } from 'typeorm';
import { VehicleService } from './vehicle.service';
import { Vehicle } from './entities/vehicule.entity';
import { Generic } from '../generic/generic.service';
import { CommonService } from '../common/common.service';
import { ReferentialsService } from '../referentials/referentials.service';
import { REFERENTIAL } from '../referentials/referential-codes.const';
import { refId, referentialsServiceMock } from '../referentials/testing/referentials.mock';

const VEHICLE_STATUS = (code: string) => refId(REFERENTIAL.VEHICLE_STATUS, code);
import { FilterVehicleDto } from './dto/filter-vehicle.dto';

const buildVehicle = (overrides: Partial<Vehicle> = {}): Vehicle =>
  Object.assign(new Vehicle(), {
    id: 7, name: 'Isuzu NPR', plate_number: '1234 TBA', immatriculation: '1234 TBA', marque: 'Isuzu',
    payload_capacity: 3500, cargo_volume: 18, statusId: VEHICLE_STATUS('AVAILABLE'),
    ...overrides,
  });

const buildQueryBuilder = (result: [Vehicle[], number] = [[], 0]) => {
  const qb: Record<string, jest.Mock> = {};
  for (const method of ['andWhere', 'orderBy', 'take', 'skip']) qb[method] = jest.fn().mockReturnValue(qb);
  qb.getManyAndCount = jest.fn().mockResolvedValue(result);
  return qb;
};

const filter = (overrides: Partial<FilterVehicleDto> = {}): FilterVehicleDto =>
  Object.assign(new FilterVehicleDto(), { limit: 10, offset: 0, ...overrides });

describe('VehicleService', () => {
  let service: VehicleService;
  let vehicles: {
    create: jest.Mock; save: jest.Mock; findOne: jest.Mock; softDelete: jest.Mock; createQueryBuilder: jest.Mock;
  };
  let http: { get: jest.Mock };
  let common: { findExternalServiceConfigsById: jest.Mock };

  beforeEach(async () => {
    vehicles = {
      create: jest.fn((data: Partial<Vehicle>) => Object.assign(new Vehicle(), data)),
      save: jest.fn(async (v: Vehicle | Vehicle[]) => (Array.isArray(v) ? v : { ...v, id: v.id ?? 7 })),
      findOne: jest.fn().mockResolvedValue(null),
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(),
    };
    http = { get: jest.fn() };
    common = { findExternalServiceConfigsById: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VehicleService,
        Generic,
        { provide: HttpService, useValue: http },
        { provide: CommonService, useValue: common },
        { provide: getRepositoryToken(Vehicle), useValue: vehicles },
        { provide: ReferentialsService, useValue: referentialsServiceMock() },
      ],
    }).compile();

    service = module.get(VehicleService);
  });

  /** findOne : véhicule par id ; rien pour la recherche de plaque (sauf si plateOwner est donné). */
  const vehicleById = (vehicle: Vehicle | null, plateOwner: Vehicle | null = null) =>
    vehicles.findOne.mockImplementation(async (options: { where: Record<string, unknown> }) =>
      options.where.plate_number !== undefined ? plateOwner : vehicle,
    );

  describe('getStatuses', () => {
    it('should return the four vehicle statuses of the referential', async () => {
      const result = await service.getStatuses();
      expect(result.count).toBe(4);
      expect(result.data.map((s) => s.code)).toEqual(['AVAILABLE', 'ON_MISSION', 'MAINTENANCE', 'IMMOBILIZED']);
    });

    it('getTypes should return the vehicle types of the referential', async () => {
      expect((await service.getTypes()).data.map((t) => t.code)).toEqual(['VAN', 'TRUCK', 'MOTORBIKE']);
    });
  });

  describe('create', () => {
    it('should save the vehicle with its capacity and return it', async () => {
      vehicleById(buildVehicle());
      const result = await service.create({ name: 'Isuzu NPR', plate_number: '1234 TBA', payload_capacity: 3500, cargo_volume: 18 });
      expect(vehicles.save).toHaveBeenCalledWith(expect.objectContaining({ payload_capacity: 3500, cargo_volume: 18 }));
      expect(result.id).toBe(7);
    });

    it('should throw ConflictException when the plate number exists, deleted vehicles included', async () => {
      vehicleById(null, buildVehicle());
      await expect(service.create({ name: 'Autre', plate_number: '1234 TBA' })).rejects.toBeInstanceOf(ConflictException);
      expect(vehicles.findOne).toHaveBeenCalledWith({ where: { plate_number: '1234 TBA' }, withDeleted: true });
      expect(vehicles.save).not.toHaveBeenCalled();
    });

    it('should refuse a status or a type that is not a value of its referential', async () => {
      await expect(service.create({ name: 'X', statusId: refId(REFERENTIAL.DRIVER_STATUS, 'AVAILABLE') })).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.create({ name: 'X', typeId: VEHICLE_STATUS('AVAILABLE') })).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.update(7, { statusId: 9999 })).rejects.toBeInstanceOf(BadRequestException);
      expect(vehicles.save).not.toHaveBeenCalled();
    });

    it('should not check uniqueness when no plate number is given', async () => {
      vehicleById(buildVehicle({ plate_number: null as unknown as string }));
      await service.create({ name: 'Sans plaque' });
      expect(vehicles.findOne).not.toHaveBeenCalledWith(expect.objectContaining({ withDeleted: true }));
    });
  });

  describe('filterVehicles', () => {
    it('should page and sort by id', async () => {
      const qb = buildQueryBuilder([[buildVehicle()], 1]);
      vehicles.createQueryBuilder.mockReturnValue(qb);
      const result = await service.filterVehicles(filter({ limit: 5, offset: 10 }));
      expect(qb.orderBy).toHaveBeenCalledWith('v.id', 'ASC');
      expect(qb.take).toHaveBeenCalledWith(5);
      expect(qb.skip).toHaveBeenCalledWith(10);
      expect(result).toEqual({ data: [expect.objectContaining({ id: 7 })], total: 1, limit: 5, offset: 10 });
    });

    it('should search with OR between the fields and escape % and _', async () => {
      const qb = buildQueryBuilder();
      vehicles.createQueryBuilder.mockReturnValue(qb);
      await service.filterVehicles(filter({ searchTerm: ' 50%_a ' }));
      expect(qb.andWhere).toHaveBeenCalledWith(expect.any(Brackets), { searchTerm: '%50\\%\\_a%' });
    });

    it('should filter by status', async () => {
      const qb = buildQueryBuilder();
      vehicles.createQueryBuilder.mockReturnValue(qb);
      await service.filterVehicles(filter({ statusId: 3 }));
      expect(qb.andWhere).toHaveBeenCalledWith('v.statusId = :statusId', { statusId: 3 });
    });
  });

  describe('findOne', () => {
    it('should throw NotFoundException when the vehicle does not exist', async () => {
      await expect(service.findOne(99)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('update', () => {
    it('should fill empty columns too (capacity of an imported vehicle)', async () => {
      vehicleById(buildVehicle({ payload_capacity: null, cargo_volume: null }));
      await service.update(7, { payload_capacity: 1200, cargo_volume: 8 });
      expect(vehicles.save).toHaveBeenCalledWith(expect.objectContaining({ payload_capacity: 1200, cargo_volume: 8 }));
    });

    it('should throw ConflictException when the new plate belongs to another vehicle', async () => {
      vehicleById(buildVehicle(), buildVehicle({ id: 8, plate_number: '9999 TBZ' }));
      await expect(service.update(7, { plate_number: '9999 TBZ' })).rejects.toBeInstanceOf(ConflictException);
      expect(vehicles.save).not.toHaveBeenCalled();
    });

    it('should accept the unchanged plate number', async () => {
      vehicleById(buildVehicle(), buildVehicle());
      await expect(service.update(7, { plate_number: '1234 TBA', name: 'Renommé' })).resolves.toBeDefined();
    });

    it('should throw NotFoundException for an unknown vehicle', async () => {
      await expect(service.update(99, { name: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('remove', () => {
    it('should soft delete an existing vehicle', async () => {
      vehicleById(buildVehicle());
      await service.remove(7);
      expect(vehicles.softDelete).toHaveBeenCalledWith(7);
    });

    it('should throw NotFoundException for an unknown vehicle', async () => {
      await expect(service.remove(99)).rejects.toBeInstanceOf(NotFoundException);
      expect(vehicles.softDelete).not.toHaveBeenCalled();
    });
  });

  describe('external service (M-Tec)', () => {
    const configs = [
      { name: 'MTEC_ENDPOINT', value: 'https://mtec.example/api' },
      { name: 'MTEC_API', value: 'api' },
      { name: 'MTEC_KEY', value: 'key' },
      { name: 'MTEC_COMMAND', value: 'cmd' },
      { name: 'MTEC_VER', value: '1.0' },
    ];

    it('should throw InternalServerErrorException when a configuration is missing', async () => {
      common.findExternalServiceConfigsById.mockResolvedValue({ data: configs.slice(1), total: 3 });
      await expect(service.getDataByExternalService(1)).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(http.get).not.toHaveBeenCalled();
    });

    it('should map the vehicles returned by the external service', async () => {
      common.findExternalServiceConfigsById.mockResolvedValue({ data: configs, total: 5 });
      http.get.mockReturnValue(of({ data: [{ name: 'Isuzu', plate_number: '1234 TBA', statusId: 2, typeId: 5 }] }));
      const result = await service.parseData(1);
      expect(http.get).toHaveBeenCalledWith('https://mtec.example/api', { params: { api: 'api', ver: '1.0', key: 'key', cmd: 'cmd' } });
      expect(result).toHaveLength(1);
      expect(result[0]).toBeInstanceOf(Vehicle);
      expect(result[0].name).toBe('Isuzu');
      // Ids du service externe : pas des valeurs de nos référentiels
      expect(result[0].statusId).toBeUndefined();
      expect(result[0].typeId).toBeUndefined();
    });

    it('should update the vehicles whose plate is known and create the others, ignoring the external id', async () => {
      common.findExternalServiceConfigsById.mockResolvedValue({ data: configs, total: 5 });
      http.get.mockReturnValue(of({ data: [
        { id: 99, name: 'Isuzu (M-Tec)', plate_number: '1234 TBA', statusId: 2 },
        { id: 100, name: 'Mazda', plate_number: ' 5678 TBB ' },
      ] }));
      const existing = buildVehicle({ id: 7, plate_number: '1234 TBA' });
      vehicles.findOne.mockImplementation(async ({ where }: { where: { id?: number; plate_number?: string } }) =>
        where.plate_number === '1234 TBA' || where.id === 7 ? existing : null);

      await expect(service.saveVehicles(1)).resolves.toEqual({ added: 1, updated: 1, errors: [] });

      // Mise à jour du véhicule 7 (pas de l'id M-Tec 99) ; son statut n'est pas effacé
      expect(vehicles.save).toHaveBeenCalledWith(expect.objectContaining({ id: 7, name: 'Isuzu (M-Tec)', statusId: VEHICLE_STATUS('AVAILABLE') }));
      // Création sans l'id M-Tec
      expect(vehicles.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Mazda', plate_number: '5678 TBB' }));
      expect(vehicles.create).not.toHaveBeenCalledWith(expect.objectContaining({ id: 100 }));
    });

    it('should skip a refused vehicle or a vehicle without plate, and import the next ones', async () => {
      common.findExternalServiceConfigsById.mockResolvedValue({ data: configs, total: 5 });
      http.get.mockReturnValue(of({ data: [
        { name: 'Refusé', plate_number: '1111 TAA' },
        { name: 'Sans plaque', plate_number: '  ' },
        { name: 'Sans plaque 2' },
        { name: 'Mazda', plate_number: '5678 TBB' },
      ] }));
      // 1111 TAA : plaque d'un véhicule supprimé (withDeleted) → 409 à la création
      vehicles.findOne.mockImplementation(async ({ where, withDeleted }: { where: { plate_number?: string }; withDeleted?: boolean }) =>
        withDeleted && where.plate_number === '1111 TAA' ? buildVehicle({ id: 3, plate_number: '1111 TAA' }) : where.plate_number ? null : buildVehicle());

      const result = await service.saveVehicles(1);

      expect(result.added).toBe(1);
      expect(result.updated).toBe(0);
      expect(result.errors).toEqual([
        { line: 1, messages: [expect.stringContaining('1111 TAA')] },
        { line: 2, messages: ['Sans plaque : plate_number is missing'] },
        { line: 3, messages: ['Sans plaque 2 : plate_number is missing'] },
      ]);
      // Plaque vide jamais enregistrée (contrainte unique)
      expect(vehicles.create).toHaveBeenCalledTimes(1);
    });

    it('should throw NotFoundException when the external service does not return a list', async () => {
      common.findExternalServiceConfigsById.mockResolvedValue({ data: configs, total: 5 });
      http.get.mockReturnValue(of({ data: { error: 'invalid key' } }));
      await expect(service.parseData(1)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
