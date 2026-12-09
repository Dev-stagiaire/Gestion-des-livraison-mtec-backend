import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CreateDeliveryDto } from './dto/create-delivery.dto';
import { UpdateDeliveryDto } from './dto/update-delivery.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { Delivery } from './entities/delivery.entity';
import { Brackets, EntityManager, In, IsNull, LessThan, Not, Repository, SelectQueryBuilder } from 'typeorm';
import { FilterDeliveryDto } from './dto/filter-delivery-dto';
import { TimezoneService } from '../common/timezone.service';
import { distanceInMeters } from '../common/utils/harversine';
import { getDayRange } from '../common/utils/date.util';
import { DeliveryEventDto } from './dto/delivery-event.dto';
import { Mission } from '../mission/entities/mission.entity';
import { Driver } from '../drivers/entities/driver.entity';
import { Customer } from '../customer/entities/customer.entity';
import { DeliveryNote } from '../delivery-note/entities/delivery-note.entity';
import { ReferentialsService } from '../referentials/referentials.service';
import { DELIVERY_NOTE_STATUS_CODE, DELIVERY_STATUS_CODE, PRIORITY_CODE, REFERENTIAL } from '../referentials/referential-codes.const';
import { ScopeService } from '../auth/access/scope.service';
import { Scope } from '../auth/access/scope.types';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { Route } from '../mission/entities/route.entity';

@Injectable()
export class DeliveryService {

  constructor(

      @InjectRepository(Delivery)
      private readonly deliveryRepository: Repository<Delivery>,

      @InjectRepository(Mission)
      private readonly missionRepository: Repository<Mission>,

      @InjectRepository(Driver)
      private readonly driverRepository: Repository<Driver>,

      @InjectRepository(Customer)
      private readonly customerRepository: Repository<Customer>,

      @InjectRepository(DeliveryNote)
      private readonly deliveryNoteRepository: Repository<DeliveryNote>,

      private timezoneService: TimezoneService,

      private readonly referentialsService: ReferentialsService,

      private readonly scopeService: ScopeService,

      @InjectRepository(Route)
      private readonly routeRepository: Repository<Route>,

      private readonly httpService: HttpService,
  ){}

  private readonly logger = new Logger(DeliveryService.name);
  private readonly geofenceMeters = Number(process.env.GEOFENCE) || 50;

  /** Statuts d'une livraison : valeurs du référentiel DELIVERY_STATUS. */
  getStatuses() {
    return this.referentialsService.findValuesByCode(REFERENTIAL.DELIVERY_STATUS);
  }

  /**
   * Livraison saisie à la main, ajoutée en fin de tournée de la mission.
   * 404 mission ou client introuvable, 409 mission clôturée.
   */
  async create(createDeliveryDto: CreateDeliveryDto) {
    const mission = await this.missionRepository.findOneBy({ id: createDeliveryDto.missionId });
    if (!mission) throw new NotFoundException(`Mission ${createDeliveryDto.missionId} not found`);
    if (mission.isClosed) throw new ConflictException(`Mission ${mission.id} is closed`);

    const customer = await this.customerRepository.findOneBy({ id: createDeliveryDto.customerId });
    if (!customer) throw new NotFoundException(`Customer ${createDeliveryDto.customerId} not found`);

    await this.referentialsService.assertValue(REFERENTIAL.DELIVERY_PRIORITY, createDeliveryDto.priority, 'priority');
    const priority = createDeliveryDto.priority ?? await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_PRIORITY, PRIORITY_CODE.NORMAL);
    const status = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_STATUS, DELIVERY_STATUS_CODE.PLANNED);

    const last = await this.deliveryRepository
        .createQueryBuilder('d')
        .select('MAX(d.rank)', 'max')
        .where('d.missionId = :missionId', { missionId: mission.id })
        .getRawOne<{ max: number | null }>();

    // Bon déjà planifié puis abandonné : sa livraison est réutilisée (même id, même référence)
    const reused = createDeliveryDto.deliveryNoteId
        ? (await this.restoreAbandoned(this.deliveryRepository.manager, [createDeliveryDto.deliveryNoteId])).get(createDeliveryDto.deliveryNoteId)
        : undefined;

    const saved = await this.deliveryRepository.save(this.deliveryRepository.create({
        ...createDeliveryDto,
        ...(reused ? { id: reused } : { reference: `LIV-${randomUUID().slice(0, 8).toUpperCase()}` }),
        rank: Number(last?.max ?? 0) + 1,
        date: (createDeliveryDto.date ?? mission.date) as unknown as Date,
        expectedArrivalTime: createDeliveryDto.expectedArrivalTime ? new Date(createDeliveryDto.expectedArrivalTime) : null,
        priority,
        status,
        isClosed: false,
    }));

    await this.createRoute(mission, saved);

    return await this.findOne(saved.id);
  }

  /**
   * Livraisons abandonnées (suppression douce) des bons à replanifier : restaurées pour être réutilisées,
   * un bon n'ayant qu'une livraison (delivery_note_id unique). Renvoie l'id de la livraison de chaque bon.
   * manager : celui de la transaction en cours (MissionService.addDeliveryNote) ou du repository.
   */
  async restoreAbandoned(manager: EntityManager, deliveryNoteIds: number[]): Promise<Map<number, number>> {
    const abandoned = await manager.find(Delivery, {
        where: { deliveryNoteId: In(deliveryNoteIds), deleted_at: Not(IsNull()) },
        withDeleted: true,
    });
    if (abandoned.length) await manager.restore(Delivery, { id: In(abandoned.map((delivery) => delivery.id)) });
    return new Map(abandoned.map((delivery) => [delivery.deliveryNoteId as number, delivery.id]));
  }

  /**
   * Tronçon de la tournée (itinéraire le plus court, service routing) jusqu'à la livraison : depuis la livraison
   * de rang précédent dans la mission, ou depuis le départ de la mission pour la première
   * (départ -> livraison 1, livraison 1 -> livraison 2, ...). Les rangs ne changent pas.
   * Sans point de départ ou si le service routing échoue : livraison gardée sans itinéraire, erreur journalisée.
   * Les estimations de la mission sont calculées depuis ses itinéraires (MissionService.findOne).
   */
  async createRoute(mission: Mission, delivery: Delivery): Promise<void> {
    const previous = await this.deliveryRepository.findOne({
        where: { missionId: mission.id, rank: LessThan(delivery.rank) },
        order: { rank: 'DESC' },
    });
    const start = previous
        ? { latitude: previous.recipientAddressLatitude, longitude: previous.recipientAddressLongitude }
        : { latitude: mission.departureLatitude, longitude: mission.departureLongitude };

    if (start.latitude == null || start.longitude == null) {
        this.logger.warn(`Mission ${mission.id} sans point de départ : pas d'itinéraire pour la livraison ${delivery.id}`);
        return;
    }
    if (!process.env.ROUTING_URL) {
        this.logger.error(`Variable ROUTING_URL manquante dans .env : pas d'itinéraire pour la livraison ${delivery.id}`);
        return;
    }

    try {
        const response = await firstValueFrom(this.httpService.post<Pick<Route, 'path' | 'distance' | 'duration'>>(
            `${process.env.ROUTING_URL}/routing/shortestRoute`,
            {
                points: [
                    start,
                    { latitude: delivery.recipientAddressLatitude, longitude: delivery.recipientAddressLongitude },
                ],
            },
        ));
        const { path, distance, duration } = response.data;
        await this.routeRepository.save(this.routeRepository.create({ path, distance, duration, deliveryId: delivery.id, missionId: mission.id }));
    } catch (error) {
        this.logger.error(`Itinéraire de la livraison ${delivery.id} (mission ${mission.id}) non calculé : ${(error as Error).message}`);
    }
  }

  /**
   * Livraisons filtrées et paginées. startDate / endDate : jours (inclus) du fuseau de l'application.
   * driverId : chauffeur de la mission de la livraison.
   * Visibilité (ScopeService) : chauffeur → livraisons de ses missions ; client → ses livraisons.
   */
  async filterDelivery(filterDeliveryDto: FilterDeliveryDto, userId: number) {

      const scope = await this.scopeService.getScope(userId);

      const searchTerm = filterDeliveryDto.searchTerm?.trim();
      const { statusId, driverId, startDate, endDate, limit, offset } = filterDeliveryDto;

      const baseQuery = this.deliveryRepository.createQueryBuilder('d')
                                                .leftJoinAndSelect('d.mission', 'm')
                                                .leftJoinAndSelect('d.deliveryNote', 'dn')
                                                .leftJoinAndSelect('d.customer', 'c');

      // Visibilité d'abord (andWhere) : les OR de la recherche restent dans leur Brackets
      this.applyDeliveryScope(baseQuery, scope);

      if(searchTerm){
          // % et _ saisis par l'utilisateur sont cherchés tels quels
          const escapedTerm = searchTerm.replace(/[\\%_]/g, '\\$&');
          baseQuery.andWhere(
            new Brackets((query) => {
                query.where('d.reference ILIKE :searchTerm')
                      .orWhere('d.Delivery_address ILIKE :searchTerm')
                      .orWhere('d.recipientName ILIKE :searchTerm')
                      .orWhere('dn.documentNumber ILIKE :searchTerm')
                      .orWhere('dn.customerName ILIKE :searchTerm')
                      .orWhere('c.name ILIKE :searchTerm')
            }),
            { searchTerm: `%${escapedTerm}%`}
          )
      }

      if (statusId) {
          baseQuery.andWhere('d.status = :statusId', {statusId});
      }

      if (driverId) {
          baseQuery.andWhere('m.driverId = :driverId', {driverId});
      }

      if (startDate || endDate) {
          const timezone = await this.timezoneService.getTimezone();
          if (startDate) baseQuery.andWhere('d.date >= :rangeStart', { rangeStart: getDayRange(timezone, startDate).start });
          if (endDate) baseQuery.andWhere('d.date < :rangeEnd', { rangeEnd: getDayRange(timezone, endDate).end });
      }

      const [data, total] = await baseQuery
                                  .orderBy('d.date', 'DESC')
                                  .addOrderBy('d.missionId', 'ASC')
                                  .addOrderBy('d.rank', 'ASC')
                                  .take(limit)
                                  .skip(offset)
                                  .getManyAndCount();

      return{
        data: data,
        total: total,
        limit,
        offset
      }
  }

  /**
   * userId : compte connecté (routes de lecture), livraison hors de sa visibilité : 404.
   * Sans userId : appels internes (après création, modification…), sans restriction.
   */
  async findOne(id: number, userId?: number) {
    const scope = userId !== undefined ? await this.scopeService.getScope(userId) : undefined;
    if (scope && !(await this.isVisible(id, scope))) throw new NotFoundException(`Delivery ${id} not found`);

    const delivery = await this.deliveryRepository.findOne({
      where: { id },
      // Véhicule et chauffeur de la mission : fiche de livraison (sans le compte utilisateur du chauffeur)
      relations: { deliveryNote: true, customer: true, mission: { driver: true, vehicle: true } },
    });

    if (!delivery) throw new NotFoundException(`Delivery ${id} not found`);

    return delivery;
  }

  //   ------------------------ Visibilité (ScopeService) ------------------------------

  /** Chauffeur : livraisons de ses missions ; client : ses livraisons ; all : aucune restriction. */
  private applyDeliveryScope(query: SelectQueryBuilder<Delivery>, scope: Scope) {
    if (scope.type === 'driver') {
      query.andWhere('d.missionId IN (SELECT sm.id FROM mission sm WHERE sm.driver_id = :scopeDriverId)', { scopeDriverId: scope.driverId });
    }
    if (scope.type === 'customer') {
      query.andWhere('d.customerId = :scopeCustomerId', { scopeCustomerId: scope.customerId });
    }
  }

  private async isVisible(deliveryId: number, scope: Scope): Promise<boolean> {
    const query = this.deliveryRepository.createQueryBuilder('d').where('d.id = :deliveryId', { deliveryId });
    this.applyDeliveryScope(query, scope);
    return (await query.getCount()) > 0;
  }

  /** 409 si la livraison est clôturée. */
  async update(id: number, updateDeliveryDto: UpdateDeliveryDto) {
    const delivery = await this.deliveryRepository.findOneBy({ id });
    if (!delivery) throw new NotFoundException(`Delivery ${id} not found`);
    if (delivery.isClosed) throw new ConflictException(`Delivery ${id} is closed`);

    if (updateDeliveryDto.customerId !== undefined && !(await this.customerRepository.existsBy({ id: updateDeliveryDto.customerId }))) {
      throw new NotFoundException(`Customer ${updateDeliveryDto.customerId} not found`);
    }
    await this.referentialsService.assertValue(REFERENTIAL.DELIVERY_PRIORITY, updateDeliveryDto.priority, 'priority');

    const { expectedArrivalTime, date, ...fields } = updateDeliveryDto;
    Object.assign(delivery, fields);
    if (expectedArrivalTime !== undefined) delivery.expectedArrivalTime = new Date(expectedArrivalTime);
    if (date !== undefined) delivery.date = date as unknown as Date;
    await this.deliveryRepository.save(delivery);
    return await this.findOne(id);
  }

  /** Suppression douce ; 409 si la livraison est clôturée (elle fait partie de l'historique). */
  async remove(id: number): Promise<void> {
    const delivery = await this.deliveryRepository.findOneBy({ id });
    if (!delivery) throw new NotFoundException(`Delivery ${id} not found`);
    if (delivery.isClosed) throw new ConflictException(`Delivery ${id} is closed`);
    await this.deliveryRepository.softDelete(id);
  }

  /**
   * Arrivée ou clôture sur site, déclarée par le chauffeur de la mission (compte connecté).
   * Arrivée : livraison « en cours » ; clôture : livraison « réussie » et bon de livraison « livré ».
   */
  async eventAtSite(type: "arrival" | "closure", deliveryId: number, deliveryEventDto: DeliveryEventDto, userId: number){

        const delivery = await this.deliveryRepository.findOneBy({ id: deliveryId});

        if (!delivery) {
            throw new NotFoundException(`Delivery ${deliveryId} not found`);
        }
        if (delivery.status === await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_STATUS, DELIVERY_STATUS_CODE.CANCELLED)) {
            throw new ConflictException(`Delivery ${deliveryId} is cancelled`);
        }

        const missionId = delivery.missionId;
        const mission = await this.missionRepository.findOneBy({ id: missionId});
        if (!mission) throw new NotFoundException(`Mission ${missionId} not found`);

        // mission.driverId est l'id du chauffeur ; le jeton porte l'id de l'utilisateur (comparés directement auparavant)
        const driver = await this.driverRepository.findOneBy({ id: mission.driverId });
        if (!driver || driver.userId !== userId){
            throw new ForbiddenException('Only the driver of the mission can declare this event');
        }

        const occurredAt = new Date(deliveryEventDto.occurredAt);
        if (occurredAt.getTime() > Date.now() + 5 * 60 * 1000) {
          throw new BadRequestException(`${type} time is in the future`);
        }

        if (type === 'arrival') {

          if (delivery.arrivedAt) throw new ConflictException('arrival already recorded');
        }
        else {

          if (delivery.closedAt) throw new ConflictException('closure already recorded');

          if (!delivery.arrivedAt) throw new BadRequestException('closure requires an arrival');

          if (occurredAt < delivery.arrivedAt) {
            throw new BadRequestException('closure cannot be before arrival');
          }
        }

        if (delivery.recipientAddressLatitude == null || delivery.recipientAddressLongitude == null) {
          throw new BadRequestException('Delivery has no coordinates');
        }

        const distance = distanceInMeters(
          { latitude: delivery.recipientAddressLatitude, longitude: delivery.recipientAddressLongitude },
          { latitude: deliveryEventDto.latitude, longitude: deliveryEventDto.longitude },
        );

        if (distance > this.geofenceMeters) {
          throw new UnprocessableEntityException(
            `Outside the zone: ${Math.round(distance)} m (max ${this.geofenceMeters} m)`,
          );
        }

        if(type === "arrival"){

          delivery.arrivedAt = occurredAt;
          delivery.arrivalLatitude =  deliveryEventDto.latitude;
          delivery.arrivalLongitude = deliveryEventDto.longitude;
          delivery.arrivalAccuracy = deliveryEventDto.accuracy ?? null;
          delivery.arrivalDistance = Math.round(distance * 10) / 10;
          delivery.status = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_STATUS, DELIVERY_STATUS_CODE.IN_PROGRESS);
        }

        if(type === "closure"){

          delivery.closedAt = occurredAt;
          delivery.closureLatitude =  deliveryEventDto.latitude;
          delivery.closureLongitude = deliveryEventDto.longitude;
          delivery.closureAccuracy = deliveryEventDto.accuracy ?? null;
          delivery.isClosed = true;
          delivery.status = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_STATUS, DELIVERY_STATUS_CODE.SUCCEEDED);
        }

        try {
          const saved = await this.deliveryRepository.save(delivery);
          if (type === 'closure' && delivery.deliveryNoteId) {
            const deliveredId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_NOTE_STATUS, DELIVERY_NOTE_STATUS_CODE.DELIVERED);
            await this.deliveryNoteRepository.update(delivery.deliveryNoteId, { status: deliveredId });
          }
          return saved;
        } catch (error) {
          this.logger.error(`Échec de l'enregistrement de la livraison ${delivery.id}`, (error as Error).stack);
          throw error;
        }
  }
}
