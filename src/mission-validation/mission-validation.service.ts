import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { Mission } from '../mission/entities/mission.entity';
import { MissionValidation } from '../mission/entities/mission-validation.entity';
import { FilterMissionValidationDto } from './dto/filter-mission-validation.dto';

type ValidationType = MissionValidation['type'];
const TYPES: ValidationType[] = ['delivery_plan', 'closure'];

/** Ligne de la liste : validation faite, ou attendue (id, validatedBy, validatedAt, validationDate à null). */
export interface MissionValidationRow {
  id: number | null;
  missionId: number;
  type: ValidationType;
  validatedBy: number | null;
  validatedAt: Date | null;
  validationDate: string | null;
  validatedByUser: {
    id: number;
    first_name: string;
    last_name?: string;
  } | null;
  mission: Mission;
}

// Champs de la mission affichés dans la liste (chauffeur et véhicule : filtres et colonnes)
const MISSION_FIELDS = [
  'mission.id',
  'mission.reference',
  'mission.date',
  'mission.driverId',
  'mission.vehicleId',
  'mission.isClosed',
];
const RELATED_FIELDS = [
  'driver.id',
  'driver.name',
  'driver.matricule',
  'vehicle.id',
  'vehicle.name',
  'vehicle.immatriculation',
];

/**
 * Validations des missions pour le responsable. Les validations attendues ne sont pas en base
 * (mission_validation n'est créée qu'à la validation) : elles sont calculées depuis les missions.
 * Les validations elles-mêmes restent faites par PATCH /mission/:id/validate/planing et /validate/closure.
 */
@Injectable()
export class MissionValidationService {
  constructor(
    @InjectRepository(Mission)
    private readonly missionRepository: Repository<Mission>,
    @InjectRepository(MissionValidation)
    private readonly validationRepository: Repository<MissionValidation>,
  ) {}

  /** Nombre de validations attendues (cloche du responsable). */
  async countPending(): Promise<{ count: number }> {
    const counts = await Promise.all(
      TYPES.map((type) => this.pendingQuery(type, {}).getCount()),
    );
    return { count: counts.reduce((total, count) => total + count, 0) };
  }

  /** En attente (par défaut) ; « all » : en attente d'abord, puis validations faites (plus récentes d'abord). */
  async findAll(
    filter: FilterMissionValidationDto,
  ): Promise<{ data: MissionValidationRow[]; total: number }> {
    const { offset, limit } = filter;
    // shortcut: attentes lues en entier puis paginées en mémoire (quelques dizaines en pratique) ; si elles se comptent en milliers : UNION SQL paginée
    const pending = await this.findPending(filter);
    const pendingPage = pending.slice(offset, offset + limit);
    if (filter.status !== 'all')
      return { data: pendingPage, total: pending.length };

    // Validations faites : à la suite des attentes (pagination continue sur les deux listes)
    const doneQuery = this.doneQuery(filter);
    const remaining = limit - pendingPage.length;
    if (remaining === 0)
      return {
        data: pendingPage,
        total: pending.length + (await doneQuery.getCount()),
      };

    const [done, doneCount] = await doneQuery
      .skip(Math.max(0, offset - pending.length))
      .take(remaining)
      .getManyAndCount();
    return {
      data: [...pendingPage, ...done.map(toRow)],
      total: pending.length + doneCount,
    };
  }

  private async findPending(
    filter: FilterMissionValidationDto,
  ): Promise<MissionValidationRow[]> {
    const types = filter.type ? [filter.type] : TYPES;
    const rows = await Promise.all(
      types.map(async (type) =>
        (await this.pendingQuery(type, filter).getMany()).map(
          (mission): MissionValidationRow => ({
            id: null,
            missionId: mission.id,
            type,
            validatedBy: null,
            validatedAt: null,
            validationDate: null,
            validatedByUser: null,
            mission,
          }),
        ),
      ),
    );
    // Plus anciennes missions d'abord
    return rows
      .flat()
      .sort(
        (a, b) =>
          String(a.mission.date).localeCompare(String(b.mission.date)) ||
          a.missionId - b.missionId,
      );
  }

  /**
   * Missions qui attendent une validation de ce type.
   * Planning : mission ouverte, avec au moins une livraison, sans validation de planning.
   * Clôture : mission clôturée par le chauffeur (isClosed), sans validation de clôture.
   */
  private pendingQuery(
    type: ValidationType,
    filter: Pick<FilterMissionValidationDto, 'driverId' | 'vehicleId'>,
  ) {
    const query = this.missionRepository
      .createQueryBuilder('mission')
      .select(MISSION_FIELDS)
      .leftJoin('mission.driver', 'driver')
      .leftJoin('mission.vehicle', 'vehicle')
      .addSelect(RELATED_FIELDS)
      .where('mission.isClosed = :closed', { closed: type === 'closure' })
      .andWhere(
        'NOT EXISTS (SELECT 1 FROM mission_validation mv WHERE mv.mission_id = mission.id AND mv.type = :type AND mv.deleted_at IS NULL)',
        { type },
      );
    if (type === 'delivery_plan') {
      query.andWhere(
        'EXISTS (SELECT 1 FROM delivery d WHERE d.mission_id = mission.id AND d.deleted_at IS NULL)',
      );
    }
    return this.filterMission(query, filter);
  }

  private doneQuery(filter: FilterMissionValidationDto) {
    const query = this.validationRepository
      .createQueryBuilder('validation')
      .innerJoin('validation.mission', 'mission')
      .addSelect(MISSION_FIELDS)
      .leftJoin('mission.driver', 'driver')
      .leftJoin('mission.vehicle', 'vehicle')
      .addSelect(RELATED_FIELDS)
      // Valideur : identité seulement (ni mot de passe ni OTP)
      .leftJoin('validation.validatedByUser', 'user')
      .addSelect(['user.id', 'user.first_name', 'user.last_name'])
      .orderBy('validation.validatedAt', 'DESC')
      .addOrderBy('validation.id', 'DESC');
    if (filter.type)
      query.andWhere('validation.type = :type', { type: filter.type });
    return this.filterMission(query, filter);
  }

  private filterMission<T extends Mission | MissionValidation>(
    query: SelectQueryBuilder<T>,
    {
      driverId,
      vehicleId,
    }: Pick<FilterMissionValidationDto, 'driverId' | 'vehicleId'>,
  ) {
    if (driverId) query.andWhere('mission.driverId = :driverId', { driverId });
    if (vehicleId)
      query.andWhere('mission.vehicleId = :vehicleId', { vehicleId });
    return query;
  }
}

const toRow = (validation: MissionValidation): MissionValidationRow => ({
  id: validation.id,
  missionId: validation.missionId,
  type: validation.type,
  validatedBy: validation.validatedBy,
  validatedAt: validation.validatedAt,
  validationDate: validation.validationDate,
  validatedByUser: validation.validatedByUser ?? null,
  mission: validation.mission,
});
