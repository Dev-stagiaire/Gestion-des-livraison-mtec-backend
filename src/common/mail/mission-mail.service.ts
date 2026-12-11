import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { MailService } from './mail.service';
import { CreateMailDto } from './dto/create-mail.dto';
import { TimezoneService } from '../timezone.service';
import { Notification } from '../entities/notification';
import { Mission } from '../../mission/entities/mission.entity';
import { MissionValidation } from '../../mission/entities/mission-validation.entity';
import { Delivery } from '../../delivery/entities/delivery.entity';
import { Incident } from '../../incident/entities/incident.entity';
import { User } from '../../user/entities/user.entity';

type MissionMail = {
  template: string;
  subject: string;
  entity: 'mission' | 'delivery' | 'incident';
  entityId: number;
  context: Record<string, string>;
};

// Étapes de la mission : template, objet et date affichée (variable du template = champ de la mission)
const MISSION_EVENTS = {
  created: {
    template: 'mission-created',
    subject: 'Nouvelle mission',
    date: 'plannedDepartureTime',
  },
  departure: {
    template: 'mission-departure',
    subject: 'Départ de la mission',
    date: 'departureTime',
  },
  return: {
    template: 'mission-return',
    subject: 'Retour de la mission',
    date: 'returnTime',
  },
} as const;

/**
 * Mails de suivi d'une mission (sendMail, templates common/mail/templates) au planificateur qui a créé la mission
 * et au responsable qui a validé son planning ; une notification par mail envoyé (sent) ou en échec (failed).
 * Ne lève jamais : appelé après l'action, un échec est journalisé sans la faire échouer.
 */
@Injectable()
export class MissionMailService {
  private readonly logger = new Logger(MissionMailService.name);

  constructor(
    private readonly mailService: MailService,

    private readonly timezoneService: TimezoneService,

    @InjectRepository(Mission)
    private readonly missionRepository: Repository<Mission>,

    @InjectRepository(MissionValidation)
    private readonly validationRepository: Repository<MissionValidation>,

    @InjectRepository(Delivery)
    private readonly deliveryRepository: Repository<Delivery>,

    @InjectRepository(Incident)
    private readonly incidentRepository: Repository<Incident>,

    @InjectRepository(User) private readonly userRepository: Repository<User>,

    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
  ) {}

  /** Mission créée, départ ou retour. */
  missionEvent(missionId: number, event: keyof typeof MISSION_EVENTS) {
    return this.notify(
      `${event} de la mission ${missionId}`,
      missionId,
      async (mission) => {
        const { template, subject, date } = MISSION_EVENTS[event];
        return {
          template,
          subject: `${subject} ${mission.reference}`,
          entity: 'mission',
          entityId: mission.id,
          context: {
            ...this.missionContext(mission),
            [date]: await this.formatDate(mission[date]),
          },
        };
      },
    );
  }

  async incidentReported(incidentId: number) {
    const incident = await this.incidentRepository
      .findOne({
        where: { id: incidentId },
        relations: { typeValue: true, delivery: { customer: true } },
      })
      .catch(() => null);
    if (!incident)
      return this.logger.error(
        `Mails non envoyés : incident ${incidentId} illisible`,
      );
    const { delivery } = incident;
    return this.notify(`incident ${incidentId}`, delivery.missionId, () => ({
      template: 'incident-reported',
      subject: `Incident sur la livraison ${delivery.reference}`,
      entity: 'incident',
      entityId: incident.id,
      context: {
        deliveryReference: delivery.reference,
        clientName: delivery.customer?.name ?? '-',
        deliveryAddress: delivery.Delivery_address ?? '-',
        incidentType: incident.typeValue?.name ?? '-',
        cause: incident.cause,
      },
    }));
  }

  /** Aussi au client de la livraison (son email), même template ; c'est cette notification qu'affiche la fiche livraison. */
  async deliveryCompleted(deliveryId: number) {
    const delivery = await this.deliveryRepository
      .findOne({ where: { id: deliveryId }, relations: { customer: true } })
      .catch(() => null);
    if (!delivery)
      return this.logger.error(
        `Mails non envoyés : livraison ${deliveryId} illisible`,
      );
    return this.notify(
      `livraison ${deliveryId} terminée`,
      delivery.missionId,
      async (mission) => {
        const incidents = await this.incidentRepository.find({
          where: { deliveryId },
          relations: { typeValue: true },
          order: { date: 'ASC' },
        });
        return {
          template: 'delivery-completed',
          subject: `Livraison ${delivery.reference} terminée`,
          entity: 'delivery',
          entityId: delivery.id,
          context: {
            ...this.missionContext(mission),
            deliveryReference: delivery.reference,
            // Vide : le bloc « Incidents signalés » n'est pas affiché
            incidents: incidents
              .map((incident) =>
                [incident.typeValue?.name, incident.cause]
                  .filter(Boolean)
                  .join(' : '),
              )
              .join(', '),
          },
        };
      },
      [delivery.customer?.email],
    );
  }

  /** Mail construit depuis la mission, envoyé par sendMail à chaque destinataire, une notification par envoi. */
  private async notify(
    label: string,
    missionId: number,
    build: (mission: Mission) => MissionMail | Promise<MissionMail>,
    // Destinataires en plus du planificateur et du responsable (client de la livraison)
    extraRecipients: (string | null | undefined)[] = [],
  ) {
    try {
      const mission = await this.missionRepository.findOneOrFail({
        where: { id: missionId },
        relations: { driver: true, vehicle: true },
      });
      const mail = await build(mission);
      const recipients = new Set([
        ...(await this.recipients(mission)),
        ...extraRecipients.filter((email): email is string => !!email),
      ]);
      for (const sentTo of recipients) {
        const notification = {
          type: 'email' as const,
          entity: mail.entity,
          entityId: mail.entityId,
          message: mail.subject,
          sentTo,
        };
        try {
          await this.mailService.sendMail(
            Object.assign(new CreateMailDto(), {
              sendTo: sentTo,
              subject: mail.subject,
              template: mail.template,
              context: mail.context,
            }),
          );
          await this.notificationRepository.save({
            ...notification,
            status: 'sent',
            sentAt: new Date(),
            error: null,
          });
        } catch (error) {
          await this.notificationRepository.save({
            ...notification,
            status: 'failed',
            error: (error as Error).message,
          });
        }
      }
    } catch (error) {
      this.logger.error(`Mails non envoyés (${label})`, (error as Error).stack);
    }
  }

  /** Planificateur (createdBy de la mission) et responsable de la dernière validation du planning, adresses sans doublon. */
  private async recipients(mission: Mission): Promise<string[]> {
    const plan = await this.validationRepository.findOne({
      where: { missionId: mission.id, type: 'delivery_plan' },
      order: { validatedAt: 'DESC' },
    });
    const ids = [mission.createdBy, plan?.validatedBy].filter(
      (id): id is number => typeof id === 'number',
    );
    if (ids.length === 0) return [];
    const users = await this.userRepository.find({
      where: { id: In(ids) },
      select: { id: true, email: true },
    });
    return [...new Set(users.map((user) => user.email).filter(Boolean))];
  }

  private missionContext(mission: Mission) {
    return {
      missionReference: mission.reference,
      driverName: mission.driver?.name ?? '-',
      vehicleName:
        [mission.vehicle?.name, mission.vehicle?.plate_number]
          .filter(Boolean)
          .join(' · ') || '-',
    };
  }

  // Date et heure dans le fuseau de l'application (APP_TIMEZONE)
  private async formatDate(value: Date | null) {
    if (!value) return '-';
    const timeZone = await this.timezoneService.getTimezone();
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone,
    }).format(new Date(value));
  }
}
