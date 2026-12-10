import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Brackets } from 'typeorm';
import { EstablishmentService } from './establishment.service';
import { Establishment } from './entities/establishment.entity';
import { Generic } from '../generic/generic.service';

const buildEstablishment = (overrides: Partial<Establishment> = {}): Establishment =>
  Object.assign(new Establishment(), { id: 3, name: 'Établissement', address: 'Lot IVG 45', latitude: -18.9086, longitude: 47.5255, ...overrides });

const buildQueryBuilder = (result: [Establishment[], number] = [[], 0]) => {
  const qb: Record<string, jest.Mock> = {};
  for (const method of ['andWhere', 'orderBy', 'skip', 'take']) {
    qb[method] = jest.fn().mockReturnValue(qb);
  }
  qb.getManyAndCount = jest.fn().mockResolvedValue(result);
  return qb;
};

describe('EstablishmentService', () => {
  let service: EstablishmentService;
  let establishments: { save: jest.Mock; findOneBy: jest.Mock; softDelete: jest.Mock; createQueryBuilder: jest.Mock };

  beforeEach(async () => {
    establishments = {
      save: jest.fn(async (h: Establishment) => ({ ...h, id: h.id ?? 3 })),
      findOneBy: jest.fn(async () => buildEstablishment()),
      softDelete: jest.fn(),
      createQueryBuilder: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EstablishmentService,
        Generic,
        { provide: getRepositoryToken(Establishment), useValue: establishments },
      ],
    }).compile();

    service = module.get(EstablishmentService);
  });

  it('should create an establishment and return it', async () => {
    const created = await service.create({ name: 'Établissement', address: 'Lot IVG 45', latitude: -18.9086, longitude: 47.5255 });

    expect(establishments.save).toHaveBeenCalledWith({ name: 'Établissement', address: 'Lot IVG 45', latitude: -18.9086, longitude: 47.5255 });
    expect(created).toMatchObject({ id: 3, name: 'Établissement' });
  });

  it('should search by name or address (escaped), with a stable order and pagination', async () => {
    const qb = buildQueryBuilder([[buildEstablishment()], 1]);
    establishments.createQueryBuilder.mockReturnValue(qb);

    await expect(service.filterEstablishments({ searchTerm: ' 10%_ ', limit: 10, offset: 20 })).resolves.toEqual({
      data: [expect.any(Establishment)], total: 1, limit: 10, offset: 20,
    });
    expect(qb.andWhere).toHaveBeenCalledWith(expect.any(Brackets), { searchTerm: '%10\\%\\_%' });
    expect(qb.orderBy).toHaveBeenCalledWith('h.id', 'ASC');
    expect(qb.skip).toHaveBeenCalledWith(20);
    expect(qb.take).toHaveBeenCalledWith(10);
  });

  it('should throw NotFoundException for an unknown establishment', async () => {
    establishments.findOneBy.mockResolvedValue(null);

    await expect(service.findOne(99)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.update(99, { name: 'X' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(99)).rejects.toBeInstanceOf(NotFoundException);
    expect(establishments.save).not.toHaveBeenCalled();
    expect(establishments.softDelete).not.toHaveBeenCalled();
  });

  it('should update only the given fields', async () => {
    await service.update(3, { address: 'Lot II A 12' });

    expect(establishments.save).toHaveBeenCalledWith(expect.objectContaining({ id: 3, name: 'Établissement', address: 'Lot II A 12' }));
  });

  it('should soft delete the establishment', async () => {
    await service.remove(3);

    expect(establishments.softDelete).toHaveBeenCalledWith(3);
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
    expect(establishments.save).toHaveBeenNthCalledWith(1, { name: 'Nouveau', address: 'Lot 1', latitude: -18.9, longitude: 47.5 });
  });
});
