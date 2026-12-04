import { Column, Entity, OneToMany } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { ReferentialValues } from "./referential-values.entity";

// Catégorie affichée dans la page Référentiels : statuts ou types
export const REFERENTIAL_KINDS = ['status', 'type'] as const;
export type ReferentialKind = typeof REFERENTIAL_KINDS[number];

@Entity('referentials')
export class Referential extends BaseEntity{

    @Column({ unique: true })
    code: string;

    @Column({ unique: true })
    name: string;

    @Column({ type: 'varchar', default: 'type' })
    kind: ReferentialKind;

    @OneToMany(() => ReferentialValues, (values) => values.referential)
    referentialValues: ReferentialValues[];
}
