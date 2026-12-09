import { Column, Entity, JoinColumn, ManyToOne } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { Incident } from "./incident.entity";

@Entity('incident_attachement')
export class IncidentAttachement extends BaseEntity{ 

    @Column({  name: 'check_local_id', type:'uuid', unique: true})
    checkLocalId: string

    @Column({ name: 'incident_id', nullable: true})
    incidentId: number;

    @ManyToOne(() => Incident, (incident) => incident.attachements, { onDelete: 'CASCADE'})
    @JoinColumn({ name: 'incident_id'})
    incident: Incident;

    @Column()
    fileName: string;

    @Column()
    mimeType: string;

    // Les photos sont sur disque (uploads/incidents/<fileName>) : colonne facultative (obligatoire, elle faisait
    // échouer chaque ajout de photo)
    @Column({ name: 'file_data', type: 'bytea', select: false, nullable: true })
    fileData?: Buffer;
}