import { Column, Entity } from "typeorm";
import { BaseEntity } from "../../base.entity";

// Siège : adresse et position (point de départ et de retour des tournées)
@Entity('head_offices')
export class HeadOffice extends BaseEntity{

    @Column({ name: 'name'})
    name: string;

    @Column({ name: 'address'})
    address: string;

    @Column({ name: 'latitude', type: 'double precision'})
    latitude: number;

    @Column({ name: 'longitude', type: 'double precision'})
    longitude: number;
}
