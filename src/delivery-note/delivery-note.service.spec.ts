import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Brackets, DataSource } from 'typeorm';
import { DeliveryNoteService } from './delivery-note.service';
import { DeliveryNote } from './entities/delivery-note.entity';
import { DeliveryNoteLine } from './entities/delivery-note-line.entity';
import { Product } from './entities/item.entity';
import { EbpService } from '../ebp/ebp/ebp.service';
import { TimezoneService } from '../common/timezone.service';
import { Customer } from '../customer/entities/customer.entity';
import { ReferentialsService } from '../referentials/referentials.service';
import { DELIVERY_NOTE_STATUS_CODE, PRIORITY_CODE, REFERENTIAL } from '../referentials/referential-codes.const';
import { refId, referentialsServiceMock } from '../referentials/testing/referentials.mock';

const NOTE_STATUS = (code: keyof typeof DELIVERY_NOTE_STATUS_CODE) => refId(REFERENTIAL.DELIVERY_NOTE_STATUS, code);
const PRIORITY = (code: keyof typeof PRIORITY_CODE) => refId(REFERENTIAL.DELIVERY_PRIORITY, code);
import { NotesFilterDto } from './dto/notes-filter-dto';

const buildNote = (overrides: Partial<DeliveryNote> = {}): DeliveryNote =>
  Object.assign(new DeliveryNote(), { id: 40, ebpId: 'E-40', documentNumber: 'BL-40', status: NOTE_STATUS('PENDING'), ...overrides });

const buildQueryBuilder = () => {
  const qb: Record<string, jest.Mock> = {};
  for (const method of [
    'leftJoinAndSelect', 'andWhere', 'orderBy', 'addOrderBy', 'take', 'skip', 'setParameter', 'select', 'addSelect',
    'groupBy', 'limit', 'offset',
  ]) qb[method] = jest.fn().mockReturnValue(qb);
  qb.clone = jest.fn().mockReturnValue(qb);
  qb.getManyAndCount = jest.fn().mockResolvedValue([[], 0]);
  qb.getRawOne = jest.fn().mockResolvedValue({ total: '2' });
  qb.getRawMany = jest.fn().mockResolvedValue([]);
  return qb;
};

const filter = (overrides: Partial<NotesFilterDto> = {}) => Object.assign(new NotesFilterDto(), { limit: 10, offset: 0, ...overrides });

describe('DeliveryNoteService', () => {
  let service: DeliveryNoteService;
  let notes: { findOne: jest.Mock; createQueryBuilder: jest.Mock };
  let manager: { find: jest.Mock; save: jest.Mock; upsert: jest.Mock; update: jest.Mock };
  let customers: { find: jest.Mock };
  let ebp: { query: jest.Mock };

  beforeEach(async () => {
    notes = { findOne: jest.fn().mockResolvedValue(null), createQueryBuilder: jest.fn() };
    manager = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (_entity: unknown, value: unknown) => value),
      upsert: jest.fn().mockResolvedValue(undefined),
      update: jest.fn().mockResolvedValue(undefined),
    };
    customers = { find: jest.fn().mockResolvedValue([]) };
    ebp = { query: jest.fn().mockResolvedValue([]) };
    const datasource = {
      transaction: jest.fn(async (work: (m: typeof manager) => unknown) => work(manager)),
      getRepository: jest.fn(() => customers),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DeliveryNoteService,
        { provide: EbpService, useValue: ebp },
        { provide: DataSource, useValue: datasource },
        { provide: TimezoneService, useValue: { getTimezone: jest.fn().mockResolvedValue('Indian/Antananarivo') } },
        { provide: getRepositoryToken(DeliveryNote), useValue: notes },
        { provide: ReferentialsService, useValue: referentialsServiceMock() },
      ],
    }).compile();

    service = module.get(DeliveryNoteService);
  });

  describe('reference lists', () => {
    it('should return the five statuses and the four priorities of the referentials', async () => {
      expect((await service.getStatuses()).data.map((s) => s.code)).toEqual(['RECEIVED', 'PLANNED', 'PENDING', 'IN_DELIVERY', 'DELIVERED']);
      expect((await service.getPriorities()).data.map((p) => p.code)).toEqual(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
    });
  });

  describe('filterNotes', () => {
    it('should apply search, status, priority and inclusive days of the application time zone', async () => {
      const qb = buildQueryBuilder();
      notes.createQueryBuilder.mockReturnValue(qb);
      await service.filterNotes(filter({ search_term: ' BL_1 ', status: 3, priority: 4, startDate: '2026-12-03', endDate: '2026-12-04' }));
      expect(qb.andWhere).toHaveBeenCalledWith(expect.any(Brackets), { searchTerm: '%BL\\_1%' });
      expect(qb.andWhere).toHaveBeenCalledWith('n.status = :status', { status: 3 });
      expect(qb.andWhere).toHaveBeenCalledWith('n.priority = :priority', { priority: 4 });
      expect(qb.andWhere).toHaveBeenCalledWith('n.deliveryDate >= :rangeStart', { rangeStart: new Date('2026-12-02T21:00:00.000Z') });
      expect(qb.andWhere).toHaveBeenCalledWith('n.deliveryDate < :rangeEnd', { rangeEnd: new Date('2026-12-04T21:00:00.000Z') });
      expect(qb.orderBy).toHaveBeenCalledWith('n.deliveryDate', 'ASC');
    });

    it('getNotesByDate should limit the list to one day', async () => {
      const qb = buildQueryBuilder();
      notes.createQueryBuilder.mockReturnValue(qb);
      await service.getNotesByDate(filter({ byDate: '2026-12-03' }));
      expect(qb.andWhere).toHaveBeenCalledWith('n.deliveryDate >= :rangeStart', { rangeStart: new Date('2026-12-02T21:00:00.000Z') });
      expect(qb.andWhere).toHaveBeenCalledWith('n.deliveryDate < :rangeEnd', { rangeEnd: new Date('2026-12-03T21:00:00.000Z') });
    });
  });

  describe('findOne / getLines', () => {
    it('should throw NotFoundException for an unknown note', async () => {
      await expect(service.findOne(99)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.getLines(99)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should return the lines of the note with their weight, volume and totals', async () => {
      const item = Object.assign(new Product(), { weight: 2.5, volume: 0.1 });
      const lines = [
        Object.assign(new DeliveryNoteLine(), { id: 1, quantity: 3, ebpItem: item }),
        Object.assign(new DeliveryNoteLine(), { id: 2, quantity: 4, ebpItem: null }),
      ];
      notes.findOne.mockResolvedValue(buildNote({ lines }));
      const result = await service.getLines(40);
      expect(result.total).toBe(2);
      expect(result.data.map((line) => [line.weight, line.volume])).toEqual([[7.5, 0.3], [0, 0]]);
      expect(result).toMatchObject({ totalWeight: 7.5, totalVolume: 0.3 });
    });
  });

  describe('getNotesGroupByDate', () => {
    it('should convert the counts to numbers and use the application time zone', async () => {
      const qb = buildQueryBuilder();
      qb.getRawMany.mockResolvedValue([{ date: '2026-12-03', total: '5', priorityCount: '2' }]);
      notes.createQueryBuilder.mockReturnValue(qb);
      const result = await service.getNotesGroupByDate(filter());
      expect(qb.setParameter).toHaveBeenCalledWith('tz', 'Indian/Antananarivo');
      // Prioritaires : haute ou urgente
      expect(qb.setParameter).toHaveBeenCalledWith('highPriorityIds', [PRIORITY('HIGH'), PRIORITY('URGENT')]);
      expect(result).toEqual({ data: [{ date: '2026-12-03', total: 5, priorityCount: 2 }], total: 2, limit: 10, offset: 0 });
    });
  });

  describe('receiveDeliveryNote', () => {
    it('should receive pending notes and keep the status of planned ones', async () => {
      manager.find.mockResolvedValue([buildNote(), buildNote({ id: 41, status: NOTE_STATUS('PLANNED') })]);
      const result = await service.receiveDeliveryNote({ deliveryNoteIds: [40, 41] }, 34);
      expect(result.total).toBe(2);
      expect(result.data[0]).toEqual(expect.objectContaining({ isReceiced: true, receivedBy: 34, status: NOTE_STATUS('RECEIVED') }));
      expect(result.data[1].status).toBe(NOTE_STATUS('PLANNED'));
    });

    it('should throw NotFoundException and save nothing when a note is missing', async () => {
      manager.find.mockResolvedValue([buildNote()]);
      await expect(service.receiveDeliveryNote({ deliveryNoteIds: [40, 99] }, 34)).rejects.toThrow('99');
      expect(manager.save).not.toHaveBeenCalled();
    });
  });

  describe('sync (EBP)', () => {
    const lastUpdate = () => {
      const qb = buildQueryBuilder();
      qb.getRawOne.mockResolvedValue({ max: null });
      notes.createQueryBuilder.mockReturnValue(qb);
    };

    it('should do nothing when the synchronization is stopped', async () => {
      service.stopSync();
      await service.sync();
      expect(ebp.query).not.toHaveBeenCalled();
      expect(service.syncStatus()).toEqual(expect.objectContaining({ enabled: false, running: false }));
      service.startSync();
      expect(service.syncStatus().enabled).toBe(true);
    });

    it('should run a manual synchronization even when the automatic one is stopped', async () => {
      lastUpdate();
      service.stopSync();
      await service.sync(true);
      expect(ebp.query).toHaveBeenCalledTimes(1);
      service.startSync();
    });

    it('should import the notes of known customers with their weight and volume', async () => {
      lastUpdate();
      ebp.query
        .mockResolvedValueOnce([
          { ebpId: 'E-1', documentNumber: 'BL-1', customerCode: 'C1', documentDate: '2026-12-03', documentType: 2, ebpUpdatedAt: '2026-12-03' },
          { ebpId: 'E-2', documentNumber: 'BL-2', customerCode: 'UNKNOWN', documentDate: '2026-12-03', documentType: 2, ebpUpdatedAt: '2026-12-03' },
        ])
        .mockResolvedValueOnce([
          { ebpId: 'L-1', documentId: 'E-1', productId: 'I-1', lineType: 0, quantity: 2 },
          { ebpId: 'L-2', documentId: 'E-1', productId: 'I-2', lineType: 0, quantity: 3 },
          { ebpId: 'L-3', documentId: 'E-2', productId: 'I-1', lineType: 0, quantity: 1 },
        ])
        .mockResolvedValueOnce([
          { ebpId: 'I-1', weight: 10, volume: 0.5, netWeight: 9 },
          { ebpId: 'I-2', weight: 1.5, volume: 0.1, netWeight: 1 },
        ]);
      customers.find.mockResolvedValue([
        Object.assign(new Customer(), { id: 5, ebpId: 'C1', name: 'Jean', address: 'Analakely', latitude: -18.9, longitude: 47.5 }),
      ]);
      manager.find.mockImplementation(async (entity: unknown) =>
        entity === DeliveryNote ? [{ id: 40, ebpId: 'E-1' }] : [{ id: 70, ebpId: 'I-1' }, { id: 71, ebpId: 'I-2' }]);

      await service.sync();

      // 2 × 10 + 3 × 1.5 = 24.5 kg ; 2 × 0.5 + 3 × 0.1 = 1.3 m³
      expect(manager.upsert).toHaveBeenCalledWith(DeliveryNote, [expect.objectContaining({
        ebpId: 'E-1', customerId: 5, customerName: 'Jean', deliveryAddress: 'Analakely', documentType: '2',
        totalWeight: 24.5, totalVolume: 1.3, totolNetWeight: 21,
      })], ['ebpId']);
      expect(manager.upsert).toHaveBeenCalledWith(Product, expect.any(Array), ['ebpId']);
      // Nouveaux bons (statut et priorité vides) : « en attente », priorité « normale » ; ceux des bons existants restent
      expect(manager.update).toHaveBeenCalledWith(DeliveryNote, { ebpId: expect.anything(), status: expect.anything() }, { status: NOTE_STATUS('PENDING') });
      expect(manager.update).toHaveBeenCalledWith(DeliveryNote, { ebpId: expect.anything(), priority: expect.anything() }, { priority: PRIORITY('NORMAL') });
      // Lignes du bon ignoré (client inconnu) non importées ; produit et bon reliés par leurs ids locaux
      expect(manager.upsert).toHaveBeenCalledWith(DeliveryNoteLine, [
        expect.objectContaining({ ebpId: 'L-1', deliveryNoteId: 40, productId: 70, documentId: 'E-1' }),
        expect.objectContaining({ ebpId: 'L-2', deliveryNoteId: 40, productId: 71 }),
      ], ['ebpId']);
      expect(service.syncStatus().running).toBe(false);
      expect(service.syncStatus().lastRunAt).toBeInstanceOf(Date);
      expect(service.syncStatus()).toEqual(expect.objectContaining({ lastError: null, synced: 1, skipped: 1 }));
      // Sans adresse ni contact de livraison dans EBP : ceux du client, contact vide, date du document
      expect(manager.upsert).toHaveBeenCalledWith(DeliveryNote, [expect.objectContaining({
        deliveryLatitude: -18.9, deliveryLongitude: 47.5, deliveryContact_Name: null, deliveryContact_Phone: null, deliveryDate: '2026-12-03',
      })], ['ebpId']);
    });

    it('should take the delivery address, position, contact and date entered in EBP first', async () => {
      lastUpdate();
      ebp.query
        .mockResolvedValueOnce([{
          ebpId: 'E-1', documentNumber: 'BL-1', customerCode: 'C1', documentDate: '2026-12-03', documentType: 2, ebpUpdatedAt: '2026-12-03',
          deliveryDate: '2026-12-05', deliveryState: 1,
          deliveryAddress1: 'Lot II A 12', deliveryAddress2: ' ', deliveryZipCode: '101', deliveryCity: 'Antananarivo',
          // decimal SQL Server lu en chaîne
          deliveryLatitude: '-18.8792', deliveryLongitude: '47.5079',
          deliveryContactFirstName: 'Hery', deliveryContactName: 'Rakoto', deliveryContactPhone: null, deliveryContactCellPhone: '0341234567',
        }])
        .mockResolvedValueOnce([]);
      customers.find.mockResolvedValue([
        Object.assign(new Customer(), { id: 5, ebpId: 'C1', name: 'Jean', address: 'Analakely', latitude: -18.9, longitude: 47.5 }),
      ]);
      manager.find.mockResolvedValue([{ id: 40, ebpId: 'E-1' }]);

      await service.sync();

      expect(manager.upsert).toHaveBeenCalledWith(DeliveryNote, [expect.objectContaining({
        deliveryAddress: 'Lot II A 12, 101, Antananarivo',
        deliveryLatitude: -18.8792, deliveryLongitude: 47.5079,
        deliveryContact_Name: 'Hery Rakoto', deliveryContact_Phone: '0341234567',
        deliveryDate: '2026-12-05', deliveryState: '1',
      })], ['ebpId']);
    });

    it('should stop when EBP has no new note', async () => {
      lastUpdate();
      await service.sync();
      expect(ebp.query).toHaveBeenCalledTimes(1);
      expect(manager.upsert).not.toHaveBeenCalled();
    });

    it('should not throw when EBP fails (cron) and release the lock', async () => {
      lastUpdate();
      ebp.query.mockRejectedValue(new Error('EBP down'));
      await expect(service.sync()).resolves.toBeUndefined();
      expect(service.syncStatus().running).toBe(false);
      // L'erreur est gardée pour le front (GET sync/status)
      expect(service.syncStatus().lastError).toBe('EBP down');
    });
  });
});
