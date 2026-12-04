import { Column, Entity } from "typeorm";
import { BaseEntity } from "../../base.entity";

@Entity('external_service')
export class ExternalService extends BaseEntity{

    @Column({ name: 'name', unique: true})
    name: string;
}