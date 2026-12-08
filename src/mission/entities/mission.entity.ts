import { Column, Entity, JoinColumn, ManyToOne, OneToMany } from "typeorm";
import { BaseEntity } from "../../base.entity";
import { Driver } from "../../drivers/entities/driver.entity";
import { Vehicle } from "../../vehicle/entities/vehicule.entity";
import { ReferentialValues } from "../../referentials/entities/referential-values.entity";
import { Delivery } from "../../delivery/entities/delivery.entity";
import { Route } from "./route.entity";

@Entity("mission")
export class Mission extends BaseEntity{

  @Column({ name: 'reference'})
  reference: string; 

  @Column({ name: 'driver_id'})
  driverId: number;

  @ManyToOne(() => Driver, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'driver_id' })
  driver: Driver;
 
  @ManyToOne(() => Vehicle, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'vehicle_id' })
  vehicle: Vehicle;

  @Column({ name: 'vehicle_id' })
  vehicleId: number;
 
  @Column({ type: 'date' })
  date: Date;

  @Column({ name: 'planned_departure_time', type: 'timestamptz', nullable: true })
  plannedDepartureTime: Date | null;
 
  @Column({ name: 'departure_time', type: 'timestamptz', nullable: true })
  departureTime: Date | null;

  @Column({ name: 'departure_latitude', type: 'double precision', nullable: true })
  departureLatitude: number;

  @Column({ name: 'departure_longitude', type: 'double precision', nullable: true })
  departureLongitude: number;
 
  @Column({ name: 'return_time', type: 'timestamp', nullable: true })
  returnTime: Date | null;

  @Column({ name: 'return_latitude', type: 'double precision', nullable: true })
  returnLatitude: number;

  @Column({ name: 'return_longitude', type: 'double precision', nullable: true })
  returnLongitude: number;
 
  // Statut : valeur du référentiel MISSION_STATUS (colonne mission_status_id : status_id est l'ancienne)
  @Column({ name: 'mission_status_id', nullable: true })
  statusId: number;

  @ManyToOne(() => ReferentialValues)
  @JoinColumn({ name: 'mission_status_id'})
  status: ReferentialValues;

  /** @deprecated id de l'ancienne table mission_status, recopié dans mission_status_id au démarrage ; colonne à supprimer */
  @Column({ name: 'status_id', type: 'int', nullable: true, select: false })
  legacyStatusId?: number | null;
 
  @Column({ name: 'estimated_distance_km', type: 'float', default: 0 })
  estimatedDistanceKm: number;
 
  @Column({ name: 'estimated_duration_min', type: 'int', default: 0 })
  estimatedDurationMin: number;
 
  @Column({ name: 'estimated_fuel_l', type: 'float', default: 0 })
  estimatedFuelL: number;
 
  // Taux de remplissage en pourcentage (0 à 100)
  @Column({ name: 'fill_rate', type: 'float', default: 0 })
  fillRate: number;
 
  @Column({ name: 'total_weight_kg', type: 'float', default: 0 })
  totalWeightKg: number;
 
  @Column({ name: 'departure_mileage_km', type: 'float', nullable: true })
  departureMileageKm: number | null;
 
  @Column({ name: 'return_mileage_km', type: 'float', nullable: true })
  returnMileageKm: number | null;
 
  @Column({ type: 'text', nullable: true })
  observation: string | null;
 
  @Column({ name: 'is_accepted', type: 'boolean', default: false })
  isAccepted: boolean;

  @Column({ name: 'accepted_at', type: 'timestamptz', nullable: true})
  acceptedAt: Date;

  @Column({ name: 'is_closed', default: false })
  isClosed: boolean;

  @Column({ name: 'is_closed_at', type:'timestamp', nullable: true })
  closedAt: Date;

  @OneToMany(() => Delivery, delivery => delivery.mission)
  deliveries: Delivery[];

  // Itinéraires les plus courts (départ de la mission -> chaque livraison) : ordre de la tournée
  @OneToMany(() => Route, route => route.mission)
  routes: Route[];
}
