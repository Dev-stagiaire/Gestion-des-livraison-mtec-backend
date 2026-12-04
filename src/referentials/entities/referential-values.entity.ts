import { Column, Entity, JoinColumn, ManyToOne, Unique } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { Referential } from "./referential.entity";

// code et name sont uniques dans un même référentiel (PLANNED existe pour la livraison, le bon et la mission)
@Entity('referential_values')
@Unique(['referentialId', 'code'])
@Unique(['referentialId', 'name'])
export class ReferentialValues extends BaseEntity{

    @Column({ name: 'referential_id'})
    referentialId: number;

    @ManyToOne(() => Referential, (referential) => referential.referentialValues)
    @JoinColumn({ name: 'referential_id'})
    referential: Referential;

    @Column()
    code: string;

    @Column()
    name: string;
}
