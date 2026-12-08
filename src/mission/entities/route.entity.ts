import { Column, Entity, JoinColumn, ManyToOne } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { Mission } from "./mission.entity";
import { Delivery } from "../../delivery/entities/delivery.entity";

/**
 * Itinéraire le plus court proposé par le service routing (POST /routing/shortestRoute)
 * du point de départ de la mission jusqu'à une livraison ; même forme que l'interface Route du projet routing.
 */
@Entity("route")
export class Route extends BaseEntity {

    // Géométrie GeoJSON d'OSRM : { type: 'LineString', coordinates: [[longitude, latitude], ...] }
    @Column({ name: 'path', type: 'jsonb' })
    path: { type?: string; coordinates: [number, number][] };

    // Distance en mètres
    @Column({ name: 'distance', type: 'double precision' })
    distance: number;

    // Durée en secondes
    @Column({ name: 'duration', type: 'double precision' })
    duration: number;

    @Column({ name: 'delivery_id' })
    deliveryId: number;

    @ManyToOne(() => Delivery, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'delivery_id' })
    delivery: Delivery;

    @Column({ name: 'mission_id' })
    missionId: number;

    @ManyToOne(() => Mission, (mission) => mission.routes, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'mission_id' })
    mission: Mission;
}
