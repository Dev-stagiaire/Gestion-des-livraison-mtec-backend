import { Column, Entity, OneToMany } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { Configuration } from "./configuration.entity";

@Entity('external_service')
export class ExternalService extends BaseEntity{

    @Column({ name: 'name', unique: true})
    name: string;

    @OneToMany(() => Configuration, (config) => config.externalService)
    configurations: Configuration[];
}