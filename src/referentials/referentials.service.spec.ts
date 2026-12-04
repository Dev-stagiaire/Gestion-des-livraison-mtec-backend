import { BadRequestException, ConflictException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ReferentialsService } from './referentials.service';
import { Referential } from './entities/referential.entity';
import { ReferentialValues } from './entities/referential-values.entity';
import { Generic } from '../generic/generic.service';

const repository = () => ({
  findOne: jest.fn(),
  find: jest.fn().mockResolvedValue([]),
  exists: jest.fn().mockResolvedValue(false),
  update: jest.fn(),
  findAndCount: jest.fn().mockResolvedValue([[], 0]),
  count: jest.fn().mockResolvedValue(0),
  save: jest.fn(async (entity) => ({ ...entity, id: entity.id ?? 1 })),
  softDelete: jest.fn(),
});

describe('ReferentialsService', () => {
  let service: ReferentialsService;
  let referentials: ReturnType<typeof repository>;
  let values: ReturnType<typeof repository>;

  const referential = { id: 3, code: 'MISSION_STATUS', name: 'Statuts de mission', kind: 'status' } as Referential;

  beforeEach(async () => {
    referentials = repository();
    values = repository();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReferentialsService,
        Generic,
        { provide: getRepositoryToken(Referential), useValue: referentials },
        { provide: getRepositoryToken(ReferentialValues), useValue: values },
      ],
    }).compile();
    service = module.get(ReferentialsService);
    jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
  });

  it('toCode should upper-case and replace spaces', () => {
    expect(service.toCode('  vehicle  type ')).toBe('VEHICLE_TYPE');
  });

  describe('create', () => {
    it('should save the referential with its kind and a normalized code', async () => {
      referentials.findOne.mockResolvedValue(null);
      const result = await service.create({ kind: 'status', code: 'driver status', name: ' Statuts chauffeur ' });
      expect(referentials.save).toHaveBeenCalledWith(expect.objectContaining({ kind: 'status', code: 'DRIVER_STATUS', name: 'Statuts chauffeur' }));
      expect(result.id).toBe(1);
    });

    it('should refuse an existing code or name, deleted rows included', async () => {
      referentials.findOne.mockResolvedValue({ ...referential });
      await expect(service.create({ kind: 'status', code: 'mission_status', name: 'x' })).rejects.toBeInstanceOf(ConflictException);
      expect(referentials.findOne).toHaveBeenCalledWith(expect.objectContaining({ withDeleted: true }));
      expect(referentials.save).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    it('should filter by kind and search the name or the code', async () => {
      referentials.findAndCount.mockResolvedValue([[referential], 1]);
      const result = await service.findAll({ kind: 'status', search_term: 'miss', limit: 10, offset: 0 });
      expect(result).toEqual({ data: [referential], count: 1 });
      const options = referentials.findAndCount.mock.calls[0][0];
      expect(options.where).toHaveLength(2);
      expect(options.where[0]).toEqual(expect.objectContaining({ kind: 'status' }));
      expect(options.where[1]).toEqual(expect.objectContaining({ kind: 'status' }));
      expect(options).toEqual(expect.objectContaining({ take: 10, skip: 0 }));
    });

    it('should not filter when neither kind nor search is given', async () => {
      await service.findAll({ search_term: '  ', limit: 10, offset: 0 });
      expect(referentials.findAndCount.mock.calls[0][0].where).toEqual([{}]);
    });
  });

  describe('findById / update / remove', () => {
    it('findById should throw 404 when the referential does not exist', async () => {
      referentials.findOne.mockResolvedValue(null);
      await expect(service.findById(99)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('update should change the name and check uniqueness except itself', async () => {
      referentials.findOne.mockResolvedValueOnce({ ...referential }).mockResolvedValueOnce(null);
      const result = await service.update(3, { name: 'Missions' });
      expect(result.name).toBe('Missions');
      expect(result.code).toBe('MISSION_STATUS');
    });

    it('remove should refuse a referential that still has values', async () => {
      referentials.findOne.mockResolvedValue({ ...referential, code: 'PAYMENT_STATUS' });
      values.count.mockResolvedValue(2);
      await expect(service.remove(3)).rejects.toBeInstanceOf(ConflictException);
      expect(referentials.softDelete).not.toHaveBeenCalled();
    });

    it('remove should soft delete an empty referential', async () => {
      referentials.findOne.mockResolvedValue({ ...referential, code: 'PAYMENT_STATUS' });
      await expect(service.remove(3)).resolves.toBe(true);
      expect(referentials.save).toHaveBeenCalledWith(expect.objectContaining({ is_deleted: true }));
      expect(referentials.softDelete).toHaveBeenCalledWith(3);
    });

    it('a system referential cannot be removed nor change its code or kind, but can be renamed', async () => {
      referentials.findOne.mockResolvedValue({ ...referential });
      await expect(service.remove(3)).rejects.toBeInstanceOf(ConflictException);
      await expect(service.update(3, { code: 'OTHER' })).rejects.toBeInstanceOf(ConflictException);
      await expect(service.update(3, { kind: 'type' })).rejects.toBeInstanceOf(ConflictException);
      expect(referentials.save).not.toHaveBeenCalled();
      referentials.findOne.mockResolvedValueOnce({ ...referential }).mockResolvedValueOnce(null);
      await expect(service.update(3, { name: 'Missions', code: 'mission status' })).resolves.toEqual(expect.objectContaining({ name: 'Missions' }));
    });
  });

  describe('values', () => {
    it('findValues should 404 when the referential does not exist', async () => {
      referentials.findOne.mockResolvedValue(null);
      await expect(service.findValues(99, { limit: 10, offset: 0 })).rejects.toBeInstanceOf(NotFoundException);
      expect(values.findAndCount).not.toHaveBeenCalled();
    });

    it('findValues should list the values of the referential', async () => {
      referentials.findOne.mockResolvedValue({ ...referential });
      await service.findValues(3, { limit: 10, offset: 20 });
      expect(values.findAndCount).toHaveBeenCalledWith(expect.objectContaining({ where: [{ referentialId: 3 }], take: 10, skip: 20 }));
    });

    it('createValue should derive the code from the name when absent', async () => {
      referentials.findOne.mockResolvedValue({ ...referential });
      values.findOne.mockResolvedValue(null);
      await service.createValue({ referentialId: 3, name: ' En pause ' });
      expect(values.save).toHaveBeenCalledWith(expect.objectContaining({ referentialId: 3, code: 'EN_PAUSE', name: 'En pause' }));
    });

    it('createValue should refuse a duplicate in the same referential', async () => {
      referentials.findOne.mockResolvedValue({ ...referential });
      values.findOne.mockResolvedValue({ id: 11, referentialId: 3, code: 'PLANNED', name: 'Planifiée' });
      await expect(service.createValue({ referentialId: 3, code: 'planned', name: 'Autre' })).rejects.toBeInstanceOf(ConflictException);
      expect(values.save).not.toHaveBeenCalled();
    });

    it('updateValue should rename the value and keep its code', async () => {
      values.findOne.mockResolvedValueOnce({ id: 11, referentialId: 3, code: 'PLANNED', name: 'Planifiée' }).mockResolvedValueOnce(null);
      const result = await service.updateValue(11, { name: 'Programmée' });
      expect(result).toEqual(expect.objectContaining({ code: 'PLANNED', name: 'Programmée' }));
    });

    it('updateValue / removeValue should 404 on an unknown value', async () => {
      values.findOne.mockResolvedValue(null);
      await expect(service.updateValue(99, { name: 'x' })).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.removeValue(99)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('removeValue should soft delete a value added by the administrator', async () => {
      values.findOne.mockResolvedValue({ id: 50, referentialId: 3, code: 'PAUSED', name: 'En pause', referential });
      await expect(service.removeValue(50)).resolves.toBe(true);
      expect(values.update).toHaveBeenCalledWith(50, { is_deleted: true });
      expect(values.softDelete).toHaveBeenCalledWith(50);
    });

    it('a system value cannot be removed nor change its code, but can be renamed', async () => {
      const planned = { id: 11, referentialId: 3, code: 'PLANNED', name: 'Planifiée', referential };
      values.findOne.mockResolvedValue({ ...planned });
      await expect(service.removeValue(11)).rejects.toBeInstanceOf(ConflictException);
      await expect(service.updateValue(11, { code: 'PROGRAMMED' })).rejects.toBeInstanceOf(ConflictException);
      expect(values.softDelete).not.toHaveBeenCalled();
      expect(values.save).not.toHaveBeenCalled();
      values.findOne.mockResolvedValueOnce({ ...planned }).mockResolvedValueOnce(null);
      await expect(service.updateValue(11, { name: 'Programmée' })).resolves.toEqual(expect.objectContaining({ code: 'PLANNED', name: 'Programmée' }));
    });
  });

  describe('lookups used by the other modules', () => {
    it('getValueId should find the value by codes and cache it', async () => {
      values.findOne.mockResolvedValue({ id: 11, code: 'PLANNED' });
      await expect(service.getValueId('MISSION_STATUS', 'PLANNED')).resolves.toBe(11);
      await expect(service.getValueId('MISSION_STATUS', 'PLANNED')).resolves.toBe(11);
      expect(values.findOne).toHaveBeenCalledTimes(1);
      expect(values.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { code: 'PLANNED', referential: { code: 'MISSION_STATUS' } } }));
    });

    it('getValueId should throw 500 when a system value is missing', async () => {
      values.findOne.mockResolvedValue(null);
      await expect(service.getValueId('MISSION_STATUS', 'PLANNED')).rejects.toBeInstanceOf(InternalServerErrorException);
    });

    it('findValuesByCode should list the values of the referential in creation order', async () => {
      values.find.mockResolvedValue([{ id: 11 }, { id: 12 }]);
      await expect(service.findValuesByCode('MISSION_STATUS')).resolves.toEqual({ data: [{ id: 11 }, { id: 12 }], count: 2 });
      expect(values.find).toHaveBeenCalledWith({ where: { referential: { code: 'MISSION_STATUS' } }, order: { id: 'ASC' } });
    });

    it('assertValue should accept an empty id and refuse a value of another referential', async () => {
      await expect(service.assertValue('VEHICLE_STATUS', undefined, 'statusId')).resolves.toBeUndefined();
      values.exists.mockResolvedValue(false);
      await expect(service.assertValue('VEHICLE_STATUS', 11, 'statusId')).rejects.toBeInstanceOf(BadRequestException);
      values.exists.mockResolvedValue(true);
      await expect(service.assertValue('VEHICLE_STATUS', 20, 'statusId')).resolves.toBeUndefined();
      expect(values.exists).toHaveBeenCalledWith({ where: { id: 20, referential: { code: 'VEHICLE_STATUS' } } });
    });
  });
});
