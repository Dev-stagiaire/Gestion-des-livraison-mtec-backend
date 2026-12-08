import { Column, Entity, JoinColumn, ManyToOne, OneToMany } from "typeorm";
import { Delivery } from "../../delivery/entities/delivery.entity";
import { BaseEntity } from "../../base.entity";
import { IncidentAttachement } from "./incident-attachement.entity";
import { ReferentialValues } from "../../referentials/entities/referential-values.entity";

@Entity('incident')
export class Incident extends BaseEntity{

    @Column({  name: 'check_local_id', type:'uuid', unique: true})
    checkLocalId: string

    @Column({ name: 'delivery_id' })
    deliveryId: number;

    @ManyToOne(() => Delivery, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'delivery_id' })
    delivery: Delivery;

    @Column({ type: 'timestamptz' })
    date: Date;

    // Type : valeur du référentiel INCIDENT_TYPE
    @Column({ name: 'type_id', nullable: true })
    type: number;

    @ManyToOne(() => ReferentialValues)
    @JoinColumn({ name: 'type_id' })
    typeValue?: ReferentialValues;

    /** @deprecated ancien id fixe, recopié dans type_id au démarrage ; colonne à supprimer */
    @Column({ name: 'type', type: 'int', nullable: true, select: false })
    legacyType?: number | null;

    // N'était pas censée être unique : deux incidents ne pouvaient pas avoir la même cause
    @Column()
    cause: string;

    @Column()
    description: string;

    @Column({ type: 'double precision', nullable: false })
    longitude: number;

    @Column({ type: 'double precision', nullable: false })
    latitude: number;

    // Signature au doigt sur l'application mobile : image SVG en data URL
    @Column({ type: 'text', nullable: true })
    signature?: string | null;

    @OneToMany(() => IncidentAttachement, (attachement) => attachement.incident)
    attachements: IncidentAttachement[];
}
