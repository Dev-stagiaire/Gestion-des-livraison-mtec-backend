import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateIncidentDto } from './dto/create-incident.dto';
import { UpdateIncidentDto } from './dto/update-incident.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { Incident } from './entities/incident.entity';
import { Brackets, Repository } from 'typeorm';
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
import { REFERENTIAL } from '../referentials/referential-codes.const';

@Injectable()
export class IncidentService {

  constructor(

    @InjectRepository(Incident)
    private readonly incidentRepository: Repository<Incident>,

    @InjectRepository(IncidentAttachement)
    private readonly attachementRepository: Repository<IncidentAttachement>,

    @InjectRepository(Delivery)
    private readonly deliveryRepository: Repository<Delivery>,

    private readonly timezoneService: TimezoneService,

    private readonly referentialsService: ReferentialsService,
  ){}

  /** Types d'incident : valeurs du référentiel INCIDENT_TYPE. */
  getTypes() {
      return this.referentialsService.findValuesByCode(REFERENTIAL.INCIDENT_TYPE);
  }

  /**
   * Incident signalé sur une livraison (date = maintenant, createdBy = compte connecté).
   * 404 livraison introuvable, 409 si le même checkLocalId a déjà été envoyé (renvoi hors ligne).
   */
  async reportIncident(deliveryId: number, createIncidentDto: CreateIncidentDto, userId: number){

      if (!(await this.deliveryRepository.existsBy({ id: deliveryId }))) {
          throw new NotFoundException(`Delivery ${deliveryId} not found`);
      }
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
        const { fileData, ...attachement } = saved;
        return attachement;

      } catch (error) {
          await unlink(file.path).catch(() => undefined);
          throw error;
      }
  }

  /** Chemin et type MIME de la photo, pour la renvoyer au navigateur. */
  async getAttachementFile(attachementId: number) {
      const attachement = await this.attachementRepository.findOneBy({ id: attachementId });
      if (!attachement) throw new NotFoundException(`Attachement ${attachementId} not found`);
      return { path: getFile(attachement.fileName), mimeType: attachement.mimeType };
  }

  async filterIncidents(filterIncidentDto: FilterIncidentDto) {

      const searchTerm = filterIncidentDto.searchTerm?.trim();
      const { type, deliveryId, startDate, endDate, limit, offset } = filterIncidentDto;

      const baseQuery = this.incidentRepository.createQueryBuilder('i')
                                                .leftJoinAndSelect('i.delivery', 'd')
                                                .leftJoinAndSelect('d.deliveryNote', 'dn')
                                                .leftJoinAndSelect('i.attachements', 'a');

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

  async findOne(id: number) {
      const incident = await this.incidentRepository.findOne({
        where: { id },
        relations: { delivery: { deliveryNote: true }, attachements: true },
      });

      if (!incident) throw new NotFoundException(`Incident ${id} not found`);

      return incident;
  }

  async findByDeliveryId(deliveryId: number){

      const [data, total] = await this.incidentRepository.findAndCount({
        where: { deliveryId },
        relations: { attachements: true },
        order: { date: 'DESC' },
      });

      return {data, total};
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
