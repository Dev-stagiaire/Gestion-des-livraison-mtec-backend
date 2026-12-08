import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany, Unique } from "typeorm";
import { DeliveryNoteLine } from "./delivery-note-line.entity";
import { BaseEntity } from "../../base.entity";
import { User } from "../../user/entities/user.entity";
import { Customer } from "../../customer/entities/customer.entity";
import { ReferentialValues } from "../../referentials/entities/referential-values.entity";

@Entity("delivery_note")
export class DeliveryNote extends BaseEntity{

    @Index({ unique: true})
    @Column({ name: "ebp_id"})
    ebpId: string;

    @Column({ name: "document_number"})
    documentNumber: string;

    @Column({ type: "timestamptz", name: "document_date"})
    documentDate: Date;

    @Column({ name: "document_type", nullable: true})
    documentType: string;

    @Column({ name: "ebp_updated_at", type: "timestamptz"})
    ebpUpdatedAt: Date;

    @Column({ name: 'customer_id'})
    customerId: number;

    @ManyToOne(() => Customer, {eager: true})
    @JoinColumn({ name: 'customer_id'})
    customer: Customer;

    // Nom du client au moment de l'import (était typé number, donc colonne entière : impossible d'y mettre un nom)
    @Column({ name: 'customer_name', type: 'varchar', nullable: true})
    customerName: string | null;

    @Column({ type: "float", name: "total_weight", nullable: true })
    totalWeight: number | null;

    @Column({ type: "float", name: "total_volume", nullable: true })
    totalVolume: number | null;

    @Column({ type: "float", name: "total_net_weight", nullable: true })
    totolNetWeight: number | null;

    @Column({ type: "timestamptz", name: "delivery_date"})
    deliveryDate: Date;

    @Column({ name: "delivery_address"})
    deliveryAddress: string;

    @Column({ name: "delivery_state", type: 'varchar', nullable: true})
    deliveryState: string | null;

    @Column({ name: 'delivery_latitude', type: 'float', nullable: true })
    deliveryLatitude: number | null;

    @Column({ name: 'delivery_longitude', type: 'float', nullable: true })
    deliveryLongitude: number | null;

    @Column({ name: 'delivery_contact_name', type: 'varchar', nullable: true })
    deliveryContact_Name: string | null;

    @Column({ name: 'delivery_contact_phone', type: 'varchar', nullable: true })
    deliveryContact_Phone: string | null;

    @OneToMany(() => DeliveryNoteLine, (l) => l.deliveryNote)
    @JoinColumn({ name: "delivery_note_line_ids"})
    lines: DeliveryNoteLine[];

    // Statut : valeur du référentiel DELIVERY_NOTE_STATUS ; un bon importé d'EBP est « PENDING » tant qu'il n'est pas reçu
    @Column({ name: 'status_id', nullable: true })
    status: number;

    @ManyToOne(() => ReferentialValues)
    @JoinColumn({ name: 'status_id' })
    statusValue?: ReferentialValues;

    // Priorité : valeur du référentiel DELIVERY_PRIORITY ; « NORMAL » par défaut
    @Column({ name: 'priority_id', nullable: true })
    priority: number;

    @ManyToOne(() => ReferentialValues)
    @JoinColumn({ name: 'priority_id' })
    priorityValue?: ReferentialValues;

    /** @deprecated anciens ids fixes, recopiés dans status_id / priority_id au démarrage ; colonnes à supprimer */
    @Column({ name: 'status', type: 'int', nullable: true, select: false })
    legacyStatus?: number | null;

    /** @deprecated voir legacyStatus */
    @Column({ name: 'priority', type: 'int', nullable: true, select: false })
    legacyPriority?: number | null;

    // Réception : vide tant que le bon n'est pas reçu (colonnes obligatoires auparavant : l'import EBP échouait)
    @Column({ name: "is_received", default: false })
    isReceiced: boolean;

    @Column({ name: "received_at", type: 'timestamptz', nullable: true })
    receivedAt: Date | null;

    @Column({ name: "received_by", nullable: true })
    receivedBy: number | null;

    @ManyToOne(() => User, { nullable: true })
    @JoinColumn({ name: "received_by"})
    receivedByUser: User;
}