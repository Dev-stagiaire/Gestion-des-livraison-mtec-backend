import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CreateIncidentDto } from './dto/create-incident.dto';
import { UpdateIncidentDto } from './dto/update-incident.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { Incident } from './entities/incident.entity';
import { Brackets, Repository, SelectQueryBuilder } from 'typeorm';
import { FilterIncidentDto } from './dto/filter-incident.dto';
import { IncidentAttachement } from './entities/incident-attachement.entity';
import { unlink } from 'fs/promises';
import { Delivery } from '../delivery/entities/delivery.entity';
import { TimezoneService } from '../common/timezone.service';
import { getDayRange } from '../common/utils/date.util';
import { containsPattern } from '../common/utils/like.util';
import { getFile } from '../common/utils/file.util';
import { DEFAULT_MAX_ATTACHEMENT } from './incident-type.const';
import { ReferentialsService } from '../referentials/referentials.service';
import { DELIVERY_STATUS_CODE, REFERENTIAL } from '../referentials/referential-codes.const';
import { ScopeService } from '../auth/access/scope.service';
import { Scope } from '../auth/access/scope.types';
import { EventsService } from '../events/events.service';
import { MissionMailService } from '../common/mail/mission-mail.service';
import { MissionEventType } from '../events/events.types';

@Injectable()
export class IncidentService {

  private readonly logger = new Logger(IncidentService.name);

  constructor(

    @InjectRepository(Incident)
    private readonly incidentRepository: Repository<Incident>,

    @InjectRepository(IncidentAttachement)
    private readonly attachementRepository: Repository<IncidentAttachement>,

    @InjectRepository(Delivery)
    private readonly deliveryRepository: Repository<Delivery>,

    private readonly timezoneService: TimezoneService,

    private readonly referentialsService: ReferentialsService,

    private readonly scopeService: ScopeService,

    private readonly eventsService: EventsService,
    private readonly missionMail: MissionMailService,
  ){}

  /** Types d'incident : valeurs du référentiel INCIDENT_TYPE. */
  getTypes() {
      return this.referentialsService.findValuesByCode(REFERENTIAL.INCIDENT_TYPE);
  }

  /**
   * Incident signalé sur une livraison (date = maintenant, createdBy = compte connecté).
   * 404 livraison introuvable, 409 si la livraison est annulée ou si le même checkLocalId a déjà été envoyé (renvoi hors ligne),
   * 400 avant l'arrivée du chauffeur sur le site.
   */
  async reportIncident(deliveryId: number, createIncidentDto: CreateIncidentDto, userId: number){

      const delivery = await this.deliveryRepository.findOneBy({ id: deliveryId });
      if (!delivery) {
          throw new NotFoundException(`Delivery ${deliveryId} not found`);
      }
      if (delivery.status === await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_STATUS, DELIVERY_STATUS_CODE.CANCELLED)) {
          throw new ConflictException(`Delivery ${deliveryId} is cancelled`);
      }
      if (!delivery.arrivedAt) throw new BadRequestException('incident requires an arrival');
      await this.referentialsService.assertValue(REFERENTIAL.INCIDENT_TYPE, createIncidentDto.type, 'type');

      const existing = await this.incidentRepository.existsBy({ checkLocalId: createIncidentDto.checkLocalId});
      if (existing) throw new ConflictException(`Incident ${createIncidentDto.checkLocalId} already reported`);

      const saved = await this.incidentRepository.save(this.incidentRepository.create({
          checkLocalId: createIncidentDto.checkLocalId,
          createdBy: userId,
          deliveryId: deliveryId,
          date: new Date(),
          type: createIncidentDto.type,
          cause: createIncidentDto.cause,
          latitude: createIncidentDto.latitude,
          longitude: createIncidentDto.longitude,
          description: createIncidentDto.description,
      }));
      // Temps réel : seulement après l'enregistrement réussi
      await this.emitEvent('incident.created', deliveryId, saved.id);
      // Mails au planificateur et au responsable (non attendus, ne lèvent jamais)
      void this.missionMail.incidentReported(saved.id);
      return await this.findOne(saved.id);
  }

  /**
   * Photo d'un incident (fichier déjà écrit par multer). En cas d'erreur, le fichier est supprimé et
   * l'erreur renvoyée (elle était avalée : réponse 201 vide et fichier perdu).
   */
  async addAttachements(incidentId: number, checkLocalId: string, file?: Express.Multer.File){

      if (!file) throw new BadRequestException('photo is required');

      const configured = Number(process.env.MAX_ATTACHEMENT);
      const maxAttachements = Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_MAX_ATTACHEMENT;

      try {
        if ( !(await this.incidentRepository.existsBy({ id: incidentId})) ){
          throw new NotFoundException(`Incident ${incidentId} not found`);
        }

        if (await this.attachementRepository.existsBy({ checkLocalId })) {
          throw new ConflictException(`Attachement ${checkLocalId} already uploaded`);
        }

        const total = await this.attachementRepository.countBy({ incidentId });
        if (total >= maxAttachements) {
            throw new BadRequestException(`${maxAttachements} attachements max`);
        }

        const saved = await this.attachementRepository.save(this.attachementRepository.create({
          checkLocalId: checkLocalId,
          incidentId: incidentId,
          fileName: file.filename,
          mimeType: file.mimetype,
        }));
        // Temps réel : après l'enregistrement de la photo (emitEvent ne lève jamais : le fichier n'est pas supprimé)
        await this.emitEvent('incident.attachment_added', undefined, incidentId);
        const { fileData, ...attachement } = saved;
        return attachement;

      } catch (error) {
          await unlink(file.path).catch(() => undefined);
          throw error;
      }
  }

  /**
   * Événement temps réel (EventsService) : chauffeur de la mission et client de la livraison lus ici.
   * Ne lève jamais : un échec est journalisé sans faire échouer la requête.
   */
  private async emitEvent(type: MissionEventType, deliveryId: number | undefined, incidentId: number) {
      try {
          const id = deliveryId ?? (await this.incidentRepository.findOneBy({ id: incidentId }))?.deliveryId;
          const delivery = id ? await this.deliveryRepository.findOne({ where: { id }, relations: { mission: true } }) : null;
          if (!delivery?.mission) return;
          this.eventsService.emit({
              type,
              missionId: delivery.missionId,
              deliveryId: delivery.id,
              incidentId,
              driverId: delivery.mission.driverId,
              customerIds: delivery.customerId ? [delivery.customerId] : [],
              occurredAt: new Date().toISOString(),
          });
      } catch (error) {
          this.logger.error(`Événement ${type} non diffusé (incident ${incidentId})`, (error as Error).stack);
      }
  }

  /** Chemin et type MIME de la photo, pour la renvoyer au navigateur. */
  async getAttachementFile(attachementId: number, userId: number) {
      const attachement = await this.attachementRepository.findOneBy({ id: attachementId });
      if (!attachement) throw new NotFoundException(`Attachement ${attachementId} not found`);
      // Photo d'un incident hors de la visibilité du compte connecté : 404
      const scope = await this.scopeService.getScope(userId);
      if (!(await this.isVisible(attachement.incidentId, scope))) throw new NotFoundException(`Attachement ${attachementId} not found`);
      return { path: getFile(attachement.fileName), mimeType: attachement.mimeType };
  }

  /** Visibilité (ScopeService) : chauffeur → incidents des livraisons de ses missions ; client → de ses livraisons. */
  async filterIncidents(filterIncidentDto: FilterIncidentDto, userId: number) {

      const scope = await this.scopeService.getScope(userId);

      const searchTerm = filterIncidentDto.searchTerm?.trim();
      const { type, deliveryId, startDate, endDate, limit, offset } = filterIncidentDto;

      const baseQuery = this.incidentRepository.createQueryBuilder('i')
                                                .leftJoinAndSelect('i.delivery', 'd')
                                                .leftJoinAndSelect('d.deliveryNote', 'dn')
                                                .leftJoinAndSelect('i.attachements', 'a');

      // Visibilité d'abord (andWhere) : les OR de la recherche restent dans leur Brackets
      this.applyIncidentScope(baseQuery, scope);

      if (searchTerm) {
          // Colonnes qualifiées (« descriprtion » et d.customerName n'existaient pas)
          baseQuery.andWhere(
            new Brackets((query) => {
                query.where('i.cause ILIKE :searchTerm')
                      .orWhere('i.description ILIKE :searchTerm')
                      .orWhere('d.recipientName ILIKE :searchTerm')
                      .orWhere('dn.documentNumber ILIKE :searchTerm')
            }),
            { searchTerm: containsPattern(searchTerm) }
          )
      }

      if (type !== undefined) {
          baseQuery.andWhere('i.type = :type', {type});
      }

      if (deliveryId) {
          baseQuery.andWhere('i.deliveryId = :deliveryId', {deliveryId});
      }

      // Jours du fuseau de l'application, bornes incluses (startDate seul comparait la date à minuit pile)
      if (startDate || endDate) {
          const timezone = await this.timezoneService.getTimezone();
          if (startDate) baseQuery.andWhere('i.date >= :rangeStart', { rangeStart: getDayRange(timezone, startDate).start });
          if (endDate) baseQuery.andWhere('i.date < :rangeEnd', { rangeEnd: getDayRange(timezone, endDate).end });
      }

      const [data, total] = await baseQuery
                                            .orderBy('i.date', 'DESC')
                                            .addOrderBy('i.id', 'DESC')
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
   * userId : compte connecté (routes de lecture), incident hors de sa visibilité : 404.
   * Sans userId : appels internes (après signalement, modification…), sans restriction.
   */
  async findOne(id: number, userId?: number) {
      if (userId !== undefined && !(await this.isVisible(id, await this.scopeService.getScope(userId)))) {
        throw new NotFoundException(`Incident ${id} not found`);
      }

      const incident = await this.incidentRepository.findOne({
        where: { id },
        relations: { delivery: { deliveryNote: true }, attachements: true },
      });

      if (!incident) throw new NotFoundException(`Incident ${id} not found`);

      return incident;
  }

  /** Incidents d'une livraison ; livraison hors de la visibilité du compte connecté : 404 (et non une liste vide). */
  async findByDeliveryId(deliveryId: number, userId: number){

      const scope = await this.scopeService.getScope(userId);
      if (!(await this.isDeliveryVisible(deliveryId, scope))) {
        throw new NotFoundException(`Delivery ${deliveryId} not found`);
      }

      const [data, total] = await this.incidentRepository.findAndCount({
        where: { deliveryId },
        relations: { attachements: true },
        order: { date: 'DESC' },
      });

      return {data, total};
  }

  //   ------------------------ Visibilité (ScopeService) ------------------------------

  // Livraisons visibles : chauffeur → livraisons de ses missions ; client → ses livraisons
  private visibleDeliveries(scope: Scope): { sql: string; parameters: Record<string, number> } | undefined {
      if (scope.type === 'driver') {
          return {
              sql: 'SELECT sd.id FROM delivery sd INNER JOIN mission sm ON sm.id = sd.mission_id WHERE sm.driver_id = :scopeDriverId',
              parameters: { scopeDriverId: scope.driverId },
          };
      }
      if (scope.type === 'customer') {
          return {
              sql: 'SELECT sd.id FROM delivery sd WHERE sd.customer_id = :scopeCustomerId',
              parameters: { scopeCustomerId: scope.customerId },
          };
      }
      return undefined;
  }

  /** Incidents des livraisons visibles ; all : aucune restriction. */
  private applyIncidentScope(query: SelectQueryBuilder<Incident>, scope: Scope) {
      const deliveries = this.visibleDeliveries(scope);
      if (deliveries) query.andWhere(`i.deliveryId IN (${deliveries.sql})`, deliveries.parameters);
  }

  private async isVisible(incidentId: number, scope: Scope): Promise<boolean> {
      if (scope.type === 'all') return true;
      const query = this.incidentRepository.createQueryBuilder('i').where('i.id = :incidentId', { incidentId });
      this.applyIncidentScope(query, scope);
      return (await query.getCount()) > 0;
  }

  private async isDeliveryVisible(deliveryId: number, scope: Scope): Promise<boolean> {
      const deliveries = this.visibleDeliveries(scope);
      if (!deliveries) return true;
      const query = this.deliveryRepository.createQueryBuilder('d')
                                            .where('d.id = :deliveryId', { deliveryId })
                                            .andWhere(`d.id IN (${deliveries.sql})`, deliveries.parameters);
      return (await query.getCount()) > 0;
  }

  async update(id: number, updateIncidentDto: UpdateIncidentDto) {
      await this.referentialsService.assertValue(REFERENTIAL.INCIDENT_TYPE, updateIncidentDto.type, 'type');
      const incident = await this.incidentRepository.findOneBy({ id });
      if (!incident) throw new NotFoundException(`Incident ${id} not found`);
      Object.assign(incident, updateIncidentDto);
      await this.incidentRepository.save(incident);
      return await this.findOne(id);
  }

  /** Suppression douce (les photos restent sur le disque, rattachées à l'incident supprimé). */
  async remove(id: number): Promise<void> {
      if (!(await this.incidentRepository.existsBy({ id }))) throw new NotFoundException(`Incident ${id} not found`);
      await this.incidentRepository.softDelete(id);
  }
}
