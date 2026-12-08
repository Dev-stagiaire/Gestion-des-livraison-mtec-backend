import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Brackets } from 'typeorm';
import { HeadOfficeService } from './head-office.service';
import { HeadOffice } from './entities/head-office.entity';
import { Generic } from '../generic/generic.service';

const buildHeadOffice = (overrides: Partial<HeadOffice> = {}): HeadOffice =>
  Object.assign(new HeadOffice(), { id: 3, name: 'Siège', address: 'Lot IVG 45', latitude: -18.9086, longitude: 47.5255, ...overrides });

const buildQueryBuilder = (result: [HeadOffice[], number] = [[], 0]) => {
  const qb: Record<string, jest.Mock> = {};
  for (const method of ['andWhere', 'orderBy', 'skip', 'take']) {
    qb[method] = jest.fn().mockReturnValue(qb);
  }
  qb.getManyAndCount = jest.fn().mockResolvedValue(result);
  return qb;
};

describe('HeadOfficeService', () => {
  let service: HeadOfficeService;
  let headOffices: { save: jest.Mock; findOneBy: jest.Mock; softDelete: jest.Mock; createQueryBuilder: jest.Mock };

  beforeEach(async () => {
    headOffices = {
      save: jest.fn(async (h: HeadOffice) => ({ ...h, id: h.id ?? 3 })),
      findOneBy: jest.fn(async () => buildHeadOffice()),
      softDelete: jest.fn(),
      createQueryBuilder: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HeadOfficeService,
        Generic,
        { provide: getRepositoryToken(HeadOffice), useValue: headOffices },
      ],
    }).compile();

    service = module.get(HeadOfficeService);
  });

  it('should create a head office and return it', async () => {
    const created = await service.create({ name: 'Siège', address: 'Lot IVG 45', latitude: -18.9086, longitude: 47.5255 });

    expect(headOffices.save).toHaveBeenCalledWith({ name: 'Siège', address: 'Lot IVG 45', latitude: -18.9086, longitude: 47.5255 });
    expect(created).toMatchObject({ id: 3, name: 'Siège' });
  });

  it('should search by name or address (escaped), with a stable order and pagination', async () => {
    const qb = buildQueryBuilder([[buildHeadOffice()], 1]);
    headOffices.createQueryBuilder.mockReturnValue(qb);

    await expect(service.filterHeadOffices({ searchTerm: ' 10%_ ', limit: 10, offset: 20 })).resolves.toEqual({
      data: [expect.any(HeadOffice)], total: 1, limit: 10, offset: 20,
    });
    expect(qb.andWhere).toHaveBeenCalledWith(expect.any(Brackets), { searchTerm: '%10\\%\\_%' });
    expect(qb.orderBy).toHaveBeenCalledWith('h.id', 'ASC');
    expect(qb.skip).toHaveBeenCalledWith(20);
    expect(qb.take).toHaveBeenCalledWith(10);
  });

  it('should throw NotFoundException for an unknown head office', async () => {
    headOffices.findOneBy.mockResolvedValue(null);

    await expect(service.findOne(99)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.update(99, { name: 'X' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(99)).rejects.toBeInstanceOf(NotFoundException);
    expect(headOffices.save).not.toHaveBeenCalled();
    expect(headOffices.softDelete).not.toHaveBeenCalled();
  });

  it('should update only the given fields', async () => {
    await service.update(3, { address: 'Lot II A 12' });

    expect(headOffices.save).toHaveBeenCalledWith(expect.objectContaining({ id: 3, name: 'Siège', address: 'Lot II A 12' }));
  });

  it('should soft delete the head office', async () => {
    await service.remove(3);

    expect(headOffices.softDelete).toHaveBeenCalledWith(3);
  });

  it('should import CSV rows: create without id, update with id, report invalid rows with their line', async () => {
    const result = await service.importFromCsv([
      { name: 'Nouveau', address: 'Lot 1', latitude: '-18.9', longitude: '47.5' },
      { id: '3', name: 'Renommé', address: 'Lot 2', latitude: '-18.91', longitude: '47.51' },
      { name: 'Invalide', address: 'Lot 3', latitude: '95', longitude: '47.5' },
    ]);

    expect(result.added).toBe(1);
    expect(result.updated).toBe(1);
    expect(result.errors.map((error) => error.line)).toEqual([4]);
    expect(headOffices.save).toHaveBeenNthCalledWith(1, { name: 'Nouveau', address: 'Lot 1', latitude: -18.9, longitude: 47.5 });
  });
});
