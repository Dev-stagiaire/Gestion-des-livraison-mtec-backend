import { Column, Entity, JoinColumn, ManyToOne, OneToMany, OneToOne } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { User } from "../../user/entities/user.entity";
import { ReferentialValues } from "../../referentials/entities/referential-values.entity";

@Entity('drivers')
export class Driver extends BaseEntity{

    @Column({ name: 'user_id'})
    userId: number

    @OneToOne(() => User, (u) => u.driver, { onDelete: 'CASCADE'})
    @JoinColumn({ name: 'user_id' })
    user: User;

    @Column({ name: 'name'})
    name: string;

    @Column()
    matricule: string;

    @Column()
    phone: string;

    @Column({ name: 'license_number'})
    licenseNumber: string;

    @Column({ name: 'license_validated'})
    licenseValidated: string;

    // Statut : valeur du référentiel DRIVER_STATUS
    @Column({ name: "status_id", nullable: true })
    statusId: number

    @ManyToOne(() => ReferentialValues)
    @JoinColumn({ name: 'status_id' })
    status?: ReferentialValues;

    /** @deprecated ancien id fixe, recopié dans status_id au démarrage ; colonne à supprimer */
    @Column({ name: "statusId", type: 'int', nullable: true, select: false })
    legacyStatusId?: number | null;

}
