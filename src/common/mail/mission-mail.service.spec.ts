import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { In } from 'typeorm';
import { MissionMailService } from './mission-mail.service';
import { MailService } from './mail.service';
import { TimezoneService } from '../timezone.service';
import { Notification } from '../entities/notification';
import { Mission } from '../../mission/entities/mission.entity';
import { MissionValidation } from '../../mission/entities/mission-validation.entity';
import { Delivery } from '../../delivery/entities/delivery.entity';
import { Incident } from '../../incident/entities/incident.entity';
import { User } from '../../user/entities/user.entity';

const buildMission = (overrides: Partial<Mission> = {}) =>
  Object.assign(new Mission(), {
    id: 3,
    reference: 'MIS-3',
    createdBy: 40,
    plannedDepartureTime: new Date('2026-12-03T05:30:00.000Z'),
    departureTime: new Date('2026-12-03T06:00:00.000Z'),
    returnTime: null,
    driver: { name: 'Rivo' },
    vehicle: { name: 'Canter', plate_number: '1234 TBA' },
    ...overrides,
  });

describe('MissionMailService', () => {
  let service: MissionMailService;
  let mail: { sendMail: jest.Mock };
  let missions: { findOneOrFail: jest.Mock };
  let validations: { findOne: jest.Mock };
  let deliveries: { findOne: jest.Mock };
  let incidents: { findOne: jest.Mock; find: jest.Mock };
  let users: { find: jest.Mock };
  let notifications: { save: jest.Mock };

  beforeEach(async () => {
    mail = { sendMail: jest.fn().mockResolvedValue({ accepted: [] }) };
    missions = { findOneOrFail: jest.fn().mockResolvedValue(buildMission()) };
    validations = { findOne: jest.fn().mockResolvedValue({ validatedBy: 41 }) };
    deliveries = {
      findOne: jest.fn().mockResolvedValue({
        id: 21,
        reference: 'LIV-21',
        missionId: 3,
        customer: { email: 'client@test.mg' },
      }),
    };
    incidents = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
    };
    users = {
      find: jest.fn().mockResolvedValue([
        { id: 40, email: 'planner@test.mg' },
        { id: 41, email: 'resp@test.mg' },
      ]),
    };
    notifications = { save: jest.fn().mockResolvedValue({}) };

    const module = await Test.createTestingModule({
      providers: [
        MissionMailService,
        { provide: MailService, useValue: mail },
        {
          provide: TimezoneService,
          useValue: {
            getTimezone: jest.fn().mockResolvedValue('Indian/Antananarivo'),
          },
        },
        { provide: getRepositoryToken(Mission), useValue: missions },
        {
          provide: getRepositoryToken(MissionValidation),
          useValue: validations,
        },
        { provide: getRepositoryToken(Delivery), useValue: deliveries },
        { provide: getRepositoryToken(Incident), useValue: incidents },
        { provide: getRepositoryToken(User), useValue: users },
        { provide: getRepositoryToken(Notification), useValue: notifications },
      ],
    }).compile();
    service = module.get(MissionMailService);
  });

  it('should mail the planner who created the mission and the responsable of the last plan validation, then record a sent notification each', async () => {
    await service.missionEvent(3, 'departure');

    expect(validations.findOne).toHaveBeenCalledWith({
      where: { missionId: 3, type: 'delivery_plan' },
      order: { validatedAt: 'DESC' },
    });
    expect(users.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: In([40, 41]) } }),
    );
    expect(
      mail.sendMail.mock.calls.map(
        ([dto]) => (dto as { sendTo: string }).sendTo,
      ),
    ).toEqual(['planner@test.mg', 'resp@test.mg']);
    expect(mail.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'mission-departure',
        subject: 'Départ de la mission MIS-3',
        // 06:00 UTC = 09:00 à Antananarivo
        context: {
          missionReference: 'MIS-3',
          driverName: 'Rivo',
          vehicleName: 'Canter · 1234 TBA',
          departureTime: '03/12/2026 09:00',
        },
      }),
    );
    expect(notifications.save).toHaveBeenCalledTimes(2);
    expect(notifications.save).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'email',
        entity: 'mission',
        entityId: 3,
        sentTo: 'resp@test.mg',
        status: 'sent',
        sentAt: expect.any(Date) as Date,
        error: null,
      }),
    );
  });

  it('should send the creation mail to the planner only when the plan is not validated yet', async () => {
    validations.findOne.mockResolvedValue(null);
    users.find.mockResolvedValue([{ id: 40, email: 'planner@test.mg' }]);

    await service.missionEvent(3, 'created');

    expect(users.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: In([40]) } }),
    );
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
    expect(mail.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'mission-created',
        sendTo: 'planner@test.mg',
      }),
    );
  });

  it('should send nothing without planner nor validated plan', async () => {
    missions.findOneOrFail.mockResolvedValue(
      buildMission({ createdBy: null as unknown as number }),
    );
    validations.findOne.mockResolvedValue(null);

    await service.missionEvent(3, 'return');

    expect(users.find).not.toHaveBeenCalled();
    expect(mail.sendMail).not.toHaveBeenCalled();
  });

  it('should record a failed notification when the SMTP fails, and go on with the next recipient', async () => {
    mail.sendMail.mockRejectedValueOnce(new Error('SMTP down'));

    await expect(service.missionEvent(3, 'return')).resolves.toBeUndefined();

    expect(notifications.save).toHaveBeenCalledWith(
      expect.objectContaining({
        sentTo: 'planner@test.mg',
        status: 'failed',
        error: 'SMTP down',
      }),
    );
    expect(notifications.save).toHaveBeenCalledWith(
      expect.objectContaining({ sentTo: 'resp@test.mg', status: 'sent' }),
    );
  });

  it('should never throw, even when the mission cannot be read', async () => {
    missions.findOneOrFail.mockRejectedValue(new Error('db down'));
    await expect(service.missionEvent(3, 'created')).resolves.toBeUndefined();
    expect(mail.sendMail).not.toHaveBeenCalled();
  });

  it('should fill the incident and delivery templates', async () => {
    incidents.findOne.mockResolvedValue({
      id: 9,
      cause: 'Client absent',
      typeValue: { name: 'Absence' },
      delivery: {
        reference: 'LIV-21',
        missionId: 3,
        Delivery_address: 'Lot 1',
        customer: { name: 'Client A' },
      },
    });
    incidents.find.mockResolvedValue([
      { cause: 'Client absent', typeValue: { name: 'Absence' } },
      { cause: 'Colis abîmé', typeValue: null },
    ]);

    await service.incidentReported(9);
    await service.deliveryCompleted(21);

    expect(mail.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'incident-reported',
        context: {
          deliveryReference: 'LIV-21',
          clientName: 'Client A',
          deliveryAddress: 'Lot 1',
          incidentType: 'Absence',
          cause: 'Client absent',
        },
      }),
    );
    expect(mail.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'delivery-completed',
        context: expect.objectContaining({
          deliveryReference: 'LIV-21',
          incidents: 'Absence : Client absent, Colis abîmé',
        }) as Record<string, string>,
      }),
    );
    expect(notifications.save).toHaveBeenCalledWith(
      expect.objectContaining({ entity: 'incident', entityId: 9 }),
    );
    expect(notifications.save).toHaveBeenCalledWith(
      expect.objectContaining({ entity: 'delivery', entityId: 21 }),
    );
  });

  it('should also mail the customer of the completed delivery, once, and record his notification', async () => {
    users.find.mockResolvedValue([{ id: 40, email: 'planner@test.mg' }]);
    validations.findOne.mockResolvedValue(null);

    await service.deliveryCompleted(21);

    expect(deliveries.findOne).toHaveBeenCalledWith({
      where: { id: 21 },
      relations: { customer: true },
    });
    expect(
      mail.sendMail.mock.calls.map(
        ([dto]) => (dto as { sendTo: string }).sendTo,
      ),
    ).toEqual(['planner@test.mg', 'client@test.mg']);
    expect(notifications.save).toHaveBeenCalledWith(
      expect.objectContaining({
        entity: 'delivery',
        entityId: 21,
        sentTo: 'client@test.mg',
        status: 'sent',
      }),
    );
  });

  it('should not mail a customer without email nor twice the same address', async () => {
    users.find.mockResolvedValue([{ id: 40, email: 'client@test.mg' }]);
    await service.deliveryCompleted(21);
    expect(mail.sendMail).toHaveBeenCalledTimes(1);

    mail.sendMail.mockClear();
    deliveries.findOne.mockResolvedValue({
      id: 21,
      reference: 'LIV-21',
      missionId: 3,
      customer: { email: '' },
    });
    await service.deliveryCompleted(21);
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
  });
});
