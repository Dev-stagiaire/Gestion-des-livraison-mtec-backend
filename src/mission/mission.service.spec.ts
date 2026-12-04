import { BadRequestException, ConflictException, ForbiddenException, InternalServerErrorException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Brackets, DataSource } from 'typeorm';
import { MissionService } from './mission.service';
import { Mission } from './entities/mission.entity';
import { MissionValidation } from './entities/mission-validation.entity';
import { Delivery } from '../delivery/entities/delivery.entity';
import { DeliveryNote } from '../delivery-note/entities/delivery-note.entity';
import { Vehicle } from '../vehicle/entities/vehicule.entity';
import { Customer } from '../customer/entities/customer.entity';
import { Generic } from '../generic/generic.service';
import { TimezoneService } from '../common/timezone.service';
import { ReferentialsService } from '../referentials/referentials.service';
import { REFERENTIAL } from '../referentials/referential-codes.const';
import { refId, referentialsServiceMock } from '../referentials/testing/referentials.mock';
import { FilterMissionDto } from './dto/filter-mission.dto';

const TZ = 'Indian/Antananarivo';

const buildVehicle = (overrides: Partial<Vehicle> = {}): Vehicle =>
  Object.assign(new Vehicle(), { id: 7, payload_capacity: 1000, cargo_volume: 10, ...overrides });

const buildMission = (overrides: Partial<Mission> = {}): Mission =>
  Object.assign(new Mission(), {
    id: 3, reference: 'MIS-1', driverId: 12, vehicleId: 7, vehicle: buildVehicle(), date: '2026-12-03',
    isClosed: false, isAccepted: false,
    ...overrides,
  });

const buildNote = (id: number, weight: number | null, volume: number | null, overrides: Partial<DeliveryNote> = {}): DeliveryNote =>
  Object.assign(new DeliveryNote(), {
    id, documentNumber: `BL-${id}`, customerId: 5, totalWeight: weight, totalVolume: volume, priority: 2,
    deliveryAddress: 'Analakely', deliveryLatitude: -18.9, deliveryLongitude: 47.5,
    customer: Object.assign(new Customer(), { id: 5, name: 'Jean', phone: '034', latitude: -18.91, longitude: 47.51 }),
    ...overrides,
  });

/** Livraison déjà dans une mission, avec le poids / volume de son bon. */
const loaded = (weight: number, volume: number, overrides: Partial<Delivery> = {}): Delivery =>
  Object.assign(new Delivery(), {
    id: 100, missionId: 3, rank: 1,
    deliveryNote: Object.assign(new DeliveryNote(), { id: 90, totalWeight: weight, totalVolume: volume }),
    ...overrides,
  });

describe('MissionService', () => {
  let service: MissionService;
  let missions: {
    create: jest.Mock; save: jest.Mock; findOne: jest.Mock; findOneBy: jest.Mock; find: jest.Mock;
    update: jest.Mock; softDelete: jest.Mock; createQueryBuilder: jest.Mock;
  };
  let deliveries: { existsBy: jest.Mock; findAndCount: jest.Mock };
  let validations: { existsBy: jest.Mock; create: jest.Mock; save: jest.Mock; findAndCount: jest.Mock };
  let referentials: ReturnType<typeof referentialsServiceMock>;
  let repositories: Map<unknown, Record<string, jest.Mock>>;

  // État lu par le manager de transaction
  let state: {
    mission: Mission | null;
    notes: DeliveryNote[];
    planned: Delivery[];
    inMission: Delivery[];
    delivery: Delivery | null;
    lastRank: number | null;
  };
  let manager: {
    findOne: jest.Mock; find: jest.Mock; save: jest.Mock; create: jest.Mock; update: jest.Mock; createQueryBuilder: jest.Mock;
  };

  beforeEach(async () => {
    state = { mission: buildMission(), notes: [], planned: [], inMission: [], delivery: null, lastRank: 2 };

    manager = {
      findOne: jest.fn(async (entity: unknown) => {
        if (entity === Mission) return state.mission;
        if (entity === Delivery) return state.delivery;
        return null;
      }),
      find: jest.fn(async (entity: unknown, options: { where: Record<string, unknown> }) => {
        if (entity === DeliveryNote) return state.notes;
        if (entity === Delivery && 'deliveryNoteId' in options.where) return state.planned;
        if (entity === Delivery) return state.inMission;
        return [];
      }),
      save: jest.fn(async (_entity: unknown, value: unknown) =>
        Array.isArray(value) ? value.map((item, index) => ({ ...item, id: 200 + index })) : value),
      create: jest.fn((_entity: unknown, value: object) => Object.assign(new Delivery(), value)),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(() => {
        const qb: Record<string, jest.Mock> = {};
        for (const method of ['select', 'where']) qb[method] = jest.fn().mockReturnValue(qb);
        qb.getRawOne = jest.fn(async () => ({ max: state.lastRank }));
        return qb;
      }),
    };

    missions = {
      create: jest.fn((data: Partial<Mission>) => Object.assign(new Mission(), data)),
      save: jest.fn(async (m: Mission) => ({ ...m, id: m.id ?? 3 })),
      findOne: jest.fn(async () => buildMission()),
      findOneBy: jest.fn(async () => buildMission()),
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(),
    };
    deliveries = { existsBy: jest.fn().mockResolvedValue(false), findAndCount: jest.fn().mockResolvedValue([[], 0]) };
    validations = {
      existsBy: jest.fn().mockResolvedValue(false),
      create: jest.fn((data: Partial<MissionValidation>) => Object.assign(new MissionValidation(), data)),
      save: jest.fn(async (v: MissionValidation) => ({ ...v, id: 1 })),
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
    };
    referentials = referentialsServiceMock();
    repositories = new Map<unknown, Record<string, jest.Mock>>([
      [DeliveryNote, { findBy: jest.fn(async () => state.notes) }],
      [Vehicle, { existsBy: jest.fn().mockResolvedValue(true) }],
    ]);
    const dataSource = {
      transaction: jest.fn(async (work: (m: typeof manager) => unknown) => work(manager)),
      manager,
      getRepository: jest.fn((entity: unknown) => repositories.get(entity) ?? { existsBy: jest.fn().mockResolvedValue(true) }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MissionService,
        Generic,
        { provide: TimezoneService, useValue: { getTimezone: jest.fn().mockResolvedValue(TZ) } },
        { provide: DataSource, useValue: dataSource },
        { provide: getRepositoryToken(Mission), useValue: missions },
        { provide: getRepositoryToken(Delivery), useValue: deliveries },
        { provide: getRepositoryToken(MissionValidation), useValue: validations },
        { provide: ReferentialsService, useValue: referentials },
      ],
    }).compile();

    service = module.get(MissionService);
  });

  describe('create', () => {
    it('should create a planned mission with a reference and the local departure time', async () => {
      await service.create({ driverId: 12, vehicleId: 7, date: '2026-12-03', plannedDepartureTime: '08:30' });
      expect(missions.save).toHaveBeenCalledWith(expect.objectContaining({
        reference: expect.stringMatching(/^MIS-20261203-[0-9A-F]{6}$/),
        statusId: refId(REFERENTIAL.MISSION_STATUS, 'PLANNED'),
        // 08:30 à Antananarivo (UTC+3) = 05:30 UTC
        plannedDepartureTime: new Date('2026-12-03T05:30:00.000Z'),
        isAccepted: false,
        isClosed: false,
      }));
    });

    it('should throw NotFoundException for an unknown vehicle', async () => {
      repositories.set(Vehicle, { existsBy: jest.fn().mockResolvedValue(false) });
      await expect(service.create({ driverId: 12, vehicleId: 99, date: '2026-12-03' })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should throw InternalServerErrorException when the PLANNED status is missing from the referentials', async () => {
      referentials.getValueId.mockRejectedValue(new InternalServerErrorException('missing'));
      await expect(service.create({ driverId: 12, vehicleId: 7, date: '2026-12-03' })).rejects.toBeInstanceOf(InternalServerErrorException);
    });
  });

  describe('filterMissions', () => {
    it('should apply the filters and remove the secrets of the driver account', async () => {
      const qb: Record<string, jest.Mock> = {};
      for (const method of ['leftJoinAndSelect', 'andWhere', 'orderBy', 'addOrderBy', 'take', 'skip']) qb[method] = jest.fn().mockReturnValue(qb);
      const withUser = buildMission({ driver: { id: 12, user: { id: 34, password: 'hash', otp_token: '1' } } as unknown as Mission['driver'] });
      qb.getManyAndCount = jest.fn().mockResolvedValue([[withUser], 1]);
      missions.createQueryBuilder.mockReturnValue(qb);

      const result = await service.filterMissions(Object.assign(new FilterMissionDto(), {
        limit: 10, offset: 0, searchTerm: 'MIS', statusId: 2, driverId: 12, startDate: '2026-12-01', endDate: '2026-12-31', isClosed: false,
      }));

      expect(qb.andWhere).toHaveBeenCalledWith(expect.any(Brackets), { searchTerm: '%MIS%' });
      expect(qb.andWhere).toHaveBeenCalledWith('s.id = :statusId', { statusId: 2 });
      expect(qb.andWhere).toHaveBeenCalledWith('m.date >= :startDate', { startDate: '2026-12-01' });
      expect(qb.andWhere).toHaveBeenCalledWith('m.date <= :endDate', { endDate: '2026-12-31' });
      expect(qb.andWhere).toHaveBeenCalledWith('m.isClosed = :isClosed', { isClosed: false });
      expect(result.data[0].driver.user).not.toHaveProperty('password');
      expect(result.data[0].driver.user).not.toHaveProperty('otp_token');
    });
  });

  describe('update / remove', () => {
    it('should refuse to update a closed mission', async () => {
      missions.findOneBy.mockResolvedValue(buildMission({ isClosed: true }));
      await expect(service.update(3, { observation: 'x' })).rejects.toBeInstanceOf(ConflictException);
    });

    it('should keep the departure time when only the date changes', async () => {
      missions.findOneBy.mockResolvedValue(buildMission({ plannedDepartureTime: new Date('2026-12-03T05:30:00.000Z') }));
      await service.update(3, { date: '2026-12-05' });
      expect(missions.save).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-12-05', plannedDepartureTime: new Date('2026-12-05T05:30:00.000Z'),
      }));
    });

    it('should refuse to delete a mission that still has deliveries', async () => {
      deliveries.existsBy.mockResolvedValue(true);
      await expect(service.remove(3)).rejects.toBeInstanceOf(ConflictException);
      expect(missions.softDelete).not.toHaveBeenCalled();
    });

    it('should soft delete an empty open mission', async () => {
      await service.remove(3);
      expect(missions.softDelete).toHaveBeenCalledWith(3);
    });
  });

  describe('addDeliveryNote', () => {
    it('should create one planned delivery per note, at the end of the mission, and plan the notes', async () => {
      state.notes = [buildNote(41, 300, 2), buildNote(42, 200, 1, { deliveryLatitude: null, deliveryLongitude: null })];
      state.inMission = [loaded(100, 1)];

      const result = await service.addDeliveryNote(3, [42, 41]);

      // Ordre de la sélection, rangs après le dernier (2), position du client à défaut de celle du bon
      expect(manager.save).toHaveBeenCalledWith(Delivery, [
        expect.objectContaining({ deliveryNoteId: 42, rank: 3, reference: 'LIV-BL-42', status: refId(REFERENTIAL.DELIVERY_STATUS, 'PLANNED'), recipientAddressLatitude: -18.91 }),
        expect.objectContaining({ deliveryNoteId: 41, rank: 4, recipientName: 'Jean', recipientAddressLatitude: -18.9 }),
      ]);
      expect(manager.update).toHaveBeenCalledWith(DeliveryNote, expect.anything(), { status: refId(REFERENTIAL.DELIVERY_NOTE_STATUS, 'PLANNED') });
      expect(result.total).toBe(2);
    });

    it('should refuse everything with 422 and list the notes that still fit', async () => {
      // Véhicule 1000 kg / 10 m³, déjà 600 kg : reste 400 kg
      state.inMission = [loaded(600, 2)];
      state.notes = [buildNote(41, 300, 1), buildNote(42, 200, 1), buildNote(43, 50, 1)];

      const error = await service.addDeliveryNote(3, [41, 42, 43]).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect((error as UnprocessableEntityException).getResponse()).toEqual(expect.objectContaining({
        fittingDeliveryNoteIds: [41, 43],
        rejectedDeliveryNoteIds: [42],
        remainingWeightKg: 400,
        remainingVolumeM3: 8,
        requestedWeightKg: 550,
        requestedVolumeM3: 3,
      }));
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('should check the volume as well as the weight', async () => {
      state.notes = [buildNote(41, 10, 11)];
      await expect(service.addDeliveryNote(3, [41])).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('should not limit a vehicle without capacity', async () => {
      state.mission = buildMission({ vehicle: buildVehicle({ payload_capacity: null, cargo_volume: null }) });
      state.notes = [buildNote(41, 50_000, 500)];
      await expect(service.addDeliveryNote(3, [41])).resolves.toEqual(expect.objectContaining({ total: 1 }));
    });

    it('should throw NotFoundException for unknown notes', async () => {
      state.notes = [buildNote(41, 1, 1)];
      await expect(service.addDeliveryNote(3, [41, 99])).rejects.toThrow('99');
    });

    it('should throw ConflictException for notes already planned', async () => {
      state.notes = [buildNote(41, 1, 1)];
      state.planned = [Object.assign(new Delivery(), { deliveryNoteId: 41 })];
      await expect(service.addDeliveryNote(3, [41])).rejects.toBeInstanceOf(ConflictException);
    });

    it('should throw 422 for a note without coordinates (note and customer)', async () => {
      state.notes = [buildNote(41, 1, 1, { deliveryLatitude: null, deliveryLongitude: null, customer: undefined as unknown as Customer })];
      await expect(service.addDeliveryNote(3, [41])).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('should throw 404 / 409 for an unknown or closed mission', async () => {
      state.mission = null;
      await expect(service.addDeliveryNote(3, [41])).rejects.toBeInstanceOf(NotFoundException);
      state.mission = buildMission({ isClosed: true });
      await expect(service.addDeliveryNote(3, [41])).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('addDelivery', () => {
    it('should move the delivery to the end of the mission and refresh both loads', async () => {
      state.delivery = Object.assign(new Delivery(), {
        id: 21, missionId: 8, isClosed: false, deliveryNote: Object.assign(new DeliveryNote(), { id: 41, totalWeight: 100, totalVolume: 1 }),
      });
      const saved = await service.addDelivery(3, 21);
      expect(saved).toEqual(expect.objectContaining({ missionId: 3, rank: 3, date: '2026-12-03' }));
      // fillRate et poids de la mission d'arrivée puis de la mission de départ
      expect(manager.update).toHaveBeenCalledWith(Mission, 3, expect.objectContaining({ totalWeightKg: expect.any(Number) }));
      expect(manager.update).toHaveBeenCalledTimes(2);
    });

    it('should refuse a delivery that does not fit (422)', async () => {
      state.inMission = [loaded(950, 1)];
      state.delivery = Object.assign(new Delivery(), {
        id: 21, missionId: 8, isClosed: false, deliveryNote: Object.assign(new DeliveryNote(), { id: 41, totalWeight: 100, totalVolume: 1 }),
      });
      await expect(service.addDelivery(3, 21)).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('should refuse a closed delivery or one already in the mission', async () => {
      state.delivery = Object.assign(new Delivery(), { id: 21, missionId: 8, isClosed: true });
      await expect(service.addDelivery(3, 21)).rejects.toBeInstanceOf(ConflictException);
      state.delivery = Object.assign(new Delivery(), { id: 21, missionId: 3, isClosed: false });
      await expect(service.addDelivery(3, 21)).rejects.toBeInstanceOf(ConflictException);
    });

    it('should throw NotFoundException for an unknown delivery', async () => {
      await expect(service.addDelivery(3, 99)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('getEligibleMissions / getSuggestedMission', () => {
    beforeEach(() => {
      missions.find.mockResolvedValue([
        buildMission({ id: 3, vehicle: buildVehicle({ payload_capacity: 1000 }) }),
        buildMission({ id: 4, vehicle: buildVehicle({ payload_capacity: 400 }) }),
      ]);
      state.inMission = [];
    });

    it('should return the open missions that can take every note, fullest first', async () => {
      state.notes = [buildNote(41, 300, 1)];
      const result = await service.getEligibleMissions([41]);
      expect(result.data.map((mission) => mission.id)).toEqual([4, 3]);
    });

    it('should suggest the mission that takes the most notes', async () => {
      state.notes = [buildNote(41, 300, 1), buildNote(42, 600, 1)];
      const result = await service.getSuggestedMission([41, 42]);
      expect(result).toEqual(expect.objectContaining({ mission_id: 3, deliveryNoteIds: [41, 42] }));
    });

    it('should return null when there is no open mission', async () => {
      missions.find.mockResolvedValue([]);
      await expect(service.getSuggestedMission([41])).resolves.toBeNull();
    });
  });

  describe('validationMission', () => {
    it('should close the mission on closure validation', async () => {
      await service.validationMission(3, 34, 'closure');
      expect(validations.save).toHaveBeenCalledWith(expect.objectContaining({ missionId: 3, type: 'closure', validatedBy: 34 }));
      expect(missions.update).toHaveBeenCalledWith(3, expect.objectContaining({
        isClosed: true, closedAt: expect.any(Date), statusId: refId(REFERENTIAL.MISSION_STATUS, 'CLOSED'),
      }));
    });

    it('should not close the mission on plan validation', async () => {
      await service.validationMission(3, 34, 'delivery_plan');
      expect(missions.update).not.toHaveBeenCalled();
    });

    it('should refuse a second validation of the same type on the same day', async () => {
      validations.existsBy.mockResolvedValue(true);
      await expect(service.validationMission(3, 34, 'delivery_plan')).rejects.toBeInstanceOf(ConflictException);
    });

    it('should refuse to validate a closed mission', async () => {
      missions.findOneBy.mockResolvedValue(buildMission({ isClosed: true }));
      await expect(service.validationMission(3, 34, 'closure')).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('acceptMission', () => {
    it('should let the driver of the mission accept it', async () => {
      missions.findOne.mockResolvedValueOnce(buildMission({ driver: { id: 12, userId: 34 } as Mission['driver'] }));
      await service.acceptMission(3, 34);
      expect(missions.update).toHaveBeenCalledWith(3, { isAccepted: true, acceptedAt: expect.any(Date) });
    });

    it('should refuse another user', async () => {
      missions.findOne.mockResolvedValueOnce(buildMission({ driver: { id: 12, userId: 34 } as Mission['driver'] }));
      await expect(service.acceptMission(3, 99)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('should refuse a mission already accepted', async () => {
      missions.findOne.mockResolvedValueOnce(buildMission({ isAccepted: true }));
      await expect(service.acceptMission(3, 34)).rejects.toBeInstanceOf(ConflictException);
    });

    // Comportement douteux (rapporté, non corrigé) : une mission clôturée peut encore être acceptée
    it.failing('should refuse to accept a closed mission', async () => {
      missions.findOne.mockResolvedValueOnce(buildMission({ isClosed: true, driver: { id: 12, userId: 34 } as Mission['driver'] }));
      await expect(service.acceptMission(3, 34)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('eventMission', () => {
    const MISSION_STATUS = (code: string) => refId(REFERENTIAL.MISSION_STATUS, code);
    const ownMission = (overrides: Partial<Mission> = {}) =>
      buildMission({ driver: { id: 12, userId: 34 } as Mission['driver'], departureTime: null, returnTime: null, ...overrides });
    const event = (minutesAgo = 10) => ({
      occurredAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(), latitude: -18.9086, longitude: 47.5255,
    });

    it('should record the departure and put the mission on route', async () => {
      missions.findOne.mockResolvedValueOnce(ownMission());
      const dto = event();

      await service.eventMission('departure', 3, dto, 34);

      expect(missions.update).toHaveBeenCalledWith(3, expect.objectContaining({
        departureTime: new Date(dto.occurredAt), departureLatitude: -18.9086, departureLongitude: 47.5255,
        statusId: MISSION_STATUS('ON_ROUTE'),
      }));
    });

    it('should record the return after the departure and mark the mission delivered', async () => {
      const departureTime = new Date(Date.now() - 3600_000);
      missions.findOne.mockResolvedValueOnce(ownMission({ departureTime, statusId: MISSION_STATUS('ON_ROUTE') }));
      const dto = event();

      await service.eventMission('return', 3, dto, 34);

      expect(missions.update).toHaveBeenCalledWith(3, expect.objectContaining({
        departureTime, returnTime: new Date(dto.occurredAt), returnLatitude: -18.9086, statusId: MISSION_STATUS('DELIVERED'),
      }));
    });

    it.each([
      ['the mission does not exist', 'departure', null, 34, NotFoundException],
      ['another user declares it', 'departure', {}, 99, ForbiddenException],
      ['the mission is closed', 'departure', { isClosed: true }, 34, ConflictException],
      ['the departure is already recorded', 'departure', { departureTime: new Date() }, 34, ConflictException],
      ['the return is already recorded', 'return', { departureTime: new Date(), returnTime: new Date() }, 34, ConflictException],
      ['the return has no departure', 'return', {}, 34, BadRequestException],
    ] as const)('should fail when %s', async (_label, type, overrides, userId, error) => {
      missions.findOne.mockResolvedValueOnce(overrides === null ? null : ownMission(overrides));

      await expect(service.eventMission(type, 3, event(), userId)).rejects.toBeInstanceOf(error);
      expect(missions.update).not.toHaveBeenCalled();
    });

    it('should refuse a time in the future and a return before the departure', async () => {
      missions.findOne.mockResolvedValueOnce(ownMission());
      await expect(service.eventMission('departure', 3, event(-30), 34)).rejects.toBeInstanceOf(BadRequestException);

      missions.findOne.mockResolvedValueOnce(ownMission({ departureTime: new Date() }));
      await expect(service.eventMission('return', 3, event(60), 34)).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
