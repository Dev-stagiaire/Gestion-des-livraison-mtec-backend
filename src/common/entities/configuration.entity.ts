import { Column, Entity, JoinColumn, ManyToOne } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { ExternalService } from "./ExternalService.entity";

@Entity('configuration')
export class Configuration extends BaseEntity{

    @Column({ name: 'external_service_id' })
    externalServiceId: number;

    @ManyToOne(() => ExternalService, { eager: true, nullable: false})
    @JoinColumn()
    externalService: ExternalService;

    @Column()
    name: string;

    @Column()
    value: string
}