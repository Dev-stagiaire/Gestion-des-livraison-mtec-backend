import { Column, Entity, JoinColumn, OneToMany, OneToOne } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { User } from "../../user/entities/user.entity";
import { Delivery } from "../../delivery/entities/delivery.entity";

@Entity('customers')
export class Customer extends BaseEntity{

    // Unique: required by the ON CONFLICT (ebp_id) upsert of the EBP import. NULLs stay allowed (manual customers).
    @Column({ name: 'ebp_id', nullable: true, unique: true})
    ebpId?: string;

    @Column({ name: 'ebp_updated_at', type: 'timestamptz', nullable: true})
    ebpUpdatedAt?: Date;

    @Column({ name: 'user_id', nullable: true})
    userId?: number;

    @OneToOne(() => User, { onDelete: 'CASCADE'})
    @JoinColumn({ name: 'user_id'})
    user: User;

    @Column()
    name: string;

    @Column()
    address: string;

    @Column()
    phone: string;

    @Column()
    email: string;

    @Column({ nullable: true })
    civility?: string;

    @Column({ nullable: true })
    company?: string;

    @Column()
    country: string;

    @Column()
    city: string;

    @Column()
    postCode: string;

    @Column({ type: 'double precision'})
    latitude: number;

    @Column({ type: 'double precision'})
    longitude: number;

    @OneToMany(() => Delivery, (delivery) => delivery.customer)
    deliveries: Delivery[];
}
