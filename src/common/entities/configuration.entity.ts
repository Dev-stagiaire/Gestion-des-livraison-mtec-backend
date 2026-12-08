import { Column, Entity, JoinColumn, ManyToOne } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { ExternalService } from "./ExternalService.entity";

@Entity('configuration')
export class Configuration extends BaseEntity{

    @Column({ name: 'external_service_id' , nullable: false})
    externalServiceId: number;

    @ManyToOne(() => ExternalService, (service) => service.configurations)
    @JoinColumn({ name: 'external_service_id' })
    externalService: ExternalService;

    @Column()
    name: string;

    @Column()
    value: string
}