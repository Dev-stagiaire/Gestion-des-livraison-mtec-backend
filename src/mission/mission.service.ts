import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CreateMissionDto } from './dto/create-mission.dto';
import { UpdateMissionDto } from './dto/update-mission.dto';
import { Between, Brackets, DataSource, EntityManager, FindOptionsWhere, In, MoreThan, MoreThanOrEqual, Repository, SelectQueryBuilder } from 'typeorm';
import { Driver } from '../drivers/entities/driver.entity';
import { containsPattern } from '../common/utils/like.util';
import { Mission } from './entities/mission.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { Generic } from '../generic/generic.service';
import { FilterMissionDto } from './dto/filter-mission.dto';
import { Vehicle } from '../vehicle/entities/vehicule.entity';
import { Delivery } from '../delivery/entities/delivery.entity';
import { MissionValidation } from './entities/mission-validation.entity';
import { getDayRange } from '../common/utils/date.util';
import { TimezoneService } from '../common/timezone.service';
import { DateTime } from 'luxon';
import { DeliveryNote } from '../delivery-note/entities/delivery-note.entity';
import { ReferentialsService } from '../referentials/referentials.service';
import { DELIVERY_NOTE_STATUS_CODE, DELIVERY_STATUS_CODE, MISSION_STATUS_CODE, REFERENTIAL } from '../referentials/referential-codes.const';
import { CapacityPlan, MissionLoad, VehicleCapacity, fillRate, planDeliveryNotes, sumLoad } from './utils/mission-capacity';
import { DeliveryEventDto } from '../delivery/dto/delivery-event.dto';
import { distanceInMeters } from '../common/utils/harversine';
import { ScopeService } from '../auth/access/scope.service';
import { Scope } from '../auth/access/scope.types';
import { DeliveryService } from '../delivery/delivery.service';
import { LocationService } from '../location/location.service';
import { EventsService } from '../events/events.service';
import { MissionEventType } from '../events/events.types';
import { Route } from './entities/route.entity';
import { Incident } from '../incident/entities/incident.entity';
import { MissionMailService } from '../common/mail/mission-mail.service';

@Injectable()
export class MissionService {

  constructor(
        @InjectRepository(Mission)
        private readonly missionRepositry: Repository<Mission>,

        @InjectRepository(Delivery)
        private readonly deliveryRepositry: Repository<Delivery>,

        private readonly deliveryService: DeliveryService,

        @InjectRepository(MissionValidation)
        private readonly missionValidationRepository: Repository<MissionValidation>,

        private readonly generic: Generic,

        private readonly timezoneService: TimezoneService,

        private readonly dataSource: DataSource,

        private readonly referentialsService: ReferentialsService,

        private readonly scopeService: ScopeService,
        private readonly missionMail: MissionMailService,

        private readonly locationService: LocationService,

        private readonly eventsService: EventsService,
  ){}

  private readonly logger = new Logger(MissionService.name);
    private readonly geofenceMeters = Number(process.env.GEOFENCE) || 50;

  /** Statuts d'une mission : valeurs du référentiel MISSION_STATUS. */
  getStatuses() {
      return this.referentialsService.findValuesByCode(REFERENTIAL.MISSION_STATUS);
  }

  /**
   * Mission « planned » pour un chauffeur et un véhicule existants.
   * plannedDepartureTime (HH:MM) est l'heure locale du jour de la mission dans le fuseau de l'application.
   */
  // userId : planificateur qui crée la mission (createdBy), destinataire des mails de suivi
  async create(createMissionDto: CreateMissionDto, userId?: number) {
      // Données de la demande (pas de donnée sensible) : retrouvées dans le journal en cas d'échec
      const context = `chauffeur ${createMissionDto.driverId}, véhicule ${createMissionDto.vehicleId}, date ${createMissionDto.date}`
          + `, départ prévu ${createMissionDto.plannedDepartureTime ?? '-'}`
          + `, départ (${createMissionDto.departureLatitude}, ${createMissionDto.departureLongitude})`
          + `, retour (${createMissionDto.returnLatitude}, ${createMissionDto.returnLongitude})`;
      this.logger.log(`Création de mission : ${context}`);

      try {
          await this.assertDriverAndVehicle(createMissionDto.driverId, createMissionDto.vehicleId);

          // Bons sélectionnés : seuls ceux au statut « Reçu » donnent une livraison (les autres sont ignorés), ordre de la sélection
          const noteIds = createMissionDto.deliveryNoteIds ?? [];
          const receivedNoteId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_NOTE_STATUS, DELIVERY_NOTE_STATUS_CODE.RECEIVED);
          const found = noteIds.length
              ? await this.dataSource.getRepository(DeliveryNote).find({ where: { id: In(noteIds), status: receivedNoteId }, relations: { customer: true } })
              : [];
          const notes = noteIds.map((id) => found.find((note) => note.id === id)).filter((note): note is DeliveryNote => note !== undefined);

          // Contrôles avant toute création (deliveryService.create n'est pas dans une transaction) : coordonnées et place du véhicule
          const withoutPosition = notes.filter((note) => this.notePosition(note) === null);
          if (withoutPosition.length) {
              throw new UnprocessableEntityException(
                  `Delivery notes without GPS coordinates: ${withoutPosition.map((note) => note.id).join(', ')}`,
              );
          }
          const vehicle = await this.dataSource.getRepository(Vehicle).findOneBy({ id: createMissionDto.vehicleId });
          const plan = planDeliveryNotes(
              notes.map((note) => ({ id: note.id, weight: note.totalWeight, volume: note.totalVolume })),
              this.vehicleCapacity(vehicle),
              { weight: 0, volume: 0 },
          );
          if (plan.rejectedIds.length) {
              throw this.capacityException(plan, 'Pas assez de place dans le véhicule pour tous les bons sélectionnés');
          }

          // Une mission créée est « PLANNED »
          const statusId = await this.referentialsService.getValueId(REFERENTIAL.MISSION_STATUS, MISSION_STATUS_CODE.PLANNED);

          const saved = await this.missionRepositry.save(this.missionRepositry.create({
              reference: `MIS-${createMissionDto.date.replace(/-/g, '')}-${randomUUID().slice(0, 6).toUpperCase()}`,
              driverId: createMissionDto.driverId,
              vehicleId: createMissionDto.vehicleId,
              date: createMissionDto.date as unknown as Date,
              plannedDepartureTime: await this.localDateTime(createMissionDto.date, createMissionDto.plannedDepartureTime),
              observation: createMissionDto.observation ?? null,
              departureLatitude: createMissionDto.departureLatitude,
              departureLongitude: createMissionDto.departureLongitude,
              returnLatitude: createMissionDto.returnLatitude,
              returnLongitude: createMissionDto.returnLongitude,
              statusId,
              isAccepted: false,
              isClosed: false,
              createdBy: userId,
          }));
          this.logger.log(`Mission ${saved.reference} créée (id ${saved.id})`);

          // Une livraison par bon reçu : destinataire et adresse du bon, ceux du client seulement s'ils sont null.
          // Chaque bon passe à « Planifié » dès que sa livraison est créée (une erreur plus loin ne le laisse pas « Reçu »)
          const plannedNoteId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_NOTE_STATUS, DELIVERY_NOTE_STATUS_CODE.PLANNED);
          // Rangs proposés : du bon le plus proche du point de départ au plus éloigné
          for (const note of this.byDistanceFromDeparture(notes, createMissionDto)) {
              const position = this.notePosition(note) as { latitude: number; longitude: number };
              await this.deliveryService.create({
                  missionId: saved.id,
                  deliveryNoteId: note.id,
                  customerId: note.customerId,
                  priority: note.priority ?? undefined,
                  recipientName: note.deliveryContact_Name ?? note.customer?.name ?? '',
                  recipientPhone: note.deliveryContact_Phone ?? note.customer?.phone ?? '',
                  recipientAddressLatitude: position.latitude,
                  recipientAddressLongitude: position.longitude,
                  Delivery_address: note.deliveryAddress,
              });
              await this.dataSource.getRepository(DeliveryNote).update({ id: note.id }, { status: plannedNoteId });
          }

          if (notes.length) {
              // Poids et taux de remplissage de la mission recalculés
              await this.refreshMissionLoad(this.dataSource.manager, Object.assign(saved, { vehicle }));
              this.logger.log(`Mission ${saved.reference} : ${notes.length} livraison(s) créée(s) depuis les bons ${notes.map((note) => note.id).join(', ')}`);
          }

          // Mail au planificateur (non attendu, ne lève jamais)
          void this.missionMail.missionEvent(saved.id, 'created');

          return await this.findOne(saved.id);
      } catch (error) {
          // Erreur journalisée puis relancée : la réponse de l'API ne change pas
          this.logger.error(`Échec de la création de mission (${context}) : ${(error as Error).message}`, (error as Error).stack);
          throw error;
      }
  }

  /** Visibilité (ScopeService) : chauffeur → ses missions ; client → missions contenant au moins une de ses livraisons. */
  async filterMissions(filterMissionDto: FilterMissionDto, userId: number) {

      const scope = await this.scopeService.getScope(userId);

      const searchTerm = filterMissionDto.searchTerm?.trim();
      const { statusId, statusIds, driverId, startDate, endDate, isClosed, limit, offset } = filterMissionDto;

      // Relations : chauffeur, véhicule, statut (le véhicule était joint sans être sélectionné)
      const baseQuery = this.missionRepositry.createQueryBuilder('m')
                                                .leftJoinAndSelect('m.driver', 'd')
                                                .leftJoinAndSelect('m.vehicle', 'v')
                                                .leftJoinAndSelect('m.status', 's');

      // Visibilité d'abord (andWhere) : les OR de la recherche restent dans leur Brackets
      this.applyMissionScope(baseQuery, scope);

      if (searchTerm) {
          // d.license_deliver et v.type n'existent pas (erreur SQL)
          baseQuery.andWhere(
              new Brackets((query) => {
                  query.where('m.reference ILIKE :searchTerm')
                    .orWhere('d.matricule ILIKE :searchTerm')
                    .orWhere('d.phone ILIKE :searchTerm')
                    .orWhere('d.name ILIKE :searchTerm')
                    .orWhere('v.immatriculation ILIKE :searchTerm')
                    .orWhere('v.plate_number ILIKE :searchTerm')
                    .orWhere('v.marque ILIKE :searchTerm')
                    .orWhere('v.name ILIKE :searchTerm')
              }),
              { searchTerm: containsPattern(searchTerm) }
          );
      }

      if(statusId){
          baseQuery.andWhere('s.id = :statusId', {statusId});
      }

      if (statusIds?.length) {
          baseQuery.andWhere('m.statusId IN (:...statusIds)', {statusIds});
      }

      if (driverId) {
          baseQuery.andWhere('m.driverId = :driverId', {driverId});
      }

      // Bornes incluses (les bornes étaient exclues : > et <)
      if (startDate) {
          baseQuery.andWhere('m.date >= :startDate', {startDate});
      }

      if (endDate) {
          baseQuery.andWhere('m.date <= :endDate', {endDate});
      }

      if (isClosed !== undefined) {
          baseQuery.andWhere('m.isClosed = :isClosed', {isClosed});
      }

      const [data, total] = await baseQuery
                                    .orderBy('m.date', 'DESC')
                                    .addOrderBy('m.id', 'DESC')
                                    .take(limit)
                                    .skip(offset)
                                    .getManyAndCount();

      return{
        data: data.map((mission) => this.withoutSecrets(mission)),
        total: total,
        limit,
        offset
      }
  }

  /**
   * userId : compte connecté (routes de lecture), mission hors de sa visibilité : 404.
   * Sans userId : appels internes (après création, modification…), sans restriction.
   */
  async findOne(id: number, userId?: number) {
      const scope = userId !== undefined ? await this.scopeService.getScope(userId) : undefined;
      if (scope && !(await this.isVisible(id, scope))) {
        throw new NotFoundException(`Mission ${id} not found`);
      }

      const mission = await this.missionRepositry.findOne({
          where: {id: id},
          // routes : tronçons de la tournée (départ -> livraison 1 -> livraison 2 ...), dans l'ordre des rangs (DeliveryService.createRoute)
          relations: { driver: { user: true }, vehicle: true, status: true, routes: { delivery: true } },
          order: { routes: { delivery: { rank: 'ASC' } } },
      });

      if (!mission) {
        throw new NotFoundException(`Mission ${id} not found`);
      }

      // Tronçons des livraisons supprimées (delivery non chargée) : hors tournée et hors estimations
      mission.routes = (mission.routes ?? []).filter((route) => route.delivery);
      await this.applyEstimations(mission);
      return this.withoutSecrets(mission);
  }

  /**
   * Missions du chauffeur du compte connecté (application mobile), les plus récentes d'abord, avec véhicule, statut
   * et livraisons dans l'ordre de passage. userId : id du jeton, pas l'id de la fiche chauffeur (mission.driverId).
   */
  async getMissionsAssignToDriver(userId: number){

        const [missions, count] = await this.missionRepositry.findAndCount({
            where: { driver: { userId } },
            relations: { driver: true, vehicle: true, status: true, deliveries: true },
            order: { date: 'DESC', id: 'DESC', deliveries: { rank: 'ASC' } },
        });

        // Missions dont au moins une livraison a un incident (onglet « Incidents » du mobile, filtré sur le téléphone)
        const withIncident = missions.length === 0 ? [] : await this.deliveryRepositry
            .createQueryBuilder('delivery')
            .select('DISTINCT delivery.missionId', 'missionId')
            .innerJoin(Incident, 'incident', 'incident.deliveryId = delivery.id AND incident.deleted_at IS NULL')
            .where('delivery.missionId IN (:...missionIds)', { missionIds: missions.map((mission) => mission.id) })
            .getRawMany<{ missionId: number }>();
        const incidentMissionIds = new Set(withIncident.map((row) => Number(row.missionId)));

        return { data: missions.map((mission) => ({ ...mission, hasIncident: incidentMissionIds.has(mission.id) })), count };
  }

  /**
   * 409 si la mission est clôturée, ou si un point change alors que le départ / le retour est déjà déclaré
   * (le point est alors la position réelle du chauffeur). 400 si une latitude est envoyée sans sa longitude (ou l'inverse).
   * Point de départ modifié : le tronçon de la 1re livraison est recalculé.
   */
  async update(id: number, updateMissionDto: UpdateMissionDto) {

    const mission = await this.missionRepositry.findOneBy({ id });
    if (!mission) throw new NotFoundException(`Mission ${id} not found`);
    if (mission.isClosed) throw new ConflictException(`Mission ${id} is closed`);

    const { departureLatitude, departureLongitude, returnLatitude, returnLongitude } = updateMissionDto;
    if ((departureLatitude === undefined) !== (departureLongitude === undefined)
        || (returnLatitude === undefined) !== (returnLongitude === undefined)) {
        throw new BadRequestException('latitude and longitude of a point must be sent together');
    }
    const departureChanged = departureLatitude !== undefined
        && (departureLatitude !== mission.departureLatitude || departureLongitude !== mission.departureLongitude);
    const returnChanged = returnLatitude !== undefined
        && (returnLatitude !== mission.returnLatitude || returnLongitude !== mission.returnLongitude);
    if (departureChanged && mission.departureTime) throw new ConflictException('departure already recorded: departure point cannot be changed');
    if (returnChanged && mission.returnTime) throw new ConflictException('return already recorded: return point cannot be changed');

    await this.assertDriverAndVehicle(updateMissionDto.driverId, updateMissionDto.vehicleId);

    if (departureChanged) {
        mission.departureLatitude = departureLatitude;
        mission.departureLongitude = departureLongitude as number;
    }
    if (returnChanged) {
        mission.returnLatitude = returnLatitude;
        mission.returnLongitude = returnLongitude as number;
    }

    if (updateMissionDto.driverId !== undefined) mission.driverId = updateMissionDto.driverId;
    if (updateMissionDto.vehicleId !== undefined) mission.vehicleId = updateMissionDto.vehicleId;
    if (updateMissionDto.date !== undefined) mission.date = updateMissionDto.date as unknown as Date;
    if (updateMissionDto.observation !== undefined) mission.observation = updateMissionDto.observation;
    if (updateMissionDto.plannedDepartureTime !== undefined || updateMissionDto.date !== undefined) {
        const day = String(updateMissionDto.date ?? mission.date);
        const time = updateMissionDto.plannedDepartureTime
            ?? (mission.plannedDepartureTime ? await this.localTime(mission.plannedDepartureTime) : undefined);
        mission.plannedDepartureTime = await this.localDateTime(day, time);
    }
    await this.missionRepositry.save(mission);

    // Changement de véhicule : le taux de remplissage dépend de sa capacité
    if (updateMissionDto.vehicleId !== undefined) {
        await this.dataSource.transaction(async (manager) => {
            const withVehicle = await manager.findOne(Mission, { where: { id }, relations: { vehicle: true } });
            if (withVehicle) await this.refreshMissionLoad(manager, withVehicle);
        });
    }

    // Nouveau point de départ : seul le tronçon départ -> 1re livraison change (échec du routage journalisé, comme recalculateRoutes)
    if (departureChanged) {
        const [first] = await this.deliveryRepositry.find({ where: { missionId: id }, order: { rank: 'ASC' }, take: 1 });
        if (first) {
            await this.dataSource.manager.delete(Route, { deliveryId: first.id });
            try {
                await this.deliveryService.createRoute(mission, first);
            } catch (error) {
                this.logger.error(`Itinéraire non calculé pour la livraison ${first.id} (mission ${id}) : ${(error as Error).message}`, (error as Error).stack);
            }
        }
    }
    return await this.findOne(id);
  }

  /** Suppression douce ; 409 si la mission est clôturée ou contient encore des livraisons. */
  async remove(id: number): Promise<void> {
    const mission = await this.missionRepositry.findOneBy({ id });
    if (!mission) throw new NotFoundException(`Mission ${id} not found`);
    if (mission.isClosed) throw new ConflictException(`Mission ${id} is closed`);
    if (await this.deliveryRepositry.existsBy({ missionId: id })) {
        throw new ConflictException(`Mission ${id} still has deliveries`);
    }
    await this.missionRepositry.softDelete(id);
  }

  /** Livraisons de la mission (404 hors visibilité) ; client : seulement les siennes. */
  async getMissionDeliveries(id: number, userId: number){
        const scope = await this.scopeService.getScope(userId);
        await this.findOne(id, userId);

        const [deliveries, total] = await this.deliveryRepositry.findAndCount({
            where: scope.type === 'customer' ? { missionId: id, customerId: scope.customerId } : { missionId: id },
            relations: { deliveryNote: true, customer: true },
            order: { rank: 'ASC'}
        });

        return{
            data: deliveries,
            total: total
        }
  }

  /**
   * Missions ouvertes (non clôturées, du jour ou à venir) dont le véhicule a la place pour tous les bons
   * sélectionnés. Triées par place restante croissante (la plus remplie d'abord).
   */
  async getEligibleMissions(deliveryNoteIds: number[]) {
        const notes = await this.dataSource.getRepository(DeliveryNote).findBy({ id: In(deliveryNoteIds) });
        const requested = sumLoad(notes.map((note) => ({ weight: note.totalWeight, volume: note.totalVolume })));
        const candidates = await this.openMissionsWithRemaining();

        const eligible = candidates
            .filter(({ remaining }) =>
                (remaining.weight === null || requested.weight <= remaining.weight)
                && (remaining.volume === null || requested.volume <= remaining.volume))
            .sort((a, b) => (a.remaining.weight ?? Infinity) - (b.remaining.weight ?? Infinity));

        return { data: eligible.map(({ mission }) => mission), total: eligible.length };
  }

  /**
   * Aucune mission ne prend tous les bons : mission ouverte qui en prend le plus, avec la place restante
   * et les bons qu'elle peut prendre (dans l'ordre de sélection). null s'il n'y a aucune mission ouverte.
   */
  async getSuggestedMission(deliveryNoteIds: number[]) {
        const notes = await this.dataSource.getRepository(DeliveryNote).findBy({ id: In(deliveryNoteIds) });
        const ordered = deliveryNoteIds
            .map((id) => notes.find((note) => note.id === id))
            .filter((note): note is DeliveryNote => note !== undefined)
            .map((note) => ({ id: note.id, weight: note.totalWeight, volume: note.totalVolume }));

        let best: { mission: Mission; plan: CapacityPlan } | null = null;
        for (const { mission } of await this.openMissionsWithRemaining()) {
            const plan = planDeliveryNotes(ordered, this.vehicleCapacity(mission.vehicle), await this.missionLoad(this.dataSource.manager, mission.id));
            if (!best || plan.fittingIds.length > best.plan.fittingIds.length) best = { mission, plan };
        }
        if (!best) return null;

        return {
            mission_id: best.mission.id,
            deliveryNoteIds: best.plan.fittingIds,
            suggest_weight: best.plan.remaining.weight,
            suggest_volume: best.plan.remaining.volume,
            planned_depature: best.mission.plannedDepartureTime,
        };
  }

  private async openMissionsWithRemaining() {
        const timezone = await this.timezoneService.getTimezone();
        const today = getDayRange(timezone).day;
        const missions = await this.missionRepositry.find({
            where: { isClosed: false, date: MoreThanOrEqual(today as unknown as Date) },
            relations: { driver: true, vehicle: true, status: true },
            order: { date: 'ASC', id: 'ASC' },
        });

        const result: { mission: Mission; remaining: { weight: number | null; volume: number | null } }[] = [];
        for (const mission of missions) {
            const capacity = this.vehicleCapacity(mission.vehicle);
            const load = await this.missionLoad(this.dataSource.manager, mission.id);
            result.push({
                mission,
                remaining: {
                    weight: capacity.weight === null ? null : capacity.weight - load.weight,
                    volume: capacity.volume === null ? null : capacity.volume - load.volume,
                },
            });
        }
        return result;
  }

  private async assertDriverAndVehicle(driverId?: number, vehicleId?: number) {
        if (driverId !== undefined && !(await this.dataSource.getRepository(Driver).existsBy({ id: driverId }))) {
            throw new NotFoundException(`Driver ${driverId} not found`);
        }
        if (vehicleId !== undefined && !(await this.dataSource.getRepository(Vehicle).existsBy({ id: vehicleId }))) {
            throw new NotFoundException(`Vehicle ${vehicleId} not found`);
        }
  }

  /** Jour AAAA-MM-JJ + heure HH:MM locales (fuseau de l'application) -> instant ; null sans heure. */
  private async localDateTime(day: string, time?: string): Promise<Date | null> {
        if (!time) return null;
        const timezone = await this.timezoneService.getTimezone();
        const dateTime = DateTime.fromISO(`${String(day).slice(0, 10)}T${time}`, { zone: timezone });
        return dateTime.isValid ? dateTime.toJSDate() : null;
  }

  private async localTime(instant: Date): Promise<string> {
        const timezone = await this.timezoneService.getTimezone();
        return DateTime.fromJSDate(instant, { zone: timezone }).toFormat('HH:mm');
  }

  /** Le mot de passe (hash) et l'OTP du compte du chauffeur ne sortent jamais de l'API. */
  /**
   * Estimations de la mission depuis ses tronçons (départ -> livraison 1 -> livraison 2 ...) : somme des distances (km) et des durées (min) ;
   * carburant selon la consommation du véhicule en L/100 km (texte, virgule acceptée), 0 si elle est vide ou illisible.
   * Enregistrées si elles ont changé, pour la liste des missions.
   */
  private async applyEstimations(mission: Mission): Promise<void> {
        const routes = mission.routes ?? [];
        const distanceKm = routes.reduce((total, route) => total + route.distance, 0) / 1000;
        const durationMin = routes.reduce((total, route) => total + route.duration, 0) / 60;
        const consumption = Number.parseFloat(String(mission.vehicle?.consommation ?? '').replace(',', '.'));
        const estimations = {
            estimatedDistanceKm: Math.round(distanceKm * 10) / 10,
            estimatedDurationMin: Math.round(durationMin),
            estimatedFuelL: Number.isFinite(consumption) ? Math.round(distanceKm * consumption / 10) / 10 : 0,
        };
        if (estimations.estimatedDistanceKm !== mission.estimatedDistanceKm
            || estimations.estimatedDurationMin !== mission.estimatedDurationMin
            || estimations.estimatedFuelL !== mission.estimatedFuelL) {
            await this.missionRepositry.update(mission.id, estimations);
        }
        Object.assign(mission, estimations);
  }

  private withoutSecrets(mission: Mission): Mission {
        if (mission.driver?.user) {
            const { password, otp_token, ...user } = mission.driver.user;
            mission.driver.user = user as typeof mission.driver.user;
        }
        return mission;
  }

  /**
   * Carte des flottes : position GPS (M-Tec, objet nommé comme le véhicule) des missions « en route » visibles par le compte.
   * Pas d'appel M-Tec sans mission en route ; une mission dont le véhicule n'a pas de position n'est pas renvoyée.
   */
  async getFleetLocations(userId: number) {
        const scope = await this.scopeService.getScope(userId);
        const onRouteId = await this.referentialsService.getValueId(REFERENTIAL.MISSION_STATUS, MISSION_STATUS_CODE.ON_ROUTE);
        const query = this.missionRepositry.createQueryBuilder('m')
            .innerJoin('m.vehicle', 'vehicle')
            .select(['m.id', 'm.reference', 'm.vehicleId', 'vehicle.id', 'vehicle.name'])
            .where('m.statusId = :onRouteId', { onRouteId });
        this.applyMissionScope(query, scope);
        const missions = (await query.getMany()).filter((mission) => mission.vehicle?.name?.trim());
        if (missions.length === 0) return [];

        const positions = await this.locationService.getPositions(missions.map((mission) => mission.vehicle.name));
        return missions.flatMap((mission) => {
            const position = positions.get(mission.vehicle.name.trim());
            return position
                ? [{ missionId: mission.id, reference: mission.reference, vehicleId: mission.vehicleId, name: mission.vehicle.name, ...position }]
                : [];
        });
  }

  //   ------------------------ Visibilité (ScopeService) ------------------------------

  /** Chauffeur : ses missions ; client : missions contenant au moins une de ses livraisons ; all : aucune restriction. */
  private applyMissionScope(query: SelectQueryBuilder<Mission>, scope: Scope) {
        if (scope.type === 'driver') {
            query.andWhere('m.driverId = :scopeDriverId', { scopeDriverId: scope.driverId });
        }
        if (scope.type === 'customer') {
            query.andWhere(
                'EXISTS (SELECT 1 FROM delivery sd WHERE sd.mission_id = m.id AND sd.customer_id = :scopeCustomerId AND sd.deleted_at IS NULL)',
                { scopeCustomerId: scope.customerId },
            );
        }
  }

  private async isVisible(missionId: number, scope: Scope): Promise<boolean> {
        const query = this.missionRepositry.createQueryBuilder('m').where('m.id = :missionId', { missionId });
        this.applyMissionScope(query, scope);
        return (await query.getCount()) > 0;
  }

  //   ------------------------ Validation mission ------------------------------

  /** Validations d'une mission (plan de livraison, clôture), de la plus récente à la plus ancienne. */
  async getMissionValidations(missionId: number, userId: number){
        await this.findOne(missionId, userId);
        const [data, total] = await this.missionValidationRepository.findAndCount({
            where: { missionId },
            relations: { validatedByUser: true },
            order: { validatedAt: 'DESC' },
        });
        // Le hash du mot de passe et l'OTP du valideur ne sortent jamais de l'API
        for (const validation of data) {
            if (validation.validatedByUser) {
                const { password, otp_token, ...user } = validation.validatedByUser;
                validation.validatedByUser = user as typeof validation.validatedByUser;
            }
        }
        return { data, total };
  }

  /**
   * Une validation de chaque type par jour (fuseau de l'application). 404 mission introuvable.
   * La validation de clôture clôt la mission (plus de modification ni d'ajout de livraisons).
   */
  async validationMission(missionId: number, userId: number, type: "closure" | "delivery_plan"){

        const mission = await this.missionRepositry.findOneBy({ id: missionId });
        if (!mission) throw new NotFoundException(`Mission ${missionId} not found`);

        // Clôture : validée après celle du chauffeur (closeMission : isClosed, closedAt), une seule fois
        const closedId = await this.referentialsService.getValueId(REFERENTIAL.MISSION_STATUS, MISSION_STATUS_CODE.CLOSED);
        if (type === 'closure') {
            if (!mission.isClosed) throw new ConflictException(`La mission ${mission.reference} n'est pas encore clôturée par le chauffeur`);
            if (mission.statusId === closedId) throw new ConflictException(`La clôture de la mission ${mission.reference} est déjà validée`);
        }
        else if (mission.isClosed) throw new ConflictException(`Mission ${missionId} is closed`);

        const now = new Date();
        const timezone = await this.timezoneService.getTimezone();
        const { start, end, day} = getDayRange(timezone, now);

        const exist = await this.missionValidationRepository.existsBy({
            missionId,
            type,
            validationDate: day
        });
        if (exist){
            throw new ConflictException(`La mission ${missionId} a déjà une validation de type "${type}"`);
        } 
        const missionValidation = this.missionValidationRepository.create({
            missionId,
            type,
            validatedBy: userId,
            validatedAt: now,
            validationDate: day
        });

        try{
            // Validation de clôture : mission « clôturée », chauffeur et véhicule « disponibles », tout ou rien
            const validation = await this.dataSource.transaction(async (manager) => {
                const saved = await manager.save(MissionValidation, missionValidation);
                if (type === 'closure') {
                    await manager.update(Mission, missionId, { statusId: closedId });
                    await this.setDriverAndVehicleStatus(manager, mission, 'AVAILABLE');
                }
                return saved;
            });
            // Temps réel : seulement après la transaction validée (emitEvent ne lève jamais)
            await this.emitEvent('mission.validated', mission);
            return validation;
        } catch (e) {
        if (e?.code === '23505') {
            throw new ConflictException(`La mission ${missionId} a déjà une validation de type "${type}"`);
        }
        throw e;
        }
  }

  /**
   * Événement temps réel de la mission (validation, acceptation, départ, retour, clôture par le chauffeur) :
   * clients = clients des livraisons de la mission. Ne lève jamais : un échec est journalisé sans faire échouer l'action.
   */
  private async emitEvent(type: MissionEventType, mission: Mission) {
        try {
            const deliveries = await this.deliveryRepositry.find({ select: { customerId: true }, where: { missionId: mission.id } });
            this.eventsService.emit({
                type,
                missionId: mission.id,
                driverId: mission.driverId,
                customerIds: [...new Set(deliveries.map((delivery) => delivery.customerId).filter((id): id is number => !!id))],
                occurredAt: new Date().toISOString(),
            });
        } catch (error) {
            this.logger.error(`Événement ${type} non diffusé (mission ${mission.id})`, (error as Error).stack);
        }
  }

  async getMissionValidationById(id: number){

        const missionValidation = await this.missionValidationRepository.findOne({
            where: { id }
        });

        if (!missionValidation) throw new NotFoundException('Validation mission not found');

        return missionValidation;
  }

  async getMissionValidationByMissionId(missionId: number){

        const missionValidation = await this.missionValidationRepository.findOne({
            where: { missionId: missionId }
        });

        if (!missionValidation) throw new NotFoundException('Validation mission not found');

        return missionValidation;
  }

  /**
   * Compteur kilométrique du véhicule de la mission (objet M-Tec nommé comme le véhicule).
   * null si M-Tec est indisponible, le véhicule introuvable ou la valeur non numérique : l'événement est enregistré quand même.
   */
  private async readOdometer(mission: Mission): Promise<number | null> {
        const objectName = mission.vehicle?.name;
        if (!objectName) return null;
        try {
            const { odometer } = await this.locationService.getOdometer(objectName);
            const value = Number(odometer);
            if (odometer === null || odometer === '' || !Number.isFinite(value)) {
                this.logger.warn(`Compteur kilométrique illisible pour « ${objectName} » (mission ${mission.id}) : ${String(odometer)}`);
                return null;
            }
            return value;
        } catch (error) {
            this.logger.error(`Compteur kilométrique non lu pour « ${objectName} » (mission ${mission.id})`, (error as Error).stack);
            return null;
        }
  }

  /** Statut du chauffeur et du véhicule de la mission (même code dans DRIVER_STATUS et VEHICLE_STATUS). */
  private async setDriverAndVehicleStatus(manager: EntityManager, mission: Mission, code: 'AVAILABLE' | 'ON_MISSION') {
        const [driverStatusId, vehicleStatusId] = await Promise.all([
            this.referentialsService.getValueId(REFERENTIAL.DRIVER_STATUS, code),
            this.referentialsService.getValueId(REFERENTIAL.VEHICLE_STATUS, code),
        ]);
        if (mission.driverId) await manager.update(Driver, mission.driverId, { statusId: driverStatusId });
        if (mission.vehicleId) await manager.update(Vehicle, mission.vehicleId, { statusId: vehicleStatusId });
  }

  /** Fin de tournée et clôture : toutes les livraisons réussies ou annulées (statut vide compris comme non terminé), 409 sinon. */
  private async assertDeliveriesFinished(mission: Mission) {
        const finishedIds = await Promise.all([DELIVERY_STATUS_CODE.SUCCEEDED, DELIVERY_STATUS_CODE.CANCELLED]
            .map((code) => this.referentialsService.getValueId(REFERENTIAL.DELIVERY_STATUS, code)));
        const deliveries = await this.deliveryRepositry.find({ where: { missionId: mission.id }, select: { id: true, status: true } });
        const remaining = deliveries.filter((delivery) => !finishedIds.includes(delivery.status)).length;
        if (remaining > 0) {
            throw new ConflictException(`La mission ${mission.reference} ne peut pas être terminée : ${remaining} livraison(s) ni réussie(s) ni annulée(s)`);
        }
  }

  /**
   * Clôture de la mission par son chauffeur, après l'arrivée (return) : isClosed et closedAt.
   * Le statut « clôturée » est posé ensuite par la validation de clôture (validationMission closure).
   */
  async closeMission(missionId: number, userId: number) {
        const mission = await this.missionRepositry.findOne({ where: { id: missionId }, relations: { driver: true } });
        if (!mission) throw new NotFoundException(`Mission ${missionId} not found`);
        if (mission.driver?.userId !== userId) throw new ForbiddenException('Only the driver of the mission can close it');
        if (mission.isClosed) throw new ConflictException(`Mission ${missionId} is closed`);
        if (!mission.returnTime) throw new BadRequestException('closure requires a return');

        await this.assertDeliveriesFinished(mission);

        await this.missionRepositry.update(missionId, { isClosed: true, closedAt: new Date() });
        await this.emitEvent('mission.updated', mission);
        return await this.findOne(missionId);
  }

  /** Acceptation par le chauffeur de la mission (userId : compte connecté, comparé au compte du chauffeur). */
  async acceptMission(missionId: number, userId: number){

        const mission = await this.missionRepositry.findOne({ where: { id: missionId }, relations: { driver: true } });
        if (!mission) throw new NotFoundException(`Mission ${missionId} not found`);
        if (mission.isAccepted) throw new ConflictException(`Mission ${missionId} is already accepted`);
        // mission.driverId (id de chauffeur) était comparé à l'id de l'utilisateur
        if (mission.driver?.userId === userId) {
            
            await this.missionRepositry.update(missionId, { isAccepted: true, acceptedAt: new Date() });
            await this.emitEvent('mission.updated', mission);
            return await this.findOne(missionId);
        }
        else{
            throw new ForbiddenException('You are not allowed to accept this mission');
        }
  }

  /**
   * Départ ou retour de la mission, déclaré par le chauffeur de la mission (userId : compte connecté).
   * Départ : mission « en route » (ON_ROUTE) ; retour : tournée terminée, mission « livrée » (DELIVERED),
   * en attente de la validation de clôture (CLOSED).
   * 404 mission introuvable, 403 autre compte que le chauffeur, 409 mission clôturée ou événement déjà enregistré,
   * 400 heure dans le futur, retour sans départ ou avant le départ.
   */
  async eventMission(type: "departure" | "return" ,missionId: number, deliveryEventDto: DeliveryEventDto, userId: number){

        const mission = await this.missionRepositry.findOne({ where: { id: missionId }, relations: { driver: true, vehicle: true } });
        if (!mission) throw new NotFoundException(`Mission ${missionId} not found`);

        // mission.driverId est l'id du chauffeur ; le jeton porte l'id de l'utilisateur
        if (mission.driver?.userId !== userId) {
            throw new ForbiddenException('Only the driver of the mission can declare this event');
        }

        if (mission.isClosed) throw new ConflictException(`Mission ${missionId} is closed`);

        const occurredAt = new Date(deliveryEventDto.occurredAt);
        if (occurredAt.getTime() > Date.now() + 5 * 60 * 1000) {
            throw new BadRequestException(`${type} time is in the future`);
        }

        if (type === 'departure') {

            if (mission.departureTime) throw new ConflictException('departure already recorded');

            // Départ seulement après la validation du planning (PATCH /mission/:id/validate/planing), quelle que soit sa date
            const planValidated = await this.missionValidationRepository.existsBy({ missionId, type: 'delivery_plan' });
            if (!planValidated) {
                throw new ConflictException(`La mission ${mission.reference} ne peut pas démarrer tant que son planning n'est pas validé`);
            }

            const distance = distanceInMeters(
                { latitude: mission.departureLatitude, longitude: mission.departureLongitude },
                { latitude: deliveryEventDto.latitude, longitude: deliveryEventDto.longitude },
            );

            // if (distance > this.geofenceMeters) {
            //     throw new UnprocessableEntityException(
            //     `Outside the zone: ${Math.round(distance)} m (max ${this.geofenceMeters} m)`,
            //     );
            // }
        }
        else {

            if (mission.returnTime) throw new ConflictException('return already recorded');

            if (!mission.departureTime) throw new BadRequestException('return requires a departure');

            if (occurredAt < mission.departureTime) {
                throw new BadRequestException('return cannot be before departure');
            }

            await this.assertDeliveriesFinished(mission);

            const distance = distanceInMeters(
                { latitude: mission.returnLatitude, longitude: mission.returnLongitude },
                { latitude: deliveryEventDto.latitude, longitude: deliveryEventDto.longitude },
            );

            // if (distance > this.geofenceMeters) {
            //     throw new UnprocessableEntityException(
            //     `Outside the zone: ${Math.round(distance)} m (max ${this.geofenceMeters} m)`,
            //     );
            // }
        }

        // Compteur kilométrique du véhicule (M-Tec) : départ ou retour
        const mileageKm = await this.readOdometer(mission);

        if (type === 'departure') {

            mission.departureTime = occurredAt;
            mission.departureMileageKm = mileageKm;
            mission.departureLatitude = deliveryEventDto.latitude;
            mission.departureLongitude = deliveryEventDto.longitude;
            mission.statusId = await this.referentialsService.getValueId(REFERENTIAL.MISSION_STATUS, MISSION_STATUS_CODE.ON_ROUTE);
        }

        if (type === 'return') {

            mission.returnTime = occurredAt;
            mission.returnMileageKm = mileageKm;
            mission.returnLatitude = deliveryEventDto.latitude;
            mission.returnLongitude = deliveryEventDto.longitude;
            mission.statusId = await this.referentialsService.getValueId(REFERENTIAL.MISSION_STATUS, MISSION_STATUS_CODE.DELIVERED);
        }

        try {
            // update (et non save) : seuls ces champs sont écrits, la relation driver chargée n'est pas enregistrée.
            // Départ : chauffeur et véhicule « en mission » dans la même transaction
            await this.dataSource.transaction(async (manager) => {
                await manager.update(Mission, missionId, {
                    departureTime: mission.departureTime,
                    departureLatitude: mission.departureLatitude,
                    departureLongitude: mission.departureLongitude,
                    returnTime: mission.returnTime,
                    returnLatitude: mission.returnLatitude,
                    returnLongitude: mission.returnLongitude,
                    statusId: mission.statusId,
                    departureMileageKm: mission.departureMileageKm,
                    returnMileageKm: mission.returnMileageKm,
                });
                if (type === 'departure') await this.setDriverAndVehicleStatus(manager, mission, 'ON_MISSION');
            });
        } catch (error) {
            this.logger.error(`Échec de l'enregistrement du ${type === 'departure' ? 'départ' : 'retour'} de la mission ${missionId}`, (error as Error).stack);
            throw error;
        }

        // Départ enregistré : la première livraison (rang 1, ou la suivante si elle est livrée / annulée) passe « en cours ».
        // Un échec ici n'annule pas le départ.
        if (type === 'departure') {
            try {
                await this.deliveryService.startNextDelivery(missionId, 0);
            } catch (error) {
                this.logger.error(`Première livraison non démarrée au départ de la mission ${missionId}`, (error as Error).stack);
            }
        }
        // Temps réel : après l'enregistrement (et le démarrage de la première livraison au départ)
        await this.emitEvent('mission.updated', mission);
        // Mails au planificateur et au responsable (non attendus, ne lèvent jamais)
        void this.missionMail.missionEvent(missionId, type);
        return await this.findOne(missionId);
  }


  //   ------------------------ Ajout de livraisons ------------------------------

  /**
   * Rattache une livraison existante à la mission (en fin de tournée).
   * 404 mission ou livraison introuvable, 409 mission clôturée / livraison clôturée ou déjà dans la mission,
   * 422 si le bon de livraison de la livraison ne tient plus dans le véhicule.
   */
  async addDelivery(missionId: number, deliveryId: number) {

        return await this.dataSource.transaction(async (manager) => {

            const mission = await this.lockOpenMission(manager, missionId);

            const delivery = await manager.findOne(Delivery, {
                where: { id: deliveryId },
                relations: { deliveryNote: true },
            });
            if (!delivery) throw new NotFoundException(`Delivery ${deliveryId} not found`);
            if (delivery.isClosed) throw new ConflictException(`Delivery ${deliveryId} is closed`);
            if (delivery.missionId === missionId) {
                throw new ConflictException(`Delivery ${deliveryId} is already in mission ${missionId}`);
            }

            const capacity = this.vehicleCapacity(mission.vehicle);
            const current = await this.missionLoad(manager, missionId);
            const note = delivery.deliveryNote;
            const plan = planDeliveryNotes(
                [{ id: note?.id ?? 0, weight: note?.totalWeight ?? null, volume: note?.totalVolume ?? null }],
                capacity,
                current,
            );
            if (plan.rejectedIds.length) {
                throw this.capacityException(plan, `Pas assez de place dans le véhicule pour la livraison ${deliveryId}`);
            }

            const previousMissionId = delivery.missionId;
            delivery.missionId = missionId;
            delivery.mission = undefined as unknown as Mission;
            delivery.rank = (await this.lastRank(manager, missionId)) + 1;
            delivery.date = mission.date;
            const saved = await manager.save(Delivery, delivery);

            await this.refreshMissionLoad(manager, mission);
            if (previousMissionId && previousMissionId !== missionId) {
                const previous = await manager.findOne(Mission, { where: { id: previousMissionId }, relations: { vehicle: true } });
                if (previous) await this.refreshMissionLoad(manager, previous);
            }

            return saved;
        });
  }

  /**
   * Recalcul des tronçons de la tournée depuis les données en base (départ de la mission, coordonnées et rangs
   * des livraisons) : anciens tronçons supprimés (y compris ceux des livraisons supprimées), puis départ -> livraison 1
   * -> livraison 2 ... (DeliveryService.createRoute). Un échec du service routing est journalisé, le calcul continue.
   * Renvoie la mission, avec ses estimations recalculées (findOne). 404 mission introuvable, 409 mission clôturée.
   */
  async recalculateRoutes(missionId: number) {

        const mission = await this.missionRepositry.findOneBy({ id: missionId });
        if (!mission) throw new NotFoundException(`Mission ${missionId} not found`);
        if (mission.isClosed) throw new ConflictException(`Mission ${missionId} is closed`);

        await this.dataSource.manager.delete(Route, { missionId });
        const deliveries = await this.deliveryRepositry.find({ where: { missionId }, order: { rank: 'ASC' } });
        for (const delivery of deliveries) {
            try {
                await this.deliveryService.createRoute(mission, delivery);
            } catch (error) {
                this.logger.error(`Itinéraire non calculé pour la livraison ${delivery.id} (mission ${missionId}) : ${(error as Error).message}`, (error as Error).stack);
            }
        }
        this.logger.log(`Mission ${missionId} : itinéraires recalculés pour ${deliveries.length} livraison(s)`);

        return await this.findOne(missionId);
  }

  /**
   * Nouvel ordre de passage (glisser-déposer du web) : rang = position dans deliveryIds, puis tronçons et
   * estimations recalculés depuis le départ de la mission (recalculateRoutes) ; renvoie la mission.
   * 404 mission introuvable ; 409 mission clôturée ou livraison livrée déplacée ;
   * 400 si deliveryIds ne contient pas exactement les livraisons de la mission.
   */
  async reorderDeliveries(missionId: number, deliveryIds: number[]) {
        await this.dataSource.transaction(async (manager) => {
            await this.lockOpenMission(manager, missionId);

            const deliveries = await manager.find(Delivery, { where: { missionId } });
            if (deliveries.length !== deliveryIds.length || deliveries.some((delivery) => !deliveryIds.includes(delivery.id))) {
                throw new BadRequestException(`deliveryIds must list every delivery of mission ${missionId}`);
            }

            const rankOf = (deliveryId: number) => deliveryIds.indexOf(deliveryId) + 1;
            const moved = deliveries.find((delivery) => delivery.isClosed && delivery.rank !== rankOf(delivery.id));
            if (moved) throw new ConflictException(`Delivery ${moved.id} is closed: its rank cannot change`);

            for (const delivery of deliveries) {
                if (delivery.rank !== rankOf(delivery.id)) await manager.update(Delivery, delivery.id, { rank: rankOf(delivery.id) });
            }
        });
        this.logger.log(`Mission ${missionId} : nouvel ordre des livraisons ${deliveryIds.join(', ')}`);

        return await this.recalculateRoutes(missionId);
  }

  /**
   * Abandon d'une livraison de la mission : son bon de livraison redevient « reçu » (à planifier de nouveau),
   * la livraison est supprimée (suppression douce) avec son tronçon, les suivantes avancent d'un rang et la charge
   * est recalculée. Puis le tronçon de la livraison qui la suivait repart de la précédente (ou du départ de la mission).
   * 409 si la mission ou la livraison est clôturée ; 404 si la livraison n'est pas dans la mission.
   */
  async abandonDelivery(missionId: number, deliveryId: number) {

        const context = `mission ${missionId}, livraison ${deliveryId}`;
        const { mission, next } = await this.dataSource.transaction(async (manager) => {

            const mission = await this.lockOpenMission(manager, missionId);

            const delivery = await manager.findOneBy(Delivery, { id: deliveryId, missionId });
            if (!delivery) throw new NotFoundException(`Delivery ${deliveryId} not found in mission ${missionId}`);
            if (delivery.isClosed) throw new ConflictException(`Delivery ${deliveryId} is closed`);

            if (delivery.deliveryNoteId) {
                const receivedNoteId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_NOTE_STATUS, DELIVERY_NOTE_STATUS_CODE.RECEIVED);
                await manager.update(DeliveryNote, { id: delivery.deliveryNoteId }, { status: receivedNoteId });
            }

            // La livraison suivante prend son rang : son tronçon (depuis la livraison abandonnée) est à recalculer
            const next = await manager.findOneBy(Delivery, { missionId, rank: delivery.rank + 1 });
            await manager.delete(Route, { deliveryId: In(next ? [deliveryId, next.id] : [deliveryId]) });
            await manager.softDelete(Delivery, deliveryId);
            await manager.decrement(Delivery, { missionId, rank: MoreThan(delivery.rank) }, 'rank', 1);
            await this.refreshMissionLoad(manager, mission);

            return { mission, next: next ? Object.assign(next, { rank: delivery.rank }) : null };
        }).catch((error: unknown) => {
            this.logger.error(`Échec de l'abandon de la livraison (${context}) : ${(error as Error).message}`, (error as Error).stack);
            throw error;
        });
        this.logger.log(`Livraison abandonnée : ${context}`);

        // Après validation : une erreur de calcul du tronçon est journalisée sans faire échouer l'abandon
        if (next) {
            try {
                await this.deliveryService.createRoute(mission, next);
            } catch (error) {
                this.logger.error(`Itinéraire non calculé pour la livraison ${next.id} (${context}) : ${(error as Error).message}`, (error as Error).stack);
            }
        }

        return await this.findOne(missionId);
  }

  /**
   * Annulation d'une livraison : statut « annulée » (DELIVERY_STATUS ANNULEE), elle reste dans sa mission.
   * Le chauffeur ne peut plus y déclarer d'arrivée, de clôture ni d'incident (DeliveryService, IncidentService).
   * 404 livraison introuvable ; 409 mission clôturée, livraison déjà livrée ou déjà annulée.
   */
  async cancelDelivery(deliveryId: number) {
        const { delivery, cancelledId } = await this.changeableDelivery(deliveryId);
        if (delivery.status === cancelledId) throw new ConflictException(`Delivery ${deliveryId} is already cancelled`);

        await this.deliveryRepositry.update(deliveryId, { status: cancelledId });
        this.logger.log(`Livraison ${deliveryId} annulée`);
        return await this.deliveryRepositry.findOneBy({ id: deliveryId });
  }

  /** Reprise d'une livraison annulée : statut « planifiée ». 404 livraison introuvable ; 409 mission clôturée ou livraison non annulée. */
  async resumeDelivery(deliveryId: number) {
        const { delivery, cancelledId } = await this.changeableDelivery(deliveryId);
        if (delivery.status !== cancelledId) throw new ConflictException(`Delivery ${deliveryId} is not cancelled`);

        const plannedId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_STATUS, DELIVERY_STATUS_CODE.PLANNED);
        await this.deliveryRepositry.update(deliveryId, { status: plannedId });
        this.logger.log(`Livraison ${deliveryId} reprise (planifiée)`);
        return await this.deliveryRepositry.findOneBy({ id: deliveryId });
  }

  /** Livraison dont le statut peut encore changer : ni livrée, ni dans une mission clôturée. */
  private async changeableDelivery(deliveryId: number) {
        const delivery = await this.deliveryRepositry.findOne({ where: { id: deliveryId }, relations: { mission: true } });
        if (!delivery) throw new NotFoundException(`Delivery ${deliveryId} not found`);
        if (delivery.mission?.isClosed) throw new ConflictException(`Mission ${delivery.missionId} is closed`);
        if (delivery.isClosed) throw new ConflictException(`Delivery ${deliveryId} is closed`);

        const cancelledId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_STATUS, DELIVERY_STATUS_CODE.CANCELLED);
        return { delivery, cancelledId };
  }

  /**
   * Ajoute les bons de livraison sélectionnés à la mission : une livraison par bon, en fin de tournée.
   * Poids et volume : totalWeight / totalVolume des bons ; place restante : payload_capacity / cargo_volume
   * du véhicule moins les bons déjà dans la mission.
   * Si tous les bons ne tiennent pas, rien n'est ajouté : 422 avec le message et les bons qui peuvent
   * encore être pris parmi ceux sélectionnés (fittingDeliveryNoteIds), à renvoyer pour les ajouter.
   */
  async addDeliveryNote(missionId: number, deliveryNoteIds: number[]) {

        const context = `mission ${missionId}, bons ${deliveryNoteIds.join(', ')}`;
        this.logger.log(`Ajout de bons de livraison : ${context}`);

        const result = await this.dataSource.transaction(async (manager) => {

            const mission = await this.lockOpenMission(manager, missionId);

            const found = await manager.find(DeliveryNote, {
                where: { id: In(deliveryNoteIds) },
                relations: { customer: true },
            });
            const missing = deliveryNoteIds.filter((id) => !found.some((note) => note.id === id));
            if (missing.length) {
                throw new NotFoundException(`Delivery notes not found: ${missing.join(', ')}`);
            }
            // Ordre de la sélection (l'ordre de remplissage du véhicule en dépend)
            const notes = deliveryNoteIds.map((id) => found.find((note) => note.id === id) as DeliveryNote);

            const planned = await manager.find(Delivery, { where: { deliveryNoteId: In(deliveryNoteIds) } });
            if (planned.length) {
                throw new ConflictException(
                    `Delivery notes already planned: ${planned.map((delivery) => delivery.deliveryNoteId).join(', ')}`,
                );
            }

            const withoutPosition = notes.filter((note) => this.notePosition(note) === null);
            if (withoutPosition.length) {
                throw new UnprocessableEntityException(
                    `Delivery notes without GPS coordinates: ${withoutPosition.map((note) => note.id).join(', ')}`,
                );
            }

            const capacity = this.vehicleCapacity(mission.vehicle);
            const current = await this.missionLoad(manager, missionId);
            const plan = planDeliveryNotes(
                notes.map((note) => ({ id: note.id, weight: note.totalWeight, volume: note.totalVolume })),
                capacity,
                current,
            );
            if (plan.rejectedIds.length) {
                throw this.capacityException(plan, 'Pas assez de place dans le véhicule pour tous les bons sélectionnés');
            }

            const plannedDeliveryId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_STATUS, DELIVERY_STATUS_CODE.PLANNED);
            const plannedNoteId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_NOTE_STATUS, DELIVERY_NOTE_STATUS_CODE.PLANNED);
            // Bons abandonnés : leur livraison est réutilisée (même id, même référence)
            const reused = await this.deliveryService.restoreAbandoned(manager, deliveryNoteIds);
            let rank = await this.lastRank(manager, missionId);
            // Nouveaux bons en fin de tournée, du plus proche au plus éloigné du départ (l'ordre déjà en place ne change pas)
            const deliveries = this.byDistanceFromDeparture(notes, mission).map((note) => {
                const position = this.notePosition(note) as { latitude: number; longitude: number };
                rank++;
                return manager.create(Delivery, {
                    ...(reused.has(note.id) ? { id: reused.get(note.id) } : { reference: `LIV-${note.documentNumber}` }),
                    customerId: note.customerId,
                    deliveryNoteId: note.id,
                    missionId,
                    rank,
                    date: mission.date,
                    expectedArrivalTime: null,
                    priority: note.priority,
                    status: plannedDeliveryId,
                    recipientName: note.customer?.name ?? String(note.customerName ?? ''),
                    recipientPhone: note.customer?.phone ?? '',
                    recipientAddressLatitude: position.latitude,
                    recipientAddressLongitude: position.longitude,
                    Delivery_address: note.deliveryAddress,
                    isClosed: false,
                });
            });
            const saved = await manager.save(Delivery, deliveries);
            // Les bons ajoutés sont désormais planifiés
            await manager.update(DeliveryNote, { id: In(deliveryNoteIds) }, { status: plannedNoteId });
            const load = await this.refreshMissionLoad(manager, mission);

            return {
                data: saved,
                total: saved.length,
                totalWeightKg: load.weight,
                totalVolumeM3: load.volume,
                fillRate: fillRate(load, capacity),
            };
        }).catch((error: unknown) => {
            // Erreur journalisée puis relancée : la réponse de l'API ne change pas
            this.logger.error(`Échec de l'ajout de bons de livraison (${context}) : ${(error as Error).message}`, (error as Error).stack);
            throw error;
        });
        this.logger.log(`Mission ${missionId} : ${result.total} livraison(s) créée(s) depuis les bons ${deliveryNoteIds.join(', ')}`);

        // Après validation de la transaction : tronçon de chaque livraison, dans l'ordre des rangs (DeliveryService.createRoute ;
        // sans itinéraire si le service routing échoue, les livraisons restent)
        const mission = await this.missionRepositry.findOneBy({ id: missionId });
        if (mission) {
            for (const delivery of result.data) {
                // Bons déjà ajoutés (transaction validée) : une erreur ici est journalisée sans faire échouer la requête
                try {
                    await this.deliveryService.createRoute(mission, delivery);
                } catch (error) {
                    this.logger.error(`Itinéraire non calculé pour la livraison ${delivery.id} (mission ${missionId}) : ${(error as Error).message}`, (error as Error).stack);
                }
            }
        }

        return result;
  }

  /** Mission verrouillée (FOR UPDATE) jusqu'à la fin de la transaction, avec son véhicule ; 404 / 409 si clôturée. */
  private async lockOpenMission(manager: EntityManager, missionId: number): Promise<Mission> {
        const locked = await manager.findOne(Mission, { where: { id: missionId }, lock: { mode: 'pessimistic_write' } });
        if (!locked) throw new NotFoundException(`Mission ${missionId} not found`);
        if (locked.isClosed) throw new ConflictException(`Mission ${missionId} is closed`);

        const mission = await manager.findOne(Mission, { where: { id: missionId }, relations: { vehicle: true } });
        return mission as Mission;
  }

  private vehicleCapacity(vehicle?: Vehicle | null): VehicleCapacity {
        return {
            weight: vehicle?.payload_capacity ?? null,
            volume: vehicle?.cargo_volume ?? null,
        };
  }

  /** Poids et volume des bons de livraison déjà dans la mission. */
  private async missionLoad(manager: EntityManager, missionId: number): Promise<MissionLoad> {
        const deliveries = await manager.find(Delivery, { where: { missionId }, relations: { deliveryNote: true } });
        return sumLoad(deliveries.map((delivery) => ({
            weight: delivery.deliveryNote?.totalWeight ?? null,
            volume: delivery.deliveryNote?.totalVolume ?? null,
        })));
  }

  /** Recalcule totalWeightKg et fillRate de la mission à partir de ses livraisons. */
  private async refreshMissionLoad(manager: EntityManager, mission: Mission): Promise<MissionLoad> {
        const load = await this.missionLoad(manager, mission.id);
        await manager.update(Mission, mission.id, {
            totalWeightKg: load.weight,
            fillRate: fillRate(load, this.vehicleCapacity(mission.vehicle)),
        });
        return load;
  }

  private async lastRank(manager: EntityManager, missionId: number): Promise<number> {
        const result = await manager
            .createQueryBuilder(Delivery, 'd')
            .select('MAX(d.rank)', 'max')
            .where('d.missionId = :missionId', { missionId })
            .getRawOne<{ max: number | null }>();
        return Number(result?.max ?? 0);
  }

  /** Coordonnées de livraison du bon, sinon celles du client ; null si aucune. */
  /** Bons triés par distance croissante (à vol d'oiseau) au point de départ de la mission ; sans point de départ : ordre inchangé. */
  private byDistanceFromDeparture(notes: DeliveryNote[], departure: { departureLatitude?: number | null; departureLongitude?: number | null }) {
        if (departure.departureLatitude == null || departure.departureLongitude == null) return notes;
        const start = { latitude: departure.departureLatitude, longitude: departure.departureLongitude };
        // Bons sans coordonnées déjà refusés (422) avant l'appel
        const distanceOf = (note: DeliveryNote) => distanceInMeters(start, this.notePosition(note) as { latitude: number; longitude: number });
        return [...notes].sort((a, b) => distanceOf(a) - distanceOf(b));
  }

  private notePosition(note: DeliveryNote): { latitude: number; longitude: number } | null {
        if (note.deliveryLatitude != null && note.deliveryLongitude != null) {
            return { latitude: note.deliveryLatitude, longitude: note.deliveryLongitude };
        }
        if (note.customer?.latitude != null && note.customer?.longitude != null) {
            return { latitude: note.customer.latitude, longitude: note.customer.longitude };
        }
        return null;
  }

  /** 422 avec ce qui peut encore être pris parmi la sélection (affiché par le frontend). */
  private capacityException(plan: CapacityPlan, message: string) {
        return new UnprocessableEntityException({
            statusCode: 422,
            error: 'Unprocessable Entity',
            message,
            fittingDeliveryNoteIds: plan.fittingIds,
            rejectedDeliveryNoteIds: plan.rejectedIds,
            remainingWeightKg: plan.remaining.weight,
            remainingVolumeM3: plan.remaining.volume,
            requestedWeightKg: plan.requested.weight,
            requestedVolumeM3: plan.requested.volume,
        });
  }

}
