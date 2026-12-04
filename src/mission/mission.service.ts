import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CreateMissionDto } from './dto/create-mission.dto';
import { UpdateMissionDto } from './dto/update-mission.dto';
import { Between, Brackets, DataSource, EntityManager, FindOptionsWhere, In, MoreThanOrEqual, Repository } from 'typeorm';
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

@Injectable()
export class MissionService {

  constructor(
        @InjectRepository(Mission)
        private readonly missionRepositry: Repository<Mission>,

        @InjectRepository(Delivery)
        private readonly deliveryRepositry: Repository<Delivery>,

        @InjectRepository(MissionValidation)
        private readonly missionValidationRepository: Repository<MissionValidation>,

        private readonly generic: Generic,

        private readonly timezoneService: TimezoneService,

        private readonly dataSource: DataSource,

        private readonly referentialsService: ReferentialsService,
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
  async create(createMissionDto: CreateMissionDto) {
      await this.assertDriverAndVehicle(createMissionDto.driverId, createMissionDto.vehicleId);

      // Une mission créée est « PLANNED »
      const statusId = await this.referentialsService.getValueId(REFERENTIAL.MISSION_STATUS, MISSION_STATUS_CODE.PLANNED);

      const saved = await this.missionRepositry.save(this.missionRepositry.create({
          reference: `MIS-${createMissionDto.date.replace(/-/g, '')}-${randomUUID().slice(0, 6).toUpperCase()}`,
          driverId: createMissionDto.driverId,
          vehicleId: createMissionDto.vehicleId,
          date: createMissionDto.date as unknown as Date,
          plannedDepartureTime: await this.localDateTime(createMissionDto.date, createMissionDto.plannedDepartureTime),
          observation: createMissionDto.observation ?? null,
          statusId,
          isAccepted: false,
          isClosed: false,
      }));
      return await this.findOne(saved.id);
  }

  async filterMissions(filterMissionDto: FilterMissionDto) {

      const searchTerm = filterMissionDto.searchTerm?.trim();
      const { statusId, driverId, startDate, endDate, isClosed, limit, offset } = filterMissionDto;

      // Relations : chauffeur, véhicule, statut (le véhicule était joint sans être sélectionné)
      const baseQuery = this.missionRepositry.createQueryBuilder('m')
                                                .leftJoinAndSelect('m.driver', 'd')
                                                .leftJoinAndSelect('m.vehicle', 'v')
                                                .leftJoinAndSelect('m.status', 's');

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

  async findOne(id: number) {
      const mission = await this.missionRepositry.findOne({
          where: {id: id},
          relations: { driver: { user: true }, vehicle: true, status: true },
      });

      if (!mission) {
        throw new NotFoundException(`Mission ${id} not found`);
      }

      return this.withoutSecrets(mission);
  }

  /** 409 si la mission est clôturée. */
  async update(id: number, updateMissionDto: UpdateMissionDto) {

    const mission = await this.missionRepositry.findOneBy({ id });
    if (!mission) throw new NotFoundException(`Mission ${id} not found`);
    if (mission.isClosed) throw new ConflictException(`Mission ${id} is closed`);

    await this.assertDriverAndVehicle(updateMissionDto.driverId, updateMissionDto.vehicleId);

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

  async getMissionDeliveries(id: number){
        await this.findOne(id);

        const [deliveries, total] = await this.deliveryRepositry.findAndCount({
            where: { missionId: id },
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
  private withoutSecrets(mission: Mission): Mission {
        if (mission.driver?.user) {
            const { password, otp_token, ...user } = mission.driver.user;
            mission.driver.user = user as typeof mission.driver.user;
        }
        return mission;
  }

  //   ------------------------ Validation mission ------------------------------

  /** Validations d'une mission (plan de livraison, clôture), de la plus récente à la plus ancienne. */
  async getMissionValidations(missionId: number){
        await this.findOne(missionId);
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
        if (mission.isClosed) throw new ConflictException(`Mission ${missionId} is closed`);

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
            const saved = await this.missionValidationRepository.save(missionValidation);
            if (type === 'closure') {
                const closedId = await this.referentialsService.getValueId(REFERENTIAL.MISSION_STATUS, MISSION_STATUS_CODE.CLOSED);
                await this.missionRepositry.update(missionId, {
                    isClosed: true,
                    closedAt: now,
                    statusId: closedId,
                });
            }
            return saved;
        } catch (e) {
        if (e?.code === '23505') {
            throw new ConflictException(`La mission ${missionId} a déjà une validation de type "${type}"`);
        }
        throw e;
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

  /** Acceptation par le chauffeur de la mission (userId : compte connecté, comparé au compte du chauffeur). */
  async acceptMission(missionId: number, userId: number){

        const mission = await this.missionRepositry.findOne({ where: { id: missionId }, relations: { driver: true } });
        if (!mission) throw new NotFoundException(`Mission ${missionId} not found`);
        if (mission.isAccepted) throw new ConflictException(`Mission ${missionId} is already accepted`);
        // mission.driverId (id de chauffeur) était comparé à l'id de l'utilisateur
        if (mission.driver?.userId === userId) {
            
            await this.missionRepositry.update(missionId, { isAccepted: true, acceptedAt: new Date() });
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

        const mission = await this.missionRepositry.findOne({ where: { id: missionId }, relations: { driver: true } });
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

            const distance = distanceInMeters(
                { latitude: mission.departureLatitude, longitude: mission.departureLongitude },
                { latitude: deliveryEventDto.latitude, longitude: deliveryEventDto.longitude },
            );

            if (distance > this.geofenceMeters) {
                throw new UnprocessableEntityException(
                `Outside the zone: ${Math.round(distance)} m (max ${this.geofenceMeters} m)`,
                );
            }
        }
        else {

            if (mission.returnTime) throw new ConflictException('return already recorded');

            if (!mission.departureTime) throw new BadRequestException('return requires a departure');

            if (occurredAt < mission.departureTime) {
                throw new BadRequestException('return cannot be before departure');
            }

            const distance = distanceInMeters(
                { latitude: mission.returnLatitude, longitude: mission.returnLongitude },
                { latitude: deliveryEventDto.latitude, longitude: deliveryEventDto.longitude },
            );

            if (distance > this.geofenceMeters) {
                throw new UnprocessableEntityException(
                `Outside the zone: ${Math.round(distance)} m (max ${this.geofenceMeters} m)`,
                );
            }
        }

        if (type === 'departure') {

            mission.departureTime = occurredAt;
            mission.departureLatitude = deliveryEventDto.latitude;
            mission.departureLongitude = deliveryEventDto.longitude;
            mission.statusId = await this.referentialsService.getValueId(REFERENTIAL.MISSION_STATUS, MISSION_STATUS_CODE.ON_ROUTE);
        }

        if (type === 'return') {

            mission.returnTime = occurredAt;
            mission.returnLatitude = deliveryEventDto.latitude;
            mission.returnLongitude = deliveryEventDto.longitude;
            mission.statusId = await this.referentialsService.getValueId(REFERENTIAL.MISSION_STATUS, MISSION_STATUS_CODE.DELIVERED);
        }

        try {
            // update (et non save) : seuls ces champs sont écrits, la relation driver chargée n'est pas enregistrée
            await this.missionRepositry.update(missionId, {
                departureTime: mission.departureTime,
                departureLatitude: mission.departureLatitude,
                departureLongitude: mission.departureLongitude,
                returnTime: mission.returnTime,
                returnLatitude: mission.returnLatitude,
                returnLongitude: mission.returnLongitude,
                statusId: mission.statusId,
            });
            return await this.findOne(missionId);
        } catch (error) {
            this.logger.error(`Échec de l'enregistrement du ${type === 'departure' ? 'départ' : 'retour'} de la mission ${missionId}`, (error as Error).stack);
            throw error;
        }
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
   * Ajoute les bons de livraison sélectionnés à la mission : une livraison par bon, en fin de tournée.
   * Poids et volume : totalWeight / totalVolume des bons ; place restante : payload_capacity / cargo_volume
   * du véhicule moins les bons déjà dans la mission.
   * Si tous les bons ne tiennent pas, rien n'est ajouté : 422 avec le message et les bons qui peuvent
   * encore être pris parmi ceux sélectionnés (fittingDeliveryNoteIds), à renvoyer pour les ajouter.
   */
  async addDeliveryNote(missionId: number, deliveryNoteIds: number[]) {

        return await this.dataSource.transaction(async (manager) => {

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
            let rank = await this.lastRank(manager, missionId);
            const deliveries = notes.map((note) => {
                const position = this.notePosition(note) as { latitude: number; longitude: number };
                rank++;
                return manager.create(Delivery, {
                    reference: `LIV-${note.documentNumber}`,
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
        });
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
