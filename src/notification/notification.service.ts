import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Notification } from '../common/entities/notification';
import { Mission } from '../mission/entities/mission.entity';
import { Delivery } from '../delivery/entities/delivery.entity';
import { Incident } from '../incident/entities/incident.entity';
import { User } from '../user/entities/user.entity';
import { FilterNotificationDto } from './dto/filter-notification.dto';
import { ScopeService } from '../auth/access/scope.service';

/** Page vers laquelle mène la référence : la mission, ou la livraison (aussi pour un incident). */
export type NotificationTarget = { type: 'mission' | 'delivery'; id: number };

export interface NotificationRow {
  id: number;
  createdAt: Date;
  entity: string;
  entityId: number;
  message: string | null;
  sentTo: string;
  status: Notification['status'];
  error: string | null;
  sentAt: Date | null;
  reference: string | null; // mission, ou livraison (incident : sa livraison) ; null si elle n'existe plus
  target: NotificationTarget | null;
}

type RawRow = Omit<NotificationRow, 'reference' | 'target'> & {
  missionReference: string | null;
  deliveryId: number | null;
  deliveryReference: string | null;
};

@Injectable()
export class NotificationService {
  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Delivery)
    private readonly deliveryRepository: Repository<Delivery>,
    private readonly scopeService: ScopeService,
  ) {}

  /**
   * Mail de fin de livraison envoyé au client (fiche livraison, bloc Communications) : la dernière notification
   * de la livraison adressée à son email, null s'il n'y en a pas. 404 si la livraison n'est pas visible par le compte.
   */
  async findDeliveryClientNotification(deliveryId: number, userId: number) {
    const delivery = await this.deliveryRepository.findOne({
      where: { id: deliveryId },
      relations: { customer: true, mission: true },
    });
    const scope = await this.scopeService.getScope(userId);
    const visible =
      !!delivery &&
      (scope.type === 'all' ||
        (scope.type === 'customer' &&
          delivery.customerId === scope.customerId) ||
        (scope.type === 'driver' &&
          delivery.mission?.driverId === scope.driverId));
    if (!visible)
      throw new NotFoundException(`Delivery ${deliveryId} not found`);

    const email = delivery.customer?.email;
    if (!email) return null;
    // shortcut: client reconnu par son email actuel (la notification ne garde pas le type de destinataire) ; si l'email change, l'ancien envoi n'est plus affiché ; à remplacer par une colonne destinataire si besoin
    const notification = await this.notificationRepository
      .createQueryBuilder('n')
      .where("n.entity = 'delivery' AND n.entityId = :deliveryId", {
        deliveryId,
      })
      .andWhere('LOWER(n.sentTo) = LOWER(:email)', { email })
      .orderBy('n.created_at', 'DESC')
      .addOrderBy('n.id', 'DESC')
      .getOne();
    return notification
      ? {
          sentTo: notification.sentTo,
          status: notification.status,
          sentAt: notification.sentAt,
          error: notification.error,
        }
      : null;
  }

  /** ADMIN : toutes les notifications ; autres rôles : celles envoyées à leur adresse. Plus récentes d'abord. */
  async findAll(
    filter: FilterNotificationDto,
    userId: number,
  ): Promise<{ data: NotificationRow[]; total: number }> {
    const user = await this.userRepository.findOne({
      where: { id: userId },
      relations: { role: true },
      select: { id: true, email: true, role: { id: true, name: true } },
    });
    if (!user) throw new ForbiddenException('Unknown account');

    // Référence : mission, livraison, ou livraison de l'incident (jointures selon le type de l'entité)
    const query = this.notificationRepository
      .createQueryBuilder('n')
      .leftJoin(Mission, 'm', "n.entity = 'mission' AND m.id = n.entityId")
      .leftJoin(Incident, 'i', "n.entity = 'incident' AND i.id = n.entityId")
      .leftJoin(
        Delivery,
        'd',
        "(n.entity = 'delivery' AND d.id = n.entityId) OR (n.entity = 'incident' AND d.id = i.deliveryId)",
      )
      .select('n.id', 'id')
      .addSelect('n.created_at', 'createdAt')
      .addSelect('n.entity', 'entity')
      .addSelect('n.entityId', 'entityId')
      .addSelect('n.message', 'message')
      .addSelect('n.sentTo', 'sentTo')
      .addSelect('n.status', 'status')
      .addSelect('n.error', 'error')
      .addSelect('n.sentAt', 'sentAt')
      .addSelect('m.reference', 'missionReference')
      .addSelect('d.id', 'deliveryId')
      .addSelect('d.reference', 'deliveryReference');
    if (user.role?.name !== 'ADMIN')
      query.where('LOWER(n.sentTo) = LOWER(:email)', { email: user.email });

    const [total, rows] = await Promise.all([
      query.getCount(),
      query
        .clone()
        .orderBy('n.created_at', 'DESC')
        .addOrderBy('n.id', 'DESC')
        .offset(filter.offset)
        .limit(filter.limit)
        .getRawMany<RawRow>(),
    ]);
    return { data: rows.map(toRow), total };
  }
}

const toRow = ({
  missionReference,
  deliveryId,
  deliveryReference,
  ...row
}: RawRow): NotificationRow => ({
  ...row,
  reference: missionReference ?? deliveryReference ?? null,
  target: missionReference
    ? { type: 'mission', id: row.entityId }
    : deliveryReference && deliveryId !== null
      ? { type: 'delivery', id: Number(deliveryId) }
      : null,
});
