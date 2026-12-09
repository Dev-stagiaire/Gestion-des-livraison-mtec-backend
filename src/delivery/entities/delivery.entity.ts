import { Column, Entity, JoinColumn, ManyToOne, OneToOne } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { DeliveryNote } from "../../delivery-note/entities/delivery-note.entity";
import { Mission } from "../../mission/entities/mission.entity";
import { BadRequestException } from "@nestjs/common";
import { Customer } from "../../customer/entities/customer.entity";
import { ReferentialValues } from "../../referentials/entities/referential-values.entity";

@Entity('delivery')
export class Delivery extends BaseEntity{

    @Column({ name: 'reference'})
    reference: string;

    @Column({ name: 'customer_id', nullable:true})
    customerId?: number;

    @ManyToOne(() => Customer, (customer) => customer.deliveries)
    @JoinColumn({ name: 'customer_id'})
    customer: Customer;

    @Column({ name: 'delivery_note_id', nullable: true})
    deliveryNoteId?: number;

    @OneToOne(() => DeliveryNote)
    @JoinColumn({ name: 'delivery_note_id'})
    deliveryNote: DeliveryNote;

    @Column({ name: 'mission_id'})
    missionId: number;

    @ManyToOne(() => Mission, mission => mission.deliveries)
    @JoinColumn({ name: 'mission_id'})
    mission: Mission;

    @Column()
    rank: number;

    @Column()
    date: Date;

    @Column({ name: 'expected_arrival_time', type: 'timestamptz', nullable: true})
    expectedArrivalTime: Date | null;

    // Priorité : valeur du référentiel DELIVERY_PRIORITY
    @Column({ name: 'priority_id', nullable: true })
    priority: number;

    @ManyToOne(() => ReferentialValues)
    @JoinColumn({ name: 'priority_id' })
    priorityValue?: ReferentialValues;

    // Statut : valeur du référentiel DELIVERY_STATUS
    @Column({ name: 'status_id', nullable: true })
    status: number;

    @ManyToOne(() => ReferentialValues)
    @JoinColumn({ name: 'status_id' })
    statusValue?: ReferentialValues;

    /** @deprecated anciens ids fixes, recopiés dans priority_id / status_id au démarrage ; colonnes à supprimer */
    @Column({ name: 'priority', type: 'int', nullable: true, select: false })
    legacyPriority?: number | null;

    /** @deprecated voir legacyPriority */
    @Column({ name: 'status', type: 'int', nullable: true, select: false })
    legacyStatus?: number | null;

    @Column({ name: 'recipient_name' })
    recipientName: string;

    @Column({ name: 'recipient_phone' })
    recipientPhone: string;

    @Column({ name: 'recipient_address_longitude', type:'double precision' })
    recipientAddressLongitude: number;

    @Column({ name: 'recipient_address_latitude', type:'double precision' })
    recipientAddressLatitude: number;

    @Column({ name: 'delivery_address'})
    Delivery_address: string;

    @Column({ name: 'arrived_at', type: 'timestamptz', nullable: true})
    arrivedAt: Date | null;

    @Column({ name: 'arrival_latitude', type: 'double precision', nullable: true })
    arrivalLatitude: number | null;

    @Column({ name: 'arrival_longitude', type: 'double precision', nullable: true })
    arrivalLongitude: number | null;

    @Column({ name: 'arrival_accuracy', type: 'double precision', nullable: true })
    arrivalAccuracy: number | null;

    @Column({ name: 'arrival_distance', type: 'double precision', nullable: true })
    arrivalDistance: number | null;

    // ---------------------------------

    // Signature électronique du destinataire (PNG envoyé par le mobile, POST /delivery/:id/signature) :
    // id de la pièce jointe incident_attachement (sans incident). Obligatoire pour la clôture.
    @Column({ name: 'signature_id', type: 'int', nullable: true })
    signature: number | null;

    @Column({ name: 'is_closed', default: false })
    isClosed: boolean;

    @Column({ name: 'is_closed_at', type:'timestamptz', nullable: true})
    closedAt: Date;

    @Column({ name: 'closure_latitude', type: 'double precision', nullable: true })
    closureLatitude: number | null;

    @Column({ name: 'closure_longitude', type: 'double precision', nullable: true })
    closureLongitude: number | null;

    @Column({ name: 'closure_accuracy', type: 'double precision', nullable: true })
    closureAccuracy: number | null;


    private setExpectedArrivalTime(time: Date){

        if (time && time < new Date()) {
            throw new BadRequestException("L'heure d'arrivée prévue est déjà passée");
        }

        this.expectedArrivalTime = time;
    }

}