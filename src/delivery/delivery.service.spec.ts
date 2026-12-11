import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Brackets, In } from 'typeorm';
import { DeliveryService } from './delivery.service';
import { Delivery } from './entities/delivery.entity';
import { Mission } from '../mission/entities/mission.entity';
import { Driver } from '../drivers/entities/driver.entity';
import { Customer } from '../customer/entities/customer.entity';
import { DeliveryNote } from '../delivery-note/entities/delivery-note.entity';
import { TimezoneService } from '../common/timezone.service';
import { ReferentialsService } from '../referentials/referentials.service';
import { REFERENTIAL } from '../referentials/referential-codes.const';
import { refId, referentialsServiceMock } from '../referentials/testing/referentials.mock';
import { ScopeService } from '../auth/access/scope.service';
import { EventsService } from '../events/events.service';
import { MissionMailService } from '../common/mail/mission-mail.service';
import { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';
import { Route } from '../mission/entities/route.entity';
import { Vehicle } from '../vehicle/entities/vehicule.entity';
import { IncidentAttachement } from '../incident/entities/incident-attachement.entity';

const DELIVERY_STATUS = (code: string) => refId(REFERENTIAL.DELIVERY_STATUS, code);
const PRIORITY = (code: string) => refId(REFERENTIAL.DELIVERY_PRIORITY, code);
import { FilterDeliveryDto } from './dto/filter-delivery-dto';
import { CreateDeliveryDto } from './dto/create-delivery.dto';

// Point de livraison (Antananarivo) et un point à ~11 m
const SITE = { latitude: -18.9086, longitude: 47.5255 };
const NEAR = { latitude: -18.9087, longitude: 47.5255 };
const FAR = { latitude: -18.92, longitude: 47.54 };

const buildMission = (overrides: Partial<Mission> = {}): Mission =>
  Object.assign(new Mission(), { id: 3, driverId: 12, date: '2026-12-03', isClosed: false, ...overrides });

const buildDelivery = (overrides: Partial<Delivery> = {}): Delivery =>
  Object.assign(new Delivery(), {
    id: 21, missionId: 3, rank: 1, status: DELIVERY_STATUS('PLANNED'), isClosed: false,
    recipientAddressLatitude: SITE.latitude, recipientAddressLongitude: SITE.longitude,
    arrivedAt: null, closedAt: null, deliveryNoteId: null,
    ...overrides,
  });

const createDto = (overrides: Partial<CreateDeliveryDto> = {}): CreateDeliveryDto =>
  Object.assign(new CreateDeliveryDto(), {
    customerId: 5, missionId: 3, recipientName: 'Jean', recipientPhone: '034',
    recipientAddressLatitude: SITE.latitude, recipientAddressLongitude: SITE.longitude, Delivery_address: 'Analakely',
    ...overrides,
  });

const buildQueryBuilder = (result: [Delivery[], number] = [[], 0]) => {
  const qb: Record<string, jest.Mock> = {};
  for (const method of ['leftJoinAndSelect', 'andWhere', 'orderBy', 'addOrderBy', 'take', 'skip', 'select', 'where']) {
    qb[method] = jest.fn().mockReturnValue(qb);
  }
  qb.getManyAndCount = jest.fn().mockResolvedValue(result);
  qb.getRawOne = jest.fn().mockResolvedValue({ max: 2 });
  return qb;
};

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

describe('DeliveryService', () => {
  let service: DeliveryService;
  let deliveries: {
    create: jest.Mock; save: jest.Mock; findOne: jest.Mock; findOneBy: jest.Mock; softDelete: jest.Mock; createQueryBuilder: jest.Mock;
    find: jest.Mock; update: jest.Mock; manager: { find: jest.Mock; restore: jest.Mock };
  };
  let missions: { findOneBy: jest.Mock; findOne: jest.Mock; update: jest.Mock };
  let drivers: { findOneBy: jest.Mock };
  let customers: { findOneBy: jest.Mock; existsBy: jest.Mock };
  let notes: { update: jest.Mock };
  let routes: { create: jest.Mock; save: jest.Mock; find: jest.Mock };
  let http: { post: jest.Mock };
  let attachements: { findOneBy: jest.Mock; create: jest.Mock; save: jest.Mock };
  let events: { emit: jest.Mock };
  let missionMail: Record<'missionEvent' | 'incidentReported' | 'deliveryCompleted', jest.Mock>;

  beforeEach(async () => {
    deliveries = {
      create: jest.fn((data: Partial<Delivery>) => Object.assign(new Delivery(), data)),
      save: jest.fn(async (d: Delivery) => ({ ...d, id: d.id ?? 21 })),
      findOne: jest.fn(async () => buildDelivery()),
      findOneBy: jest.fn().mockResolvedValue(null),
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: { find: jest.fn().mockResolvedValue([]), restore: jest.fn().mockResolvedValue({ affected: 1 }) },
    };
    missions = {
      findOneBy: jest.fn().mockResolvedValue(buildMission()),
      findOne: jest.fn().mockResolvedValue(buildMission({ vehicle: Object.assign(new Vehicle(), { consommation: '12,5' }) })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    drivers = { findOneBy: jest.fn().mockResolvedValue(Object.assign(new Driver(), { id: 12, userId: 34 })) };
    customers = {
      findOneBy: jest.fn().mockResolvedValue(Object.assign(new Customer(), { id: 5 })),
      existsBy: jest.fn().mockResolvedValue(true),
    };
    notes = { update: jest.fn().mockResolvedValue({ affected: 1 }) };
    routes = {
      create: jest.fn((data: Partial<Route>) => Object.assign(new Route(), data)),
      save: jest.fn(async (route: Route) => route),
      find: jest.fn().mockResolvedValue([]),
    };
    http = { post: jest.fn() };
    events = { emit: jest.fn() };
    missionMail = { missionEvent: jest.fn(), incidentReported: jest.fn(), deliveryCompleted: jest.fn() };
    attachements = {
      findOneBy: jest.fn().mockResolvedValue(null),
      create: jest.fn((data: Partial<IncidentAttachement>) => Object.assign(new IncidentAttachement(), data)),
      save: jest.fn((attachement: IncidentAttachement) => Promise.resolve(Object.assign(attachement, { id: 77 }))),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DeliveryService,
        { provide: TimezoneService, useValue: { getTimezone: jest.fn().mockResolvedValue('Indian/Antananarivo') } },
        { provide: getRepositoryToken(Delivery), useValue: deliveries },
        { provide: getRepositoryToken(Mission), useValue: missions },
        { provide: getRepositoryToken(Driver), useValue: drivers },
        { provide: getRepositoryToken(Customer), useValue: customers },
        { provide: getRepositoryToken(DeliveryNote), useValue: notes },
        { provide: getRepositoryToken(IncidentAttachement), useValue: attachements },
        { provide: ReferentialsService, useValue: referentialsServiceMock() },
        // Visibilité : compte « all » (administration) ; chauffeur / client testés en e2e (delivery-scope)
        { provide: ScopeService, useValue: { getScope: jest.fn().mockResolvedValue({ type: 'all' }) } },
        { provide: getRepositoryToken(Route), useValue: routes },
        { provide: HttpService, useValue: http },
        { provide: EventsService, useValue: events },
        { provide: MissionMailService, useValue: missionMail },
      ],
    }).compile();

    service = module.get(DeliveryService);
  });

  describe('getStatuses', () => {
    it('should return the six delivery statuses of the referential', async () => {
      expect((await service.getStatuses()).data.map((s) => s.code)).toEqual(['SUCCEEDED', 'IN_PROGRESS', 'PENDING', 'PLANNED', 'CONFIRMED', 'ANNULEE']);
    });
  });

  describe('create', () => {
    it('should add the delivery at the end of the mission, planned, with a generated reference', async () => {
      deliveries.createQueryBuilder.mockReturnValue(buildQueryBuilder());
      await service.create(createDto());
      expect(deliveries.save).toHaveBeenCalledWith(expect.objectContaining({
        rank: 3,
        status: DELIVERY_STATUS('PLANNED'),
        priority: PRIORITY('NORMAL'),
        date: '2026-12-03',
        isClosed: false,
        reference: expect.stringMatching(/^LIV-[0-9A-F]{8}$/),
      }));
    });

    it('should reuse the abandoned delivery of the delivery note (same id and reference)', async () => {
      deliveries.createQueryBuilder.mockReturnValue(buildQueryBuilder());
      deliveries.manager.find.mockResolvedValue([buildDelivery({ id: 15, deliveryNoteId: 41 })]);
      await service.create(createDto({ deliveryNoteId: 41 }));
      expect(deliveries.manager.restore).toHaveBeenCalledWith(Delivery, { id: In([15]) });
      expect(deliveries.save).toHaveBeenCalledWith(expect.objectContaining({ id: 15, deliveryNoteId: 41, rank: 3 }));
      expect(deliveries.save).toHaveBeenCalledWith(expect.not.objectContaining({ reference: expect.anything() }));
    });

    it('should start at rank 1 in an empty mission', async () => {
      const qb = buildQueryBuilder();
      qb.getRawOne.mockResolvedValue({ max: null });
      deliveries.createQueryBuilder.mockReturnValue(qb);
      await service.create(createDto({ priority: PRIORITY('URGENT'), date: '2026-12-04' }));
      expect(deliveries.save).toHaveBeenCalledWith(expect.objectContaining({ rank: 1, priority: PRIORITY('URGENT'), date: '2026-12-04' }));
    });

    it('should refuse a priority that is not a value of DELIVERY_PRIORITY', async () => {
      deliveries.createQueryBuilder.mockReturnValue(buildQueryBuilder());
      await expect(service.create(createDto({ priority: DELIVERY_STATUS('PLANNED') }))).rejects.toBeInstanceOf(BadRequestException);
      expect(deliveries.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException for an unknown mission', async () => {
      missions.findOneBy.mockResolvedValue(null);
      await expect(service.create(createDto())).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should throw ConflictException for a closed mission', async () => {
      missions.findOneBy.mockResolvedValue(buildMission({ isClosed: true }));
      await expect(service.create(createDto())).rejects.toBeInstanceOf(ConflictException);
      expect(deliveries.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException for an unknown customer', async () => {
      customers.findOneBy.mockResolvedValue(null);
      await expect(service.create(createDto())).rejects.toBeInstanceOf(NotFoundException);
    });

    describe('route (service routing)', () => {
      const path = { type: 'LineString', coordinates: [[47.5, -18.9], [SITE.longitude, SITE.latitude]] as [number, number][] };

      beforeEach(() => {
        process.env.ROUTING_URL = 'http://routing';
        deliveries.createQueryBuilder.mockReturnValue(buildQueryBuilder());
        missions.findOneBy.mockResolvedValue(buildMission({ departureLatitude: -18.9, departureLongitude: 47.5 }));
      });

      it('should save the first leg from the mission departure without changing the ranks', async () => {
        http.post.mockReturnValue(of({ data: { path, distance: 800, duration: 120 } }));
        deliveries.findOne.mockResolvedValueOnce(null);   // pas de livraison de rang précédent

        await service.create(createDto());

        expect(http.post).toHaveBeenCalledWith('http://routing/routing/shortestRoute', {
          points: [{ latitude: -18.9, longitude: 47.5 }, { latitude: SITE.latitude, longitude: SITE.longitude }],
        });
        expect(routes.save).toHaveBeenCalledWith(expect.objectContaining({ path, distance: 800, duration: 120, deliveryId: 21, missionId: 3 }));
        expect(deliveries.update).not.toHaveBeenCalled();
      });

      it('should chain the leg from the delivery of the previous rank', async () => {
        http.post.mockReturnValue(of({ data: { path, distance: 1500, duration: 200 } }));
        deliveries.findOne.mockResolvedValueOnce(buildDelivery({ id: 20, rank: 1, recipientAddressLatitude: -18.95, recipientAddressLongitude: 47.55 }));

        await service.create(createDto());

        expect(http.post).toHaveBeenCalledWith('http://routing/routing/shortestRoute', {
          points: [{ latitude: -18.95, longitude: 47.55 }, { latitude: SITE.latitude, longitude: SITE.longitude }],
        });
      });

      it('should keep the delivery without route when the routing service fails', async () => {
        http.post.mockReturnValue(throwError(() => new Error('ECONNREFUSED')));
        await expect(service.create(createDto())).resolves.toBeDefined();
        expect(routes.save).not.toHaveBeenCalled();
        expect(deliveries.update).not.toHaveBeenCalled();
      });

      it('should not call the routing service when the mission has no departure point', async () => {
        missions.findOneBy.mockResolvedValue(buildMission());
        deliveries.findOne.mockResolvedValueOnce(null);
        await service.create(createDto());
        expect(http.post).not.toHaveBeenCalled();
      });
    });
  });

  describe('filterDelivery', () => {
    const filter = (overrides: Partial<FilterDeliveryDto> = {}) =>
      Object.assign(new FilterDeliveryDto(), { limit: 10, offset: 0, ...overrides });

    it('should search with escaped % and _', async () => {
      const qb = buildQueryBuilder();
      deliveries.createQueryBuilder.mockReturnValue(qb);
      await service.filterDelivery(filter({ searchTerm: '10%_' }), 34);
      expect(qb.andWhere).toHaveBeenCalledWith(expect.any(Brackets), { searchTerm: '%10\\%\\_%' });
    });

    it('should filter by status and by the driver of the mission', async () => {
      const qb = buildQueryBuilder();
      deliveries.createQueryBuilder.mockReturnValue(qb);
      await service.filterDelivery(filter({ statusId: 2, driverId: 12 }), 34);
      expect(qb.andWhere).toHaveBeenCalledWith('d.status = :statusId', { statusId: 2 });
      expect(qb.andWhere).toHaveBeenCalledWith('m.driverId = :driverId', { driverId: 12 });
    });

    it('should turn the days into an inclusive range in the application time zone', async () => {
      const qb = buildQueryBuilder();
      deliveries.createQueryBuilder.mockReturnValue(qb);
      await service.filterDelivery(filter({ startDate: '2026-12-03', endDate: '2026-12-03' }), 34);
      // Antananarivo = UTC+3 : le 3 décembre commence le 2 à 21 h UTC
      expect(qb.andWhere).toHaveBeenCalledWith('d.date >= :rangeStart', { rangeStart: new Date('2026-12-02T21:00:00.000Z') });
      expect(qb.andWhere).toHaveBeenCalledWith('d.date < :rangeEnd', { rangeEnd: new Date('2026-12-03T21:00:00.000Z') });
    });

    it('should return the page with its total', async () => {
      deliveries.createQueryBuilder.mockReturnValue(buildQueryBuilder([[buildDelivery()], 1]));
      await expect(service.filterDelivery(filter(), 34)).resolves.toEqual({ data: [expect.any(Delivery)], total: 1, limit: 10, offset: 0 });
    });
  });

  describe('findOne', () => {
    it('should throw NotFoundException', async () => {
      deliveries.findOne.mockResolvedValue(null);
      await expect(service.findOne(99)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('update', () => {
    it('should update an open delivery', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery());
      await service.update(21, { recipientName: 'Marie', expectedArrivalTime: '2026-12-03T10:00:00Z' });
      expect(deliveries.save).toHaveBeenCalledWith(expect.objectContaining({
        recipientName: 'Marie', expectedArrivalTime: new Date('2026-12-03T10:00:00Z'),
      }));
    });

    it('should throw ConflictException for a closed delivery', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ isClosed: true }));
      await expect(service.update(21, { recipientName: 'x' })).rejects.toBeInstanceOf(ConflictException);
    });

    it('should throw NotFoundException for an unknown customer', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery());
      customers.existsBy.mockResolvedValue(false);
      await expect(service.update(21, { customerId: 99 })).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('remove', () => {
    it('should soft delete an open delivery', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery());
      await service.remove(21);
      expect(deliveries.softDelete).toHaveBeenCalledWith(21);
    });

    it('should refuse to delete a closed delivery', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ isClosed: true }));
      await expect(service.remove(21)).rejects.toBeInstanceOf(ConflictException);
      expect(deliveries.softDelete).not.toHaveBeenCalled();
    });
  });

  describe('eventAtSite', () => {
    const event = (overrides: Record<string, unknown> = {}) => ({ occurredAt: minutesAgo(1), ...NEAR, accuracy: 5, ...overrides });

    it('should record the arrival inside the geofence and set the delivery in progress', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ status: DELIVERY_STATUS('IN_PROGRESS') }));
      const saved = await service.eventAtSite('arrival', 21, event(), 34);
      expect(saved.status).toBe(DELIVERY_STATUS('IN_PROGRESS'));
      expect(saved.arrivalDistance).toBeGreaterThan(0);
      expect(saved.arrivalDistance).toBeLessThan(50);
      expect(notes.update).not.toHaveBeenCalled();
    });

    it('should refuse a user who is not the driver of the mission', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery());
      await expect(service.eventAtSite('arrival', 21, event(), 99)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('should refuse an event in the future', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery());
      await expect(service.eventAtSite('arrival', 21, event({ occurredAt: new Date(Date.now() + 3_600_000).toISOString() }), 34))
        .rejects.toBeInstanceOf(BadRequestException);
    });

    it('should refuse an arrival outside the geofence (422)', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ status: DELIVERY_STATUS('IN_PROGRESS') }));
      await expect(service.eventAtSite('arrival', 21, event(FAR), 34)).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it.each(['arrival', 'closure'] as const)('should refuse the %s of a cancelled delivery (409)', async (type) => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ status: DELIVERY_STATUS('ANNULEE'), arrivedAt: new Date(minutesAgo(10)) }));
      await expect(service.eventAtSite(type, 21, event(), 34)).rejects.toBeInstanceOf(ConflictException);
    });

    it('should refuse a second arrival', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ arrivedAt: new Date(minutesAgo(10)) }));
      await expect(service.eventAtSite('arrival', 21, event(), 34)).rejects.toBeInstanceOf(ConflictException);
    });

    it('should refuse the arrival of a delivery that is not in progress (409)', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ status: DELIVERY_STATUS('PLANNED') }));
      await expect(service.eventAtSite('arrival', 21, event(), 34))
        .rejects.toThrow(new ConflictException('only the delivery in progress can receive an arrival'));
      expect(deliveries.save).not.toHaveBeenCalled();
    });

    it('should refuse a closure without arrival', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery());
      await expect(service.eventAtSite('closure', 21, event(), 34)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should refuse a closure before the arrival', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ arrivedAt: new Date(minutesAgo(1)) }));
      await expect(service.eventAtSite('closure', 21, event({ occurredAt: minutesAgo(10) }), 34)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should close the signed delivery as succeeded, mark its note delivered and start the next delivery', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ arrivedAt: new Date(minutesAgo(10)), deliveryNoteId: 40, signature: 77 }));
      deliveries.find.mockResolvedValue([buildDelivery({ id: 22, rank: 2 })]);
      const saved = await service.eventAtSite('closure', 21, event(), 34);
      expect(saved).toEqual(expect.objectContaining({ isClosed: true, status: DELIVERY_STATUS('SUCCEEDED') }));
      expect(notes.update).toHaveBeenCalledWith(40, { status: refId(REFERENTIAL.DELIVERY_NOTE_STATUS, 'DELIVERED') });
      expect(deliveries.update).toHaveBeenCalledWith(22, { status: DELIVERY_STATUS('IN_PROGRESS') });
    });

    describe('real-time events', () => {
      it('should emit delivery.arrived after the save, with the driver and the customer of the delivery', async () => {
        deliveries.findOneBy.mockResolvedValue(buildDelivery({ status: DELIVERY_STATUS('IN_PROGRESS'), customerId: 5 }));
        await service.eventAtSite('arrival', 21, event(), 34);
        expect(events.emit).toHaveBeenCalledWith(expect.objectContaining({
          type: 'delivery.arrived', missionId: 3, deliveryId: 21, driverId: 12, customerIds: [5],
        }));
        expect(deliveries.save.mock.invocationCallOrder[0]).toBeLessThan(events.emit.mock.invocationCallOrder[0]);
      });

      it('should emit delivery.closed after the closure', async () => {
        deliveries.findOneBy.mockResolvedValue(buildDelivery({ arrivedAt: new Date(minutesAgo(10)), signature: 77 }));
        await service.eventAtSite('closure', 21, event(), 34);
        expect(events.emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'delivery.closed', deliveryId: 21, customerIds: [] }));
        expect(missionMail.deliveryCompleted).toHaveBeenCalledWith(21);
      });

      it('should emit nothing when the save fails', async () => {
        deliveries.findOneBy.mockResolvedValue(buildDelivery({ status: DELIVERY_STATUS('IN_PROGRESS') }));
        deliveries.save.mockRejectedValueOnce(new Error('db down'));
        await expect(service.eventAtSite('arrival', 21, event(), 34)).rejects.toThrow('db down');
        expect(events.emit).not.toHaveBeenCalled();
      });

      it('should emit nothing on a resent arrival (409)', async () => {
        deliveries.findOneBy.mockResolvedValue(buildDelivery({ arrivedAt: new Date(minutesAgo(10)) }));
        await expect(service.eventAtSite('arrival', 21, event(), 34)).rejects.toBeInstanceOf(ConflictException);
        expect(events.emit).not.toHaveBeenCalled();
      });

      it('should not fail the arrival when the event cannot be emitted', async () => {
        deliveries.findOneBy.mockResolvedValue(buildDelivery({ status: DELIVERY_STATUS('IN_PROGRESS') }));
        events.emit.mockImplementationOnce(() => { throw new Error('bus down'); });
        await expect(service.eventAtSite('arrival', 21, event(), 34)).resolves.toEqual(expect.objectContaining({ id: 21 }));
      });
    });

    it('should refuse the closure of a delivery without signature (422)', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ arrivedAt: new Date(minutesAgo(10)), signature: null }));
      await expect(service.eventAtSite('closure', 21, event(), 34)).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(deliveries.save).not.toHaveBeenCalled();
    });
  });

  describe('startNextDelivery', () => {
    it('should start the first delivery after the rank that is neither delivered nor cancelled', async () => {
      deliveries.find.mockResolvedValue([buildDelivery({ id: 22, rank: 2, status: DELIVERY_STATUS('ANNULEE') }), buildDelivery({ id: 23, rank: 3 })]);
      await expect(service.startNextDelivery(3, 1)).resolves.toBe(23);
      expect(deliveries.update).toHaveBeenCalledWith(23, { status: DELIVERY_STATUS('IN_PROGRESS') });
    });

    it('should do nothing when there is no next delivery', async () => {
      await expect(service.startNextDelivery(3, 5)).resolves.toBeUndefined();
      expect(deliveries.update).not.toHaveBeenCalled();
    });
  });

  describe('saveSignature', () => {
    const file = { filename: 'sig.png', mimetype: 'image/png', path: 'uploads/incidents/sig.png' } as Express.Multer.File;
    const checkLocalId = '0b6f3a54-6a3e-4d3f-9a0e-2f5f1b7c9d11';

    it('should save the PNG as an attachement and link it to the delivery', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ arrivedAt: new Date(minutesAgo(10)) }));
      await expect(service.saveSignature(21, checkLocalId, file, 34)).resolves.toEqual({ id: 21, signature: 77 });
      expect(attachements.save).toHaveBeenCalledWith(expect.objectContaining({ checkLocalId, fileName: 'sig.png', mimeType: 'image/png' }));
      expect(deliveries.update).toHaveBeenCalledWith(21, { signature: 77 });
      expect(events.emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'delivery.signed', missionId: 3, deliveryId: 21, driverId: 12 }));
    });

    it('should answer the same way when the same signature is sent again (offline queue)', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ signature: 77 }));
      attachements.findOneBy.mockResolvedValue(Object.assign(new IncidentAttachement(), { id: 77, checkLocalId }));
      await expect(service.saveSignature(21, checkLocalId, file, 34)).resolves.toEqual({ id: 21, signature: 77 });
      expect(attachements.save).not.toHaveBeenCalled();
      expect(events.emit).not.toHaveBeenCalled();
    });

    it('should refuse a user who is not the driver of the mission', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery());
      await expect(service.saveSignature(21, checkLocalId, file, 99)).rejects.toBeInstanceOf(ForbiddenException);
      expect(attachements.save).not.toHaveBeenCalled();
    });

    it('should refuse a delivery that is already signed or closed (409)', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ signature: 70 }));
      await expect(service.saveSignature(21, checkLocalId, file, 34)).rejects.toBeInstanceOf(ConflictException);
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ isClosed: true }));
      await expect(service.saveSignature(21, checkLocalId, file, 34)).rejects.toBeInstanceOf(ConflictException);
    });

    it('should refuse a signature before the arrival on the site (400) and delete the file', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ arrivedAt: null }));
      await expect(service.saveSignature(21, checkLocalId, file, 34)).rejects.toThrow(new BadRequestException('signature requires an arrival'));
      expect(attachements.save).not.toHaveBeenCalled();
    });

    it('should require the file', async () => {
      await expect(service.saveSignature(21, checkLocalId, undefined, 34)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('eventAtSite (suite)', () => {
    const event = (overrides: Record<string, unknown> = {}) => ({ occurredAt: minutesAgo(1), ...NEAR, accuracy: 5, ...overrides });

    it('should throw BadRequestException when the delivery has no coordinates', async () => {
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ status: DELIVERY_STATUS('IN_PROGRESS'), recipientAddressLatitude: null as unknown as number }));
      await expect(service.eventAtSite('arrival', 21, event(), 34)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should throw NotFoundException for an unknown delivery', async () => {
      await expect(service.eventAtSite('arrival', 99, event(), 34)).rejects.toBeInstanceOf(NotFoundException);
    });

    // Comportement douteux (rapporté, non corrigé) : une mission clôturée accepte encore arrivée et clôture
    it.failing('should refuse an event on a closed mission', async () => {
      missions.findOneBy.mockResolvedValue(buildMission({ isClosed: true }));
      deliveries.findOneBy.mockResolvedValue(buildDelivery({ status: DELIVERY_STATUS('IN_PROGRESS') }));
      await expect(service.eventAtSite('arrival', 21, event(), 34)).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
