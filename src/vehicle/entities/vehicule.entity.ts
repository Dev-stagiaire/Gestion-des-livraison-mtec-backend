
import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { ReferentialValues } from "../../referentials/entities/referential-values.entity";

@Entity("vehicle")
export class Vehicle extends BaseEntity {

    @Column({ nullable: true })
    immatriculation!: string;

    // Type : valeur du référentiel VEHICLE_TYPE
    @Column({ name: "type_id", nullable: true })
    typeId!: number;

    @ManyToOne(() => ReferentialValues)
    @JoinColumn({ name: "type_id" })
    type?: ReferentialValues;

    /** @deprecated ancien type libre, sans correspondance : non recopié dans type_id ; colonne à supprimer */
    @Column({ name: "typeId", type: 'int', nullable: true, select: false })
    legacyTypeId?: number | null;

    @Column({ nullable: true })
    marque!: string;

    @Column({ name: "charge supportée", nullable: true })
    charge_supportee!: string;

    // Capacité de chargement (champs de l'interface Vehicle du frontend) : utilisée pour le taux de
    // remplissage et le contrôle de place lors de l'ajout de bons de livraison à une mission.
    // null = capacité non renseignée (pas de contrôle sur cette dimension).
    @Column({ name: "payload_capacity", type: "float", nullable: true })
    payload_capacity!: number | null;   // kg

    @Column({ name: "cargo_volume", type: "float", nullable: true })
    cargo_volume!: number | null;       // m³

    @Column({ nullable: true })
    consommation!: string;

    // Statut : valeur du référentiel VEHICLE_STATUS
    @Column({ name: "status_id", nullable: true })
    statusId!: number;

    @ManyToOne(() => ReferentialValues)
    @JoinColumn({ name: "status_id" })
    status?: ReferentialValues;

    /** @deprecated ancien id fixe, recopié dans status_id au démarrage ; colonne à supprimer */
    @Column({ name: "statusId", type: 'int', nullable: true, select: false })
    legacyStatusId?: number | null;

    @Column({ type: "bigint", nullable: true })
    odo!: number;

    @Column({ nullable: true })
    name!: string;

    @Column({ nullable: true })
    imei!: string;

    @Column({ nullable: true })
    port!: string;

    @Column({ nullable: true })
    ip!: string;

    @Column({ nullable: true })
    active!: boolean;

    @Column({ nullable: true })
    expire!: boolean;

    @Column({ nullable: true })
    expire_dt!: Date;

    @Column({ nullable: true })
    device!: string;

    @Column({ nullable: true })
    sim_number!: string;

    @Column({ nullable: true })
    model!: string;

    @Column({ nullable: true })
    vin!: string;

    @Column({ unique: true, nullable: true })
    plate_number!: string;
}
