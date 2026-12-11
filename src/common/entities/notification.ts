import { Column, Entity } from "typeorm";
import { BaseEntity } from "../../base.entity";

export const NOTIFICATION_TYPES = ['email', 'whatsapp', 'app'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_STATUSES = ['pending', 'sent', 'failed'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

@Entity('notification')
export class Notification extends BaseEntity{

    @Column({ type: 'enum', enum: NOTIFICATION_TYPES })
    type: NotificationType;

    @Column({ type: 'varchar', length: 50 })
    entity: string;

    @Column({ type: 'int' })
    entityId: number;

    @Column({ type: 'text', nullable: true })
    message: string | null;

    @Column({ type: 'varchar', length: 255 })
    sentTo: string;

    @Column({ type: 'enum', enum: NOTIFICATION_STATUSES, default: 'pending' })
    status: NotificationStatus;

    @Column({ type: 'text', nullable: true })
    error: string | null;

    @Column({ type: 'timestamptz', nullable: true })
    sentAt: Date | null;
}