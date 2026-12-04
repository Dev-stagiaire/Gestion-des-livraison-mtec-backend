import { Check, Column, Entity, JoinColumn, ManyToOne, OneToOne, Unique } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { User } from "../../user/entities/user.entity";
import { Mission } from "./mission.entity";

@Entity('mission_validation')
@Unique(['missionId', 'type', 'validationDate'])
@Check(`"type" IN ('closure', 'delivery_plan')`)
export class MissionValidation extends BaseEntity{

    @Column({ name: 'mission_id' })
    missionId: number;

    @ManyToOne(() => Mission)
    @JoinColumn({ name: 'mission_id'})
    mission: Mission;

    @Column({type: 'varchar', length:20  })
    type: "closure" | "delivery_plan"

    @Column({ name: 'validate_by'})
    validatedBy: number;

    @ManyToOne(() => User)
    @JoinColumn({ name: 'validate_by'})
    validatedByUser: User;

    @Column({ name: 'validated_at', type: 'timestamptz'})
    validatedAt: Date;

    @Column({ name: 'validated_date', type: 'date'})
    validationDate: string;
}