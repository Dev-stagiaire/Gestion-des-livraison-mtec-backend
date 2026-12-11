import { BadRequestException, ConflictException, ForbiddenException, InternalServerErrorException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Brackets, DataSource, In, MoreThan } from 'typeorm';
import { MissionService } from './mission.service';
import { Mission } from './entities/mission.entity';
import { MissionValidation } from './entities/mission-validation.entity';
import { Delivery } from '../delivery/entities/delivery.entity';
import { DeliveryNote } from '../delivery-note/entities/delivery-note.entity';
import { Vehicle } from '../vehicle/entities/vehicule.entity';
import { Driver } from '../drivers/entities/driver.entity';
import { Customer } from '../customer/entities/customer.entity';
import { Generic } from '../generic/generic.service';
import { TimezoneService } from '../common/timezone.service';
import { ReferentialsService } from '../referentials/referentials.service';
import { DELIVERY_STATUS_CODE, REFERENTIAL } from '../referentials/referential-codes.const';
import { refId, referentialsServiceMock } from '../referentials/testing/referentials.mock';
import { FilterMissionDto } from './dto/filter-mission.dto';
import { ScopeService } from '../auth/access/scope.service';
import { DeliveryService } from '../delivery/delivery.service';
import { LocationService } from '../location/location.service';
import { EventsService } from '../events/events.service';
import { MissionMailService } from '../common/mail/mission-mail.service';
import { Route } from './entities/route.entity';

const TZ = 'Indian/Antananarivo';

const buildVehicle = (overrides: Partial<Vehicle> = {}): Vehicle =>
  Object.assign(new Vehicle(), { id: 7, payload_capacity: 1000, cargo_volume: 10, ...overrides });

const buildMission = (overrides: Partial<Mission> = {}): Mission =>
  Object.assign(new Mission(), {
    id: 3, reference: 'MIS-1', driverId: 12, vehicleId: 7, vehicle: buildVehicle({ name: 'Isuzu NPR' }), date: '2026-12-03',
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
  let deliveryService: { create: jest.Mock; createRoute: jest.Mock; restoreAbandoned: jest.Mock; startNextDelivery: jest.Mock };
  let location: { getOdometer: jest.Mock; getPositions: jest.Mock };
  let events: { emit: jest.Mock };
  let missionMail: Record<'missionEvent' | 'incidentReported' | 'deliveryCompleted', jest.Mock>;
  let missions: {
    create: jest.Mock; save: jest.Mock; findOne: jest.Mock; findOneBy: jest.Mock; find: jest.Mock;
    update: jest.Mock; softDelete: jest.Mock; createQueryBuilder: jest.Mock; findAndCount: jest.Mock;
  };
  let deliveries: { existsBy: jest.Mock; findAndCount: jest.Mock; find: jest.Mock; findOne: jest.Mock; findOneBy: jest.Mock; update: jest.Mock; createQueryBuilder: jest.Mock };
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
    findOneBy: jest.Mock; delete: jest.Mock; softDelete: jest.Mock; decrement: jest.Mock;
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
      findOneBy: jest.fn().mockResolvedValue(null),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
      decrement: jest.fn().mockResolvedValue({ affected: 1 }),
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
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
    };
    deliveries = {
      existsBy: jest.fn().mockResolvedValue(false), findAndCount: jest.fn().mockResolvedValue([[], 0]), find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null), findOneBy: jest.fn().mockResolvedValue(null), update: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(),
    };
    validations = {
      existsBy: jest.fn().mockResolvedValue(false),
      create: jest.fn((data: Partial<MissionValidation>) => Object.assign(new MissionValidation(), data)),
      save: jest.fn(async (v: MissionValidation) => ({ ...v, id: 1 })),
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
    };
    referentials = referentialsServiceMock();
    location = { getOdometer: jest.fn().mockResolvedValue({ odometer: 12345.6 }), getPositions: jest.fn().mockResolvedValue(new Map()) };
    events = { emit: jest.fn() };
    missionMail = { missionEvent: jest.fn(), incidentReported: jest.fn(), deliveryCompleted: jest.fn() };
    deliveryService = {
      create: jest.fn().mockResolvedValue({}), createRoute: jest.fn().mockResolvedValue(undefined), restoreAbandoned: jest.fn().mockResolvedValue(new Map()),
      startNextDelivery: jest.fn().mockResolvedValue(undefined),
    };
    repositories = new Map<unknown, Record<string, jest.Mock>>([
      [DeliveryNote, { findBy: jest.fn(async () => state.notes), find: jest.fn(async () => state.notes), update: jest.fn().mockResolvedValue({ affected: 1 }) }],
      [Vehicle, { existsBy: jest.fn().mockResolvedValue(true), findOneBy: jest.fn(async () => buildMission().vehicle ?? null) }],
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
        // Visibilité : compte « all » (administration) ; les cas chauffeur / client sont testés en e2e (mission-scope)
        { provide: ScopeService, useValue: { getScope: jest.fn().mockResolvedValue({ type: 'all' }) } },
        { provide: DeliveryService, useValue: deliveryService },
        { provide: LocationService, useValue: location },
        { provide: EventsService, useValue: events },
        { provide: MissionMailService, useValue: missionMail },
      ],
    }).compile();

    service = module.get(MissionService);
  });

  describe('create', () => {
    // Départ à Analakely : bon 11 à ~1 km à l'est (même latitude), bon 12 à ~5 km au sud, bon 10 à ~15 km au nord-est
    const byDistanceNotes = () => [
      buildNote(10, 1, 1, { deliveryLatitude: -18.8, deliveryLongitude: 47.6 }),
      buildNote(11, 1, 1, { deliveryLatitude: -18.9, deliveryLongitude: 47.51 }),
      buildNote(12, 1, 1, { deliveryLatitude: -18.95, deliveryLongitude: 47.5 }),
    ];
    const departure = { departureLatitude: -18.9, departureLongitude: 47.5 };

    it('should rank the deliveries from the nearest to the farthest note from the departure', async () => {
      state.notes = byDistanceNotes();
      await service.create({ driverId: 12, vehicleId: 7, date: '2026-12-03', deliveryNoteIds: [10, 11, 12], ...departure });
      expect(deliveryService.create.mock.calls.map(([dto]) => (dto as { deliveryNoteId: number }).deliveryNoteId)).toEqual([11, 12, 10]);
    });

    it('should keep the selection order without departure point', async () => {
      state.notes = byDistanceNotes();
      await service.create({ driverId: 12, vehicleId: 7, date: '2026-12-03', deliveryNoteIds: [10, 11, 12] });
      expect(deliveryService.create.mock.calls.map(([dto]) => (dto as { deliveryNoteId: number }).deliveryNoteId)).toEqual([10, 11, 12]);
    });
    it('should create a planned mission with a reference and the local departure time', async () => {
      await service.create({ driverId: 12, vehicleId: 7, date: '2026-12-03', plannedDepartureTime: '08:30' }, 34);
      // Planificateur : destinataire des mails de suivi
      expect(missionMail.missionEvent).toHaveBeenCalledWith(3, 'created');
      expect(missions.save).toHaveBeenCalledWith(expect.objectContaining({
        createdBy: 34,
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

    it('should create one delivery per received note, with the customer only for the null contact fields', async () => {
      // Le bon 9 n'est pas « Reçu » : absent du résultat de la requête filtrée sur le statut, donc ignoré
      state.notes = [buildNote(10, 100, 1, { deliveryContact_Name: 'Rakoto', deliveryContact_Phone: null })];
      await service.create({ driverId: 12, vehicleId: 7, date: '2026-12-03', deliveryNoteIds: [9, 10] });

      expect(deliveryService.create).toHaveBeenCalledTimes(1);
      expect(deliveryService.create).toHaveBeenCalledWith({
        missionId: 3, deliveryNoteId: 10, customerId: 5, priority: 2,
        recipientName: 'Rakoto', recipientPhone: '034',
        recipientAddressLatitude: -18.9, recipientAddressLongitude: 47.5,
        Delivery_address: 'Analakely',
      });
      expect(repositories.get(DeliveryNote)?.update).toHaveBeenCalledWith(
        { id: 10 }, { status: refId(REFERENTIAL.DELIVERY_NOTE_STATUS, 'PLANNED') },
      );
    });

    it('should plan each note as soon as its delivery is created, even if a later delivery fails', async () => {
      state.notes = [buildNote(10, 100, 1), buildNote(11, 100, 1)];
      deliveryService.create.mockResolvedValueOnce({}).mockRejectedValueOnce(new NotFoundException('Customer 5 not found'));

      await expect(service.create({ driverId: 12, vehicleId: 7, date: '2026-12-03', deliveryNoteIds: [10, 11] }))
        .rejects.toBeInstanceOf(NotFoundException);

      const update = repositories.get(DeliveryNote)?.update;
      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledWith({ id: 10 }, { status: refId(REFERENTIAL.DELIVERY_NOTE_STATUS, 'PLANNED') });
    });

    it('should create nothing when the selected notes do not fit in the vehicle', async () => {
      state.notes = [buildNote(10, 999999, 1)];
      await expect(service.create({ driverId: 12, vehicleId: 7, date: '2026-12-03', deliveryNoteIds: [10] }))
        .rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(missions.save).not.toHaveBeenCalled();
      expect(deliveryService.create).not.toHaveBeenCalled();
    });

    it('should throw InternalServerErrorException when the PLANNED status is missing from the referentials', async () => {
      referentials.getValueId.mockRejectedValue(new InternalServerErrorException('missing'));
      await expect(service.create({ driverId: 12, vehicleId: 7, date: '2026-12-03' })).rejects.toBeInstanceOf(InternalServerErrorException);
    });
  });

  describe('getFleetLocations', () => {
    const fleetQueryBuilder = (rows: Mission[]) => {
      const qb: Record<string, jest.Mock> = {};
      for (const method of ['innerJoin', 'select', 'where', 'andWhere']) qb[method] = jest.fn().mockReturnValue(qb);
      qb.getMany = jest.fn().mockResolvedValue(rows);
      missions.createQueryBuilder.mockReturnValue(qb);
      return qb;
    };

    it('should return the GPS position of the vehicles of the missions on route, without the missions lacking a position', async () => {
      const qb = fleetQueryBuilder([
        buildMission({ id: 3, reference: 'MIS-3', vehicleId: 7, vehicle: buildVehicle({ name: 'Isuzu NPR ' }) }),
        buildMission({ id: 4, reference: 'MIS-4', vehicleId: 8, vehicle: buildVehicle({ id: 8, name: 'Canter' }) }),
      ]);
      const position = { lat: -18.9, lng: 47.5, speed: 40, angle: 90, trackedAt: '2026-12-10T08:00:00.000Z', locValid: true };
      location.getPositions.mockResolvedValue(new Map([['Isuzu NPR', position]]));

      await expect(service.getFleetLocations(34)).resolves.toEqual([
        { missionId: 3, reference: 'MIS-3', vehicleId: 7, name: 'Isuzu NPR ', ...position },
      ]);
      expect(qb.where).toHaveBeenCalledWith('m.statusId = :onRouteId', { onRouteId: refId(REFERENTIAL.MISSION_STATUS, 'ON_ROUTE') });
      expect(location.getPositions).toHaveBeenCalledWith(['Isuzu NPR ', 'Canter']);
    });

    it('should keep a customer to the missions carrying his deliveries, and not call M-Tec without mission on route', async () => {
      const qb = fleetQueryBuilder([]);
      // ScopeService fourni en valeur dans le module : mock lu sur le service
      (service as unknown as { scopeService: { getScope: jest.Mock } }).scopeService.getScope.mockResolvedValueOnce({ type: 'customer', customerId: 5 });

      await expect(service.getFleetLocations(34)).resolves.toEqual([]);
      expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('sd.customer_id = :scopeCustomerId'), { scopeCustomerId: 5 });
      expect(location.getPositions).not.toHaveBeenCalled();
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
      }), 34);

      expect(qb.andWhere).toHaveBeenCalledWith(expect.any(Brackets), { searchTerm: '%MIS%' });
      expect(qb.andWhere).toHaveBeenCalledWith('s.id = :statusId', { statusId: 2 });
      expect(qb.andWhere).toHaveBeenCalledWith('m.date >= :startDate', { startDate: '2026-12-01' });
      expect(qb.andWhere).toHaveBeenCalledWith('m.date <= :endDate', { endDate: '2026-12-31' });
      expect(qb.andWhere).toHaveBeenCalledWith('m.isClosed = :isClosed', { isClosed: false });
      expect(result.data[0].driver.user).not.toHaveProperty('password');
      expect(result.data[0].driver.user).not.toHaveProperty('otp_token');
    });
  });

  describe('getMissionsAssignToDriver', () => {
    // Requête des missions avec incident : renvoie les lignes brutes données
    const rawQueryBuilder = (rows: { missionId: string }[]) => {
      const qb: Record<string, jest.Mock> = {};
      for (const method of ['select', 'innerJoin', 'where']) qb[method] = jest.fn().mockReturnValue(qb);
      qb.getRawMany = jest.fn().mockResolvedValue(rows);
      return qb;
    };

    it('should find the missions of the driver linked to the connected account, with their deliveries in order', async () => {
      const mission = buildMission();
      missions.findAndCount.mockResolvedValueOnce([[mission], 1]);

      deliveries.createQueryBuilder.mockReturnValue(rawQueryBuilder([]));

      await expect(service.getMissionsAssignToDriver(34)).resolves.toEqual({ data: [{ ...mission, hasIncident: false }], count: 1 });
      expect(missions.findAndCount).toHaveBeenCalledWith(expect.objectContaining({
        where: { driver: { userId: 34 } },
        relations: expect.objectContaining({ vehicle: true, status: true, deliveries: true }),
        order: expect.objectContaining({ deliveries: { rank: 'ASC' } }),
      }));
    });

    it('should flag the missions having a delivery with an incident', async () => {
      missions.findAndCount.mockResolvedValueOnce([[buildMission({ id: 3 }), buildMission({ id: 4 })], 2]);
      const qb = rawQueryBuilder([{ missionId: '4' }]);
      deliveries.createQueryBuilder.mockReturnValue(qb);

      const { data } = await service.getMissionsAssignToDriver(34);

      expect(data.map((mission) => [mission.id, mission.hasIncident])).toEqual([[3, false], [4, true]]);
      expect(qb.where).toHaveBeenCalledWith(expect.any(String), { missionIds: [3, 4] });
    });

    it('should not query the incidents when the driver has no mission', async () => {
      await expect(service.getMissionsAssignToDriver(34)).resolves.toEqual({ data: [], count: 0 });
      expect(deliveries.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('findOne (estimations)', () => {
    const route = (deliveryId: number, distance: number, duration: number) =>
      Object.assign(new Route(), { deliveryId, distance, duration, delivery: Object.assign(new Delivery(), { id: deliveryId }) });

    it('should compute the estimations from the routes and the vehicle consumption, and save them', async () => {
      missions.findOne.mockResolvedValue(buildMission({
        routes: [route(21, 800, 120), route(22, 3000, 420)], vehicle: buildVehicle({ consommation: '12,5' }),
      }));
      // 800 + 3000 m, 120 + 420 s ; 3,8 km à 12,5 L/100 km = 0,475 L
      await expect(service.findOne(3)).resolves.toEqual(expect.objectContaining({ estimatedDistanceKm: 3.8, estimatedDurationMin: 9, estimatedFuelL: 0.5 }));
      expect(missions.update).toHaveBeenCalledWith(3, { estimatedDistanceKm: 3.8, estimatedDurationMin: 9, estimatedFuelL: 0.5 });
    });

    it('should leave the fuel at 0 without a readable consumption and not save unchanged estimations', async () => {
      missions.findOne.mockResolvedValue(buildMission({
        routes: [route(21, 800, 120)], vehicle: buildVehicle({ consommation: '' }),
        estimatedDistanceKm: 0.8, estimatedDurationMin: 2, estimatedFuelL: 0,
      }));
      await expect(service.findOne(3)).resolves.toEqual(expect.objectContaining({ estimatedFuelL: 0 }));
      expect(missions.update).not.toHaveBeenCalled();
    });

    it('should ignore the route of a deleted delivery', async () => {
      missions.findOne.mockResolvedValue(buildMission({
        routes: [route(21, 800, 120), Object.assign(new Route(), { deliveryId: 22, distance: 3000, duration: 420, delivery: null })],
        vehicle: buildVehicle({ consommation: '' }),
      }));
      const mission = await service.findOne(3);
      expect(mission.routes).toHaveLength(1);
      expect(mission.estimatedDistanceKm).toBe(0.8);
    });
  });

  describe('recalculateRoutes', () => {
    it('should delete the legs of the mission and chain them again in the order of the ranks', async () => {
      const first = Object.assign(new Delivery(), { id: 21, rank: 1 });
      const second = Object.assign(new Delivery(), { id: 22, rank: 2 });
      deliveries.find.mockResolvedValue([first, second]);
      deliveryService.createRoute.mockRejectedValueOnce(new Error('ECONNREFUSED'));   // échec journalisé, la suite continue

      await service.recalculateRoutes(3);

      expect(manager.delete).toHaveBeenCalledWith(Route, { missionId: 3 });
      expect(deliveries.find).toHaveBeenCalledWith({ where: { missionId: 3 }, order: { rank: 'ASC' } });
      expect(deliveryService.createRoute).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 3 }), first);
      expect(deliveryService.createRoute).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 3 }), second);
      expect(missions.findOne).toHaveBeenCalled();
    });

    it('should refuse a closed mission (409)', async () => {
      missions.findOneBy.mockResolvedValue(buildMission({ isClosed: true }));
      await expect(service.recalculateRoutes(3)).rejects.toBeInstanceOf(ConflictException);
      expect(manager.delete).not.toHaveBeenCalled();
    });
  });

  describe('abandonDelivery', () => {
    it('should set the delivery note back to received, remove the delivery and its leg, shift the ranks and chain the next leg', async () => {
      manager.findOneBy
        .mockResolvedValueOnce(Object.assign(new Delivery(), { id: 21, missionId: 3, rank: 2, deliveryNoteId: 41, isClosed: false }))
        .mockResolvedValueOnce(Object.assign(new Delivery(), { id: 22, missionId: 3, rank: 3 }));

      await service.abandonDelivery(3, 21);

      expect(manager.update).toHaveBeenCalledWith(DeliveryNote, { id: 41 }, { status: refId(REFERENTIAL.DELIVERY_NOTE_STATUS, 'RECEIVED') });
      expect(manager.delete).toHaveBeenCalledWith(Route, { deliveryId: In([21, 22]) });
      expect(manager.softDelete).toHaveBeenCalledWith(Delivery, 21);
      expect(manager.decrement).toHaveBeenCalledWith(Delivery, { missionId: 3, rank: MoreThan(2) }, 'rank', 1);
      expect(manager.update).toHaveBeenCalledWith(Mission, 3, expect.objectContaining({ totalWeightKg: expect.any(Number) }));
      // La suivante prend le rang 2 : son tronçon repart de la livraison de rang 1 (ou du départ)
      expect(deliveryService.createRoute).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }), expect.objectContaining({ id: 22, rank: 2 }));
    });

    it('should not chain any leg when the last delivery is abandoned', async () => {
      manager.findOneBy.mockResolvedValueOnce(Object.assign(new Delivery(), { id: 21, missionId: 3, rank: 2, deliveryNoteId: null, isClosed: false }));
      await service.abandonDelivery(3, 21);
      expect(manager.delete).toHaveBeenCalledWith(Route, { deliveryId: In([21]) });
      expect(manager.update).not.toHaveBeenCalledWith(DeliveryNote, expect.anything(), expect.anything());
      expect(deliveryService.createRoute).not.toHaveBeenCalled();
    });

    it('should refuse a delivery that is not in the mission (404) or closed (409)', async () => {
      await expect(service.abandonDelivery(3, 99)).rejects.toBeInstanceOf(NotFoundException);
      manager.findOneBy.mockResolvedValueOnce(Object.assign(new Delivery(), { id: 21, missionId: 3, rank: 1, isClosed: true }));
      await expect(service.abandonDelivery(3, 21)).rejects.toBeInstanceOf(ConflictException);
      expect(manager.softDelete).not.toHaveBeenCalled();
    });
  });

  describe('reorderDeliveries', () => {
    const delivery = (id: number, rank: number, isClosed = false) => Object.assign(new Delivery(), { id, missionId: 3, rank, isClosed });

    it('should save the new ranks and recalculate the routes', async () => {
      state.inMission = [delivery(21, 1), delivery(22, 2), delivery(23, 3)];
      const recalculate = jest.spyOn(service, 'recalculateRoutes').mockResolvedValue(buildMission());
      await service.reorderDeliveries(3, [23, 21, 22]);
      expect(manager.update.mock.calls).toEqual([[Delivery, 21, { rank: 2 }], [Delivery, 22, { rank: 3 }], [Delivery, 23, { rank: 1 }]]);
      expect(recalculate).toHaveBeenCalledWith(3);
    });

    it('should refuse a list that is not exactly the deliveries of the mission (400)', async () => {
      state.inMission = [delivery(21, 1), delivery(22, 2)];
      await expect(service.reorderDeliveries(3, [21, 99])).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.reorderDeliveries(3, [21])).rejects.toBeInstanceOf(BadRequestException);
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('should refuse to move a delivered delivery (409)', async () => {
      state.inMission = [delivery(21, 1, true), delivery(22, 2)];
      await expect(service.reorderDeliveries(3, [22, 21])).rejects.toBeInstanceOf(ConflictException);
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('should refuse to reorder a closed mission (409)', async () => {
      state.mission = buildMission({ isClosed: true });
      await expect(service.reorderDeliveries(3, [21])).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('cancelDelivery / resumeDelivery', () => {
    const CANCELLED = refId(REFERENTIAL.DELIVERY_STATUS, DELIVERY_STATUS_CODE.CANCELLED);
    const PLANNED = refId(REFERENTIAL.DELIVERY_STATUS, DELIVERY_STATUS_CODE.PLANNED);
    const delivery = (overrides: Partial<Delivery> = {}) =>
      Object.assign(new Delivery(), { id: 21, missionId: 3, isClosed: false, status: PLANNED, mission: buildMission(), ...overrides });

    it('should set the cancelled status', async () => {
      deliveries.findOne.mockResolvedValue(delivery());
      await service.cancelDelivery(21);
      expect(deliveries.update).toHaveBeenCalledWith(21, { status: CANCELLED });
    });

    it('should set the planned status back when resuming a cancelled delivery', async () => {
      deliveries.findOne.mockResolvedValue(delivery({ status: CANCELLED }));
      await service.resumeDelivery(21);
      expect(deliveries.update).toHaveBeenCalledWith(21, { status: PLANNED });
    });

    it('should return 404 when the delivery does not exist', async () => {
      await expect(service.cancelDelivery(21)).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each([
      ['a delivered delivery', delivery({ isClosed: true })],
      ['a delivery of a closed mission', delivery({ mission: buildMission({ isClosed: true }) })],
      ['an already cancelled delivery', delivery({ status: CANCELLED })],
    ])('should refuse to cancel %s', async (_label, found) => {
      deliveries.findOne.mockResolvedValue(found);
      await expect(service.cancelDelivery(21)).rejects.toBeInstanceOf(ConflictException);
      expect(deliveries.update).not.toHaveBeenCalled();
    });

    it('should refuse to resume a delivery that is not cancelled', async () => {
      deliveries.findOne.mockResolvedValue(delivery());
      await expect(service.resumeDelivery(21)).rejects.toBeInstanceOf(ConflictException);
      expect(deliveries.update).not.toHaveBeenCalled();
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

    it('should update the departure and return points and recompute only the first leg', async () => {
      missions.findOneBy.mockResolvedValue(buildMission({ departureLatitude: -18.9, departureLongitude: 47.5, returnLatitude: -18.9, returnLongitude: 47.5 }));
      const first = Object.assign(new Delivery(), { id: 21, rank: 1 });
      deliveries.find.mockResolvedValue([first]);
      deliveryService.createRoute.mockRejectedValueOnce(new Error('ECONNREFUSED'));   // échec journalisé, la modification reste enregistrée

      await service.update(3, { departureLatitude: -18.8, departureLongitude: 47.4, returnLatitude: -18.7, returnLongitude: 47.3 });

      expect(missions.save).toHaveBeenCalledWith(expect.objectContaining({
        departureLatitude: -18.8, departureLongitude: 47.4, returnLatitude: -18.7, returnLongitude: 47.3,
      }));
      expect(deliveries.find).toHaveBeenCalledWith({ where: { missionId: 3 }, order: { rank: 'ASC' }, take: 1 });
      expect(manager.delete).toHaveBeenCalledWith(Route, { deliveryId: 21 });
      expect(deliveryService.createRoute).toHaveBeenCalledWith(expect.objectContaining({ id: 3, departureLatitude: -18.8 }), first);
    });

    it('should not recompute any leg when only the return point changes', async () => {
      await service.update(3, { returnLatitude: -18.7, returnLongitude: 47.3 });
      expect(missions.save).toHaveBeenCalledWith(expect.objectContaining({ returnLatitude: -18.7, returnLongitude: 47.3 }));
      expect(manager.delete).not.toHaveBeenCalled();
      expect(deliveryService.createRoute).not.toHaveBeenCalled();
    });

    it('should refuse a latitude without its longitude (400)', async () => {
      await expect(service.update(3, { departureLatitude: -18.8 })).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.update(3, { returnLongitude: 47.3 })).rejects.toBeInstanceOf(BadRequestException);
      expect(missions.save).not.toHaveBeenCalled();
    });

    it('should refuse to move a point once the departure / return is recorded (409), but accept the same values', async () => {
      const recorded = { departureTime: new Date(), departureLatitude: -18.9, departureLongitude: 47.5, returnTime: new Date(), returnLatitude: -18.9, returnLongitude: 47.5 };
      missions.findOneBy.mockResolvedValue(buildMission(recorded));

      await expect(service.update(3, { departureLatitude: -18.8, departureLongitude: 47.5 })).rejects.toBeInstanceOf(ConflictException);
      await expect(service.update(3, { returnLatitude: -18.9, returnLongitude: 47.4 })).rejects.toBeInstanceOf(ConflictException);
      expect(missions.save).not.toHaveBeenCalled();

      await service.update(3, { departureLatitude: -18.9, departureLongitude: 47.5, observation: 'ok' });
      expect(missions.save).toHaveBeenCalledWith(expect.objectContaining({ observation: 'ok', departureLatitude: -18.9 }));
      expect(deliveryService.createRoute).not.toHaveBeenCalled();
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
    it('should add the new notes after the last rank, from the nearest to the farthest from the departure', async () => {
      state.mission = buildMission({ departureLatitude: -18.9, departureLongitude: 47.5 });
      state.notes = [
        buildNote(10, 1, 1, { deliveryLatitude: -18.8, deliveryLongitude: 47.6 }),
        buildNote(11, 1, 1, { deliveryLatitude: -18.9, deliveryLongitude: 47.51 }),
      ];

      await service.addDeliveryNote(3, [10, 11]);

      expect(manager.save).toHaveBeenCalledWith(Delivery, [
        expect.objectContaining({ deliveryNoteId: 11, rank: 3 }),
        expect.objectContaining({ deliveryNoteId: 10, rank: 4 }),
      ]);
    });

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
      // Itinéraire, rangs et estimations de chaque livraison ajoutée, après la transaction
      expect(deliveryService.createRoute).toHaveBeenCalledTimes(2);
      expect(deliveryService.createRoute).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }), expect.objectContaining({ deliveryNoteId: 42 }));
    });

    it('should reuse the abandoned delivery of a delivery note planned again (same id and reference)', async () => {
      state.notes = [buildNote(41, 300, 2)];
      deliveryService.restoreAbandoned.mockResolvedValue(new Map([[41, 15]]));

      await service.addDeliveryNote(3, [41]);

      expect(deliveryService.restoreAbandoned).toHaveBeenCalledWith(manager, [41]);
      expect(manager.save).toHaveBeenCalledWith(Delivery, [expect.objectContaining({ id: 15, deliveryNoteId: 41, rank: 3, missionId: 3 })]);
      expect(manager.save).toHaveBeenCalledWith(Delivery, [expect.not.objectContaining({ reference: expect.anything() })]);
    });

    it('should refuse everything with 422 and list the notes that still fit', async () => {
      // Véhicule 1000 kg / 10 m³, déjà 600 kg : reste 400 kg
      state.inMission = [loaded(600, 2)];
      state.notes = [buildNote(41, 300, 1), buildNote(42, 200, 1), buildNote(43, 50, 1)];

      const error = await service.addDeliveryNote(3, [41, 42, 43]).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(deliveryService.createRoute).not.toHaveBeenCalled();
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
    it('should set the closed status on closure validation of a mission closed by the driver', async () => {
      missions.findOneBy.mockResolvedValue(buildMission({ isClosed: true }));
      await service.validationMission(3, 34, 'closure');
      expect(manager.save).toHaveBeenCalledWith(MissionValidation, expect.objectContaining({ missionId: 3, type: 'closure', validatedBy: 34 }));
      expect(manager.update).toHaveBeenCalledWith(Mission, 3, { statusId: refId(REFERENTIAL.MISSION_STATUS, 'CLOSED') });
      // Chauffeur et véhicule de nouveau disponibles
      expect(manager.update).toHaveBeenCalledWith(Driver, 12, { statusId: refId(REFERENTIAL.DRIVER_STATUS, 'AVAILABLE') });
      expect(manager.update).toHaveBeenCalledWith(Vehicle, 7, { statusId: refId(REFERENTIAL.VEHICLE_STATUS, 'AVAILABLE') });
    });

    it('should refuse the closure validation before the driver closure or when already validated', async () => {
      await expect(service.validationMission(3, 34, 'closure')).rejects.toBeInstanceOf(ConflictException);
      missions.findOneBy.mockResolvedValue(buildMission({ isClosed: true, statusId: refId(REFERENTIAL.MISSION_STATUS, 'CLOSED') }));
      await expect(service.validationMission(3, 34, 'closure')).rejects.toBeInstanceOf(ConflictException);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('should not close the mission on plan validation', async () => {
      await service.validationMission(3, 34, 'delivery_plan');
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('should refuse a second validation of the same type on the same day', async () => {
      validations.existsBy.mockResolvedValue(true);
      await expect(service.validationMission(3, 34, 'delivery_plan')).rejects.toBeInstanceOf(ConflictException);
    });

    it('should emit mission.validated after the transaction, with the distinct customers of the mission', async () => {
      deliveries.find.mockResolvedValue([
        Object.assign(new Delivery(), { customerId: 5 }), Object.assign(new Delivery(), { customerId: 8 }),
        Object.assign(new Delivery(), { customerId: 5 }), Object.assign(new Delivery(), { customerId: null }),
      ]);
      await service.validationMission(3, 34, 'delivery_plan');
      expect(events.emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'mission.validated', missionId: 3, driverId: 12, customerIds: [5, 8] }));
      expect(manager.save.mock.invocationCallOrder[0]).toBeLessThan(events.emit.mock.invocationCallOrder[0]);
    });

    it('should emit nothing when the validation is refused or the transaction fails', async () => {
      validations.existsBy.mockResolvedValueOnce(true);
      await expect(service.validationMission(3, 34, 'delivery_plan')).rejects.toBeInstanceOf(ConflictException);
      manager.save.mockRejectedValueOnce(new Error('db down'));
      await expect(service.validationMission(3, 34, 'delivery_plan')).rejects.toThrow('db down');
      expect(events.emit).not.toHaveBeenCalled();
    });

    it('should not fail the validation when the event cannot be emitted', async () => {
      events.emit.mockImplementationOnce(() => { throw new Error('bus down'); });
      await expect(service.validationMission(3, 34, 'delivery_plan')).resolves.toBeDefined();
    });

    it('should refuse to validate the plan of a closed mission', async () => {
      missions.findOneBy.mockResolvedValue(buildMission({ isClosed: true }));
      await expect(service.validationMission(3, 34, 'delivery_plan')).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('real-time mission.updated', () => {
    const own = (overrides: Partial<Mission> = {}) => buildMission({ driver: { id: 12, userId: 34 } as Mission['driver'], ...overrides });
    const updated = expect.objectContaining({ type: 'mission.updated', missionId: 3, driverId: 12 });

    it('should emit after the acceptance, and nothing on a refused one', async () => {
      missions.findOne.mockResolvedValueOnce(own());
      await service.acceptMission(3, 34);
      expect(events.emit).toHaveBeenCalledWith(updated);
      expect(missions.update.mock.invocationCallOrder[0]).toBeLessThan(events.emit.mock.invocationCallOrder[0]);

      events.emit.mockClear();
      missions.findOne.mockResolvedValueOnce(own({ isAccepted: true }));
      await expect(service.acceptMission(3, 34)).rejects.toBeInstanceOf(ConflictException);
      expect(events.emit).not.toHaveBeenCalled();
    });

    it('should emit after the departure and after the closure by the driver', async () => {
      validations.existsBy.mockResolvedValue(true);
      missions.findOne.mockResolvedValueOnce(own({ departureTime: null, returnTime: null }));
      await service.eventMission('departure', 3, { occurredAt: new Date(Date.now() - 600_000).toISOString(), latitude: -18.9, longitude: 47.5 }, 34);
      expect(events.emit).toHaveBeenCalledWith(updated);
      expect(missionMail.missionEvent).toHaveBeenCalledWith(3, 'departure');

      events.emit.mockClear();
      missions.findOne.mockResolvedValueOnce(own({ departureTime: new Date(), returnTime: new Date() }));
      deliveries.find.mockResolvedValueOnce([{ id: 1, status: refId(REFERENTIAL.DELIVERY_STATUS, 'SUCCEEDED') }]);
      await service.closeMission(3, 34);
      expect(events.emit).toHaveBeenCalledWith(updated);
    });

    it('should emit nothing when the departure transaction fails', async () => {
      validations.existsBy.mockResolvedValue(true);
      missions.findOne.mockResolvedValueOnce(own({ departureTime: null, returnTime: null }));
      manager.update.mockRejectedValueOnce(new Error('db down'));
      await expect(service.eventMission('departure', 3, { occurredAt: new Date().toISOString(), latitude: -18.9, longitude: 47.5 }, 34))
        .rejects.toThrow('db down');
      expect(events.emit).not.toHaveBeenCalled();
    });
  });

  describe('closeMission', () => {
    const returned = (overrides: Partial<Mission> = {}) =>
      buildMission({ driver: { id: 12, userId: 34 } as Mission['driver'], departureTime: new Date(), returnTime: new Date(), ...overrides });

    it('should close the mission of the driver once returned and every delivery finished', async () => {
      missions.findOne.mockResolvedValueOnce(returned());
      deliveries.find.mockResolvedValueOnce([
        { id: 1, status: refId(REFERENTIAL.DELIVERY_STATUS, 'SUCCEEDED') },
        { id: 2, status: refId(REFERENTIAL.DELIVERY_STATUS, 'ANNULEE') },
      ]);
      await service.closeMission(3, 34);
      expect(missions.update).toHaveBeenCalledWith(3, { isClosed: true, closedAt: expect.any(Date) });
    });

    it.each([
      ['another user closes it', {}, 99, ForbiddenException],
      ['the mission is already closed', { isClosed: true }, 34, ConflictException],
      ['the return is not recorded', { returnTime: null }, 34, BadRequestException],
    ] as const)('should fail when %s', async (_label, overrides, userId, error) => {
      missions.findOne.mockResolvedValueOnce(returned(overrides));
      await expect(service.closeMission(3, userId)).rejects.toBeInstanceOf(error);
      expect(missions.update).not.toHaveBeenCalled();
    });

    it('should refuse while a delivery is neither succeeded nor cancelled', async () => {
      missions.findOne.mockResolvedValueOnce(returned());
      deliveries.find.mockResolvedValueOnce([{ id: 2, status: refId(REFERENTIAL.DELIVERY_STATUS, 'PLANNED') }]);
      await expect(service.closeMission(3, 34)).rejects.toThrow(/1 livraison/);
      expect(missions.update).not.toHaveBeenCalled();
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

    // Planning validé (validation delivery_plan) : condition du départ
    beforeEach(() => validations.existsBy.mockResolvedValue(true));

    it('should refuse the departure while the delivery plan is not validated (409)', async () => {
      validations.existsBy.mockResolvedValue(false);
      missions.findOne.mockResolvedValueOnce(ownMission());

      await expect(service.eventMission('departure', 3, event(), 34)).rejects.toThrow(
        new ConflictException("La mission MIS-1 ne peut pas démarrer tant que son planning n'est pas validé"),
      );
      expect(validations.existsBy).toHaveBeenCalledWith({ missionId: 3, type: 'delivery_plan' });
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('should record the departure and put the mission on route', async () => {
      missions.findOne.mockResolvedValueOnce(ownMission());
      const dto = event();

      await service.eventMission('departure', 3, dto, 34);

      expect(manager.update).toHaveBeenCalledWith(Mission, 3, expect.objectContaining({
        departureTime: new Date(dto.occurredAt), departureLatitude: -18.9086, departureLongitude: 47.5255,
        statusId: MISSION_STATUS('ON_ROUTE'), departureMileageKm: 12345.6,
      }));
      expect(location.getOdometer).toHaveBeenCalledWith('Isuzu NPR');
      // Chauffeur et véhicule « en mission »
      expect(manager.update).toHaveBeenCalledWith(Driver, 12, { statusId: refId(REFERENTIAL.DRIVER_STATUS, 'ON_MISSION') });
      expect(manager.update).toHaveBeenCalledWith(Vehicle, 7, { statusId: refId(REFERENTIAL.VEHICLE_STATUS, 'ON_MISSION') });
      // Première livraison « en cours »
      expect(deliveryService.startNextDelivery).toHaveBeenCalledWith(3, 0);
    });

    it('should record the return after the departure and mark the mission delivered', async () => {
      const departureTime = new Date(Date.now() - 3600_000);
      missions.findOne.mockResolvedValueOnce(ownMission({ departureTime, statusId: MISSION_STATUS('ON_ROUTE') }));
      const dto = event();

      await service.eventMission('return', 3, dto, 34);

      expect(manager.update).toHaveBeenCalledWith(Mission, 3, expect.objectContaining({
        departureTime, returnTime: new Date(dto.occurredAt), returnLatitude: -18.9086, statusId: MISSION_STATUS('DELIVERED'), returnMileageKm: 12345.6,
      }));
    });

    it('should refuse the return while a delivery is neither succeeded nor cancelled', async () => {
      missions.findOne.mockResolvedValueOnce(ownMission({ departureTime: new Date(Date.now() - 3600_000) }));
      deliveries.find.mockResolvedValueOnce([
        { id: 1, status: refId(REFERENTIAL.DELIVERY_STATUS, 'SUCCEEDED') },
        { id: 2, status: refId(REFERENTIAL.DELIVERY_STATUS, 'IN_PROGRESS') },
      ]);

      await expect(service.eventMission('return', 3, event(), 34)).rejects.toThrow(/1 livraison/);
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('should accept the return when every delivery is succeeded or cancelled', async () => {
      missions.findOne.mockResolvedValueOnce(ownMission({ departureTime: new Date(Date.now() - 3600_000) }));
      deliveries.find.mockResolvedValueOnce([
        { id: 1, status: refId(REFERENTIAL.DELIVERY_STATUS, 'SUCCEEDED') },
        { id: 2, status: refId(REFERENTIAL.DELIVERY_STATUS, 'ANNULEE') },
      ]);

      await service.eventMission('return', 3, event(), 34);
      expect(manager.update).toHaveBeenCalled();
      expect(missionMail.missionEvent).toHaveBeenCalledWith(3, 'return');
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
      expect(manager.update).not.toHaveBeenCalled();
    });

    it.each([
      ['M-Tec fails', () => location.getOdometer.mockRejectedValueOnce(new Error('External service error'))],
      ['the odometer is not found', () => location.getOdometer.mockResolvedValueOnce({ odometer: 'notfound' })],
    ])('should still record the departure without mileage when %s', async (_label, setup) => {
      setup();
      missions.findOne.mockResolvedValueOnce(ownMission());
      await service.eventMission('departure', 3, event(), 34);
      expect(manager.update).toHaveBeenCalledWith(Mission, 3, expect.objectContaining({ departureMileageKm: null, statusId: MISSION_STATUS('ON_ROUTE') }));
    });

    it('should refuse a time in the future and a return before the departure', async () => {
      missions.findOne.mockResolvedValueOnce(ownMission());
      await expect(service.eventMission('departure', 3, event(-30), 34)).rejects.toBeInstanceOf(BadRequestException);

      missions.findOne.mockResolvedValueOnce(ownMission({ departureTime: new Date() }));
      await expect(service.eventMission('return', 3, event(60), 34)).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
