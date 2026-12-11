import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Brackets } from 'typeorm';
import { unlink } from 'fs/promises';
import { IncidentService } from './incident.service';
import { Incident } from './entities/incident.entity';
import { IncidentAttachement } from './entities/incident-attachement.entity';
import { Delivery } from '../delivery/entities/delivery.entity';
import { TimezoneService } from '../common/timezone.service';
import { DEFAULT_MAX_ATTACHEMENT } from './incident-type.const';
import { FilterIncidentDto } from './dto/filter-incident.dto';
import { CreateIncidentDto } from './dto/create-incident.dto';
import { ReferentialsService } from '../referentials/referentials.service';
import { DELIVERY_STATUS_CODE, REFERENTIAL } from '../referentials/referential-codes.const';
import { refId, referentialsServiceMock } from '../referentials/testing/referentials.mock';
import { ScopeService } from '../auth/access/scope.service';
import { EventsService } from '../events/events.service';
import { MissionMailService } from '../common/mail/mission-mail.service';
import { Mission } from '../mission/entities/mission.entity';

const CUSTOMER_ABSENT = refId(REFERENTIAL.INCIDENT_TYPE, 'CUSTOMER_ABSENT');

jest.mock('fs/promises', () => ({ unlink: jest.fn().mockResolvedValue(undefined) }));

const buildIncident = (overrides: Partial<Incident> = {}): Incident =>
  Object.assign(new Incident(), { id: 9, deliveryId: 21, checkLocalId: 'loc-1', type: CUSTOMER_ABSENT, cause: 'Absent', description: '', ...overrides });

const createDto = (overrides: Partial<CreateIncidentDto> = {}): CreateIncidentDto =>
  Object.assign(new CreateIncidentDto(), {
    checkLocalId: 'loc-1', type: CUSTOMER_ABSENT, cause: 'Client absent', description: 'Porte fermée', latitude: -18.9, longitude: 47.5,
    ...overrides,
  });

const photo = { filename: 'abc.jpg', mimetype: 'image/jpeg', path: 'uploads/abc.jpg' } as Express.Multer.File;

const buildQueryBuilder = () => {
  const qb: Record<string, jest.Mock> = {};
  for (const method of ['leftJoinAndSelect', 'andWhere', 'orderBy', 'addOrderBy', 'take', 'skip']) qb[method] = jest.fn().mockReturnValue(qb);
  qb.getManyAndCount = jest.fn().mockResolvedValue([[], 0]);
  return qb;
};

describe('IncidentService', () => {
  let service: IncidentService;
  let incidents: {
    create: jest.Mock; save: jest.Mock; existsBy: jest.Mock; findOne: jest.Mock; findOneBy: jest.Mock;
    findAndCount: jest.Mock; softDelete: jest.Mock; createQueryBuilder: jest.Mock;
  };
  let attachements: { create: jest.Mock; save: jest.Mock; existsBy: jest.Mock; countBy: jest.Mock; findOneBy: jest.Mock };
  let deliveries: { findOneBy: jest.Mock; findOne: jest.Mock };
  let events: { emit: jest.Mock };
  let missionMail: Record<'missionEvent' | 'incidentReported' | 'deliveryCompleted', jest.Mock>;
  const maxEnv = process.env.MAX_ATTACHEMENT;

  beforeEach(async () => {
    delete process.env.MAX_ATTACHEMENT;
    (unlink as jest.Mock).mockClear();
    incidents = {
      create: jest.fn((data: Partial<Incident>) => Object.assign(new Incident(), data)),
      save: jest.fn(async (i: Incident) => ({ ...i, id: i.id ?? 9 })),
      existsBy: jest.fn().mockResolvedValue(false),
      findOne: jest.fn(async () => buildIncident()),
      findOneBy: jest.fn().mockResolvedValue(null),
      findAndCount: jest.fn().mockResolvedValue([[buildIncident()], 1]),
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(),
    };
    attachements = {
      create: jest.fn((data: Partial<IncidentAttachement>) => Object.assign(new IncidentAttachement(), data)),
      save: jest.fn(async (a: IncidentAttachement) => ({ ...a, id: 4, fileData: 'binary' })),
      existsBy: jest.fn().mockResolvedValue(false),
      countBy: jest.fn().mockResolvedValue(0),
      findOneBy: jest.fn().mockResolvedValue(null),
    };
    deliveries = {
      findOneBy: jest.fn().mockResolvedValue(Object.assign(new Delivery(), { id: 21, arrivedAt: new Date() })),
      // Lecture de l'événement temps réel : livraison avec sa mission (chauffeur) et son client
      findOne: jest.fn().mockResolvedValue(Object.assign(new Delivery(), {
        id: 21, missionId: 3, customerId: 5, mission: Object.assign(new Mission(), { id: 3, driverId: 12 }),
      })),
    };
    events = { emit: jest.fn() };
    missionMail = { missionEvent: jest.fn(), incidentReported: jest.fn(), deliveryCompleted: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IncidentService,
        { provide: TimezoneService, useValue: { getTimezone: jest.fn().mockResolvedValue('Indian/Antananarivo') } },
        { provide: getRepositoryToken(Incident), useValue: incidents },
        { provide: getRepositoryToken(IncidentAttachement), useValue: attachements },
        { provide: getRepositoryToken(Delivery), useValue: deliveries },
        { provide: ReferentialsService, useValue: referentialsServiceMock() },
        // Visibilité : compte « all » (administration) ; chauffeur / client testés en e2e (incident-scope)
        { provide: ScopeService, useValue: { getScope: jest.fn().mockResolvedValue({ type: 'all' }) } },
        { provide: EventsService, useValue: events },
        { provide: MissionMailService, useValue: missionMail },
      ],
    }).compile();

    service = module.get(IncidentService);
  });

  afterAll(() => {
    if (maxEnv === undefined) delete process.env.MAX_ATTACHEMENT;
    else process.env.MAX_ATTACHEMENT = maxEnv;
  });

  describe('getTypes', () => {
    it('should return the five incident types of the referential', async () => {
      expect((await service.getTypes()).count).toBe(5);
    });
  });

  describe('reportIncident', () => {
    it('should save the incident for the connected user and return it', async () => {
      await service.reportIncident(21, createDto(), 34);
      expect(incidents.save).toHaveBeenCalledWith(expect.objectContaining({
        deliveryId: 21, createdBy: 34, checkLocalId: 'loc-1', type: CUSTOMER_ABSENT, date: expect.any(Date),
      }));
      expect(incidents.findOne).toHaveBeenCalled();
      expect(missionMail.incidentReported).toHaveBeenCalledWith(9);
    });

    it('should throw NotFoundException for an unknown delivery', async () => {
      deliveries.findOneBy.mockResolvedValue(null);
      await expect(service.reportIncident(99, createDto(), 34)).rejects.toBeInstanceOf(NotFoundException);
      expect(incidents.save).not.toHaveBeenCalled();
    });

    it('should refuse an incident on a cancelled delivery (409)', async () => {
      deliveries.findOneBy.mockResolvedValue(Object.assign(new Delivery(), { id: 21, status: refId(REFERENTIAL.DELIVERY_STATUS, DELIVERY_STATUS_CODE.CANCELLED) }));
      await expect(service.reportIncident(21, createDto(), 34)).rejects.toBeInstanceOf(ConflictException);
      expect(incidents.save).not.toHaveBeenCalled();
    });

    it('should refuse an incident before the arrival on the site (400)', async () => {
      deliveries.findOneBy.mockResolvedValue(Object.assign(new Delivery(), { id: 21, arrivedAt: null }));
      await expect(service.reportIncident(21, createDto(), 34)).rejects.toThrow(new BadRequestException('incident requires an arrival'));
      expect(incidents.save).not.toHaveBeenCalled();
    });

    it('should refuse a type that is not a value of INCIDENT_TYPE', async () => {
      await expect(service.reportIncident(21, createDto({ type: 9999 }), 34)).rejects.toThrow('type');
      expect(incidents.save).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when the same checkLocalId is sent again', async () => {
      incidents.existsBy.mockResolvedValue(true);
      await expect(service.reportIncident(21, createDto(), 34)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('real-time events', () => {
    it('should emit incident.created after the save, with the driver and the customer of the delivery', async () => {
      await service.reportIncident(21, createDto(), 34);
      expect(events.emit).toHaveBeenCalledWith(expect.objectContaining({
        type: 'incident.created', missionId: 3, deliveryId: 21, incidentId: 9, driverId: 12, customerIds: [5],
      }));
      expect(incidents.save.mock.invocationCallOrder[0]).toBeLessThan(events.emit.mock.invocationCallOrder[0]);
    });

    it('should emit incident.attachment_added after the photo is saved', async () => {
      incidents.existsBy.mockResolvedValue(true);
      incidents.findOneBy.mockResolvedValue(Object.assign(new Incident(), { id: 9, deliveryId: 21 }));
      await service.addAttachements(9, 'photo-1', photo);
      expect(events.emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'incident.attachment_added', incidentId: 9, deliveryId: 21 }));
    });

    it('should emit nothing on a resent incident or photo (409)', async () => {
      incidents.existsBy.mockResolvedValue(true);
      await expect(service.reportIncident(21, createDto(), 34)).rejects.toBeInstanceOf(ConflictException);
      attachements.existsBy.mockResolvedValue(true);
      await expect(service.addAttachements(9, 'photo-1', photo)).rejects.toBeInstanceOf(ConflictException);
      expect(events.emit).not.toHaveBeenCalled();
    });

    it('should emit nothing when the save fails', async () => {
      incidents.save.mockRejectedValueOnce(new Error('db down'));
      await expect(service.reportIncident(21, createDto(), 34)).rejects.toThrow('db down');
      expect(events.emit).not.toHaveBeenCalled();
    });

    it('should not fail the incident when the event cannot be emitted', async () => {
      events.emit.mockImplementationOnce(() => { throw new Error('bus down'); });
      await expect(service.reportIncident(21, createDto(), 34)).resolves.toBeDefined();
    });
  });

  describe('addAttachements', () => {
    it('should save the photo without returning its binary content', async () => {
      incidents.existsBy.mockResolvedValue(true);
      const result = await service.addAttachements(9, 'photo-1', photo);
      expect(result).toEqual(expect.objectContaining({ id: 4, fileName: 'abc.jpg', mimeType: 'image/jpeg', incidentId: 9 }));
      expect(result).not.toHaveProperty('fileData');
      expect(unlink).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException without file', async () => {
      await expect(service.addAttachements(9, 'photo-1')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should delete the uploaded file when the incident does not exist', async () => {
      await expect(service.addAttachements(99, 'photo-1', photo)).rejects.toBeInstanceOf(NotFoundException);
      expect(unlink).toHaveBeenCalledWith('uploads/abc.jpg');
    });

    it('should delete the file and throw ConflictException for an already uploaded photo', async () => {
      incidents.existsBy.mockResolvedValue(true);
      attachements.existsBy.mockResolvedValue(true);
      await expect(service.addAttachements(9, 'photo-1', photo)).rejects.toBeInstanceOf(ConflictException);
      expect(unlink).toHaveBeenCalledWith('uploads/abc.jpg');
    });

    it('should refuse more than the default maximum of photos', async () => {
      incidents.existsBy.mockResolvedValue(true);
      attachements.countBy.mockResolvedValue(DEFAULT_MAX_ATTACHEMENT);
      await expect(service.addAttachements(9, 'photo-9', photo)).rejects.toBeInstanceOf(BadRequestException);
      expect(attachements.save).not.toHaveBeenCalled();
    });

    it('should use MAX_ATTACHEMENT when it is a positive integer', async () => {
      process.env.MAX_ATTACHEMENT = '2';
      incidents.existsBy.mockResolvedValue(true);
      attachements.countBy.mockResolvedValue(2);
      await expect(service.addAttachements(9, 'photo-3', photo)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('getAttachementFile', () => {
    it('should throw NotFoundException for an unknown attachement', async () => {
      await expect(service.getAttachementFile(4, 34)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should return the path and MIME type of the photo', async () => {
      attachements.findOneBy.mockResolvedValue(Object.assign(new IncidentAttachement(), { id: 4, fileName: 'abc.jpg', mimeType: 'image/jpeg' }));
      const result = await service.getAttachementFile(4, 34);
      expect(result.mimeType).toBe('image/jpeg');
      expect(result.path).toContain('abc.jpg');
    });
  });

  describe('filterIncidents', () => {
    const filter = (overrides: Partial<FilterIncidentDto> = {}) => Object.assign(new FilterIncidentDto(), { limit: 10, offset: 0, ...overrides });

    it('should apply search, type, delivery and inclusive days', async () => {
      const qb = buildQueryBuilder();
      incidents.createQueryBuilder.mockReturnValue(qb);
      await service.filterIncidents(filter({ searchTerm: 'abs', type: CUSTOMER_ABSENT, deliveryId: 21, startDate: '2026-12-03', endDate: '2026-12-03' }), 34);
      expect(qb.andWhere).toHaveBeenCalledWith(expect.any(Brackets), { searchTerm: '%abs%' });
      expect(qb.andWhere).toHaveBeenCalledWith('i.type = :type', { type: CUSTOMER_ABSENT });
      expect(qb.andWhere).toHaveBeenCalledWith('i.deliveryId = :deliveryId', { deliveryId: 21 });
      expect(qb.andWhere).toHaveBeenCalledWith('i.date >= :rangeStart', { rangeStart: new Date('2026-12-02T21:00:00.000Z') });
      expect(qb.andWhere).toHaveBeenCalledWith('i.date < :rangeEnd', { rangeEnd: new Date('2026-12-03T21:00:00.000Z') });
    });
  });

  describe('findByDeliveryId', () => {
    it('should return the incidents of the delivery, most recent first', async () => {
      await expect(service.findByDeliveryId(21, 34)).resolves.toEqual({ data: [expect.any(Incident)], total: 1 });
      expect(incidents.findAndCount).toHaveBeenCalledWith(expect.objectContaining({ where: { deliveryId: 21 }, order: { date: 'DESC' } }));
    });
  });

  describe('update / remove', () => {
    it('should update an existing incident', async () => {
      incidents.findOneBy.mockResolvedValue(buildIncident());
      await service.update(9, { cause: 'Adresse erronée' });
      expect(incidents.save).toHaveBeenCalledWith(expect.objectContaining({ cause: 'Adresse erronée' }));
    });

    it('should throw NotFoundException when updating an unknown incident', async () => {
      await expect(service.update(99, { cause: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should soft delete an existing incident', async () => {
      incidents.existsBy.mockResolvedValue(true);
      await service.remove(9);
      expect(incidents.softDelete).toHaveBeenCalledWith(9);
    });

    it('should throw NotFoundException when deleting an unknown incident', async () => {
      await expect(service.remove(99)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
