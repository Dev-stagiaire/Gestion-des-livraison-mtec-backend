import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource, ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { TimezoneService } from '../common/timezone.service';
import { getDayRange } from '../common/utils/date.util';
import { DELIVERY_STATUS_CODE, REFERENTIAL, VEHICLE_STATUS_CODE } from '../referentials/referential-codes.const';
import { ReferentialsService } from '../referentials/referentials.service';
import { createDashboardView, DASHBOARD_VIEW, FLEET_VIEW, INCIDENT_VIEW } from './dashboard-view';
import { FilterDashboardDto } from './dto/filter-dashboard.dto';

/** Nombre (livraisons ou véhicules) et pourcentage (0 à 100, une décimale) par rapport au total de référence. */
export interface DashboardCount { count: number; percentage: number }

/** Compteurs bruts de la vue, calculés par une seule requête d'agrégation. */
interface DashboardTotals {
  total: number;
  pending: number;
  inProgress: number;
  succeeded: number;
  resultInProgress: number;
  resultLate: number;
  onTime: number;
  deliveredLate: number;
}

// pourcentage = count / total × 100, arrondi à une décimale ; 0 quand le total est nul
const percentage = (count: number, total: number) => total ? Math.round((count / total) * 1000) / 10 : 0;
const toCount = (count: number, total: number): DashboardCount => ({ count, percentage: percentage(count, total) });

@Injectable()
export class DashboardService implements OnModuleInit {

  constructor(
      private readonly dataSource: DataSource,

      private timezoneService: TimezoneService,

      private readonly referentialsService: ReferentialsService,
  ){}

  private readonly logger = new Logger(DashboardService.name);

  /** Vues vw_delivery_dashboard, vw_vehicle_dashboard et vw_incident_dashboard (vueSql.sql) recréées au démarrage, après la synchronisation des tables. */
  async onModuleInit() {
    await createDashboardView(this.dataSource);
  }

  /**
   * KPIs, résultats et ponctualité des livraisons : une seule requête sur la vue, filtrée avant les agrégations.
   * startDate / endDate : jours (inclus) du fuseau de l'application, sur la date prévue (comme GET /delivery/all).
   * driverId : chauffeur de la mission de la livraison.
   */
  async getStatistics(filterDashboardDto: FilterDashboardDto) {
    const [totals, fleet, incidents] = await Promise.all([
      this.getTotals(filterDashboardDto),
      this.getFleet(),
      this.getIncidents(filterDashboardDto),
    ]);

    return {
      kpis: this.getKpis(totals),
      results: this.getResults(totals),
      punctuality: this.getPunctuality(totals),
      fleet,
      incidents,
    };
  }

  /**
   * Utilisation de la flotte : statut actuel des véhicules (référentiel VEHICLE_STATUS), une requête sur vw_vehicle_dashboard.
   * Photographie du parc à l'instant présent : les filtres client, chauffeur et période ne s'y appliquent pas.
   * - inService : « En mission » ; available : « Disponible » ; immobilized : « En maintenance » ou « Immobilisé ».
   * Pourcentages par rapport au total des véhicules ; usageRate = en service / total × 100.
   */
  private async getFleet() {

      const query = this.dataSource.createQueryBuilder()
                                    .from(FLEET_VIEW, 'f')
                                    .select('COUNT(*)', 'total')
                                    .addSelect('COUNT(*) FILTER (WHERE f.status_code = :onMission)', 'inService')
                                    .addSelect('COUNT(*) FILTER (WHERE f.status_code = :available)', 'available')
                                    .addSelect('COUNT(*) FILTER (WHERE f.status_code IN (:...immobilized))', 'immobilized')
                                    .setParameters({
                                      onMission: VEHICLE_STATUS_CODE.ON_MISSION,
                                      available: VEHICLE_STATUS_CODE.AVAILABLE,
                                      immobilized: [VEHICLE_STATUS_CODE.MAINTENANCE, VEHICLE_STATUS_CODE.IMMOBILIZED],
                                    });

      try {
        const row = await query.getRawOne<Record<'total' | 'inService' | 'available' | 'immobilized', string>>();
        const total = Number(row?.total ?? 0);
        const inService = Number(row?.inService ?? 0);
        return {
          total,
          inService: toCount(inService, total),
          available: toCount(Number(row?.available ?? 0), total),
          immobilized: toCount(Number(row?.immobilized ?? 0), total),
          usageRate: percentage(inService, total),
        };
      } catch (error) {
        this.logger.error("Échec du calcul de l'utilisation de la flotte", (error as Error).stack);
        throw error;
      }
  }

  /** Total, en attente, en cours, réussies : statuts du référentiel DELIVERY_STATUS. */
  private getKpis(totals: DashboardTotals) {
    return {
      total: totals.total,
      pending: totals.pending,
      inProgress: totals.inProgress,
      succeeded: totals.succeeded,
    };
  }

  /**
   * Répartition exclusive des livraisons ; pourcentages par rapport au total filtré
   * (les livraisons planifiées, confirmées ou en attente dans les délais n'entrent dans aucune catégorie).
   * - completed : statut « Réussie » ;
   * - late : non réussie et heure d'arrivée prévue dépassée (actuellement en retard) ;
   * - in_progress : statut « En cours », pas en retard ;
   * - failed : le référentiel DELIVERY_STATUS n'a pas de statut d'échec, donc toujours 0.
   */
  private getResults(totals: DashboardTotals) {
    return {
      total: totals.total,
      completed: toCount(totals.succeeded, totals.total),
      in_progress: toCount(totals.resultInProgress, totals.total),
      late: toCount(totals.resultLate, totals.total),
      failed: toCount(0, totals.total),
    };
  }

  /**
   * Livraisons réussies dont l'heure prévue et l'heure réelle sont connues (évaluables) :
   * à l'heure si livrée avant ou exactement à l'heure prévue, en retard sinon.
   * Les autres (non terminées, heure prévue absente) ne sont pas évaluées.
   * rate = à l'heure / évaluées × 100.
   */
  private getPunctuality(totals: DashboardTotals) {
    const evaluated = totals.onTime + totals.deliveredLate;
    return {
      evaluated,
      onTime: toCount(totals.onTime, evaluated),
      late: toCount(totals.deliveredLate, evaluated),
      rate: percentage(totals.onTime, evaluated),
    };
  }

  private async getTotals(filterDashboardDto: FilterDashboardDto): Promise<DashboardTotals> {

      // Livraison terminée et évaluable : réussie, avec heure réelle et heure prévue
      const evaluable = `v.status_code = :succeeded AND v.delivered_at IS NOT NULL AND v.expected_arrival_time IS NOT NULL`;
      // Actuellement en retard : pas encore réussie et heure prévue dépassée
      const overdue = `v.status_code IS DISTINCT FROM :succeeded AND v.expected_arrival_time < now()`;

      const query = this.dataSource.createQueryBuilder()
                                    .from(DASHBOARD_VIEW, 'v')
                                    .select('COUNT(*)', 'total')
                                    .addSelect('COUNT(*) FILTER (WHERE v.status_code = :pending)', 'pending')
                                    .addSelect('COUNT(*) FILTER (WHERE v.status_code = :inProgress)', 'inProgress')
                                    .addSelect('COUNT(*) FILTER (WHERE v.status_code = :succeeded)', 'succeeded')
                                    .addSelect(`COUNT(*) FILTER (WHERE v.status_code = :inProgress AND NOT (${overdue}))`, 'resultInProgress')
                                    .addSelect(`COUNT(*) FILTER (WHERE ${overdue})`, 'resultLate')
                                    .addSelect(`COUNT(*) FILTER (WHERE ${evaluable} AND v.delivered_at <= v.expected_arrival_time)`, 'onTime')
                                    .addSelect(`COUNT(*) FILTER (WHERE ${evaluable} AND v.delivered_at > v.expected_arrival_time)`, 'deliveredLate')
                                    .setParameters({
                                      pending: DELIVERY_STATUS_CODE.PENDING,
                                      inProgress: DELIVERY_STATUS_CODE.IN_PROGRESS,
                                      succeeded: DELIVERY_STATUS_CODE.SUCCEEDED,
                                    });

      await this.applyFilters(query, filterDashboardDto);

      try {
        // COUNT(*) est un bigint : renvoyé en chaîne par PostgreSQL
        const row = await query.getRawOne<Record<keyof DashboardTotals, string>>();
        return {
          total: Number(row?.total ?? 0),
          pending: Number(row?.pending ?? 0),
          inProgress: Number(row?.inProgress ?? 0),
          succeeded: Number(row?.succeeded ?? 0),
          resultInProgress: Number(row?.resultInProgress ?? 0),
          resultLate: Number(row?.resultLate ?? 0),
          onTime: Number(row?.onTime ?? 0),
          deliveredLate: Number(row?.deliveredLate ?? 0),
        };
      } catch (error) {
        this.logger.error('Échec du calcul des statistiques du dashboard', (error as Error).stack);
        throw error;
      }
  }

  /**
   * Incidents par type (référentiel INCIDENT_TYPE) : une requête GROUP BY sur vw_incident_dashboard, avec les mêmes filtres
   * que les livraisons (client, chauffeur, date prévue de la livraison concernée).
   * Tous les types sont renvoyés, dans l'ordre du référentiel (0 si aucun incident) ; pourcentages par rapport au total.
   */
  private async getIncidents(filterDashboardDto: FilterDashboardDto) {

      const query = this.dataSource.createQueryBuilder()
                                    .from(INCIDENT_VIEW, 'v')
                                    .select('v.type_id', 'typeId')
                                    .addSelect('COUNT(*)', 'count')
                                    .groupBy('v.type_id');

      await this.applyFilters(query, filterDashboardDto);

      try {
        const [rows, { data: types }] = await Promise.all([
          query.getRawMany<{ typeId: number | null; count: string }>(),
          this.referentialsService.findValuesByCode(REFERENTIAL.INCIDENT_TYPE),
        ]);
        const counts = new Map(rows.map((row) => [row.typeId, Number(row.count)]));
        // Incidents sans type (anciennes données) : comptés dans le total seulement
        const total = rows.reduce((sum, row) => sum + Number(row.count), 0);
        return {
          total,
          types: types.map((type) => ({
            id: type.id,
            code: type.code,
            name: type.name,
            ...toCount(counts.get(type.id) ?? 0, total),
          })),
        };
      } catch (error) {
        this.logger.error('Échec du calcul des incidents du dashboard', (error as Error).stack);
        throw error;
      }
  }

  /**
   * Filtres communs (alias v) : client, chauffeur, et période sur la date prévue de la livraison,
   * en jours inclus du fuseau de l'application (comme GET /delivery/all).
   */
  private async applyFilters(query: SelectQueryBuilder<ObjectLiteral>, filterDashboardDto: FilterDashboardDto) {

      const { startDate, endDate, customerId, driverId } = filterDashboardDto;

      if (customerId) {
          query.andWhere('v.customer_id = :customerId', { customerId });
      }

      if (driverId) {
          query.andWhere('v.driver_id = :driverId', { driverId });
      }

      if (startDate || endDate) {
          const timezone = await this.timezoneService.getTimezone();
          if (startDate) query.andWhere('v.planned_date >= :rangeStart', { rangeStart: getDayRange(timezone, startDate).start });
          if (endDate) query.andWhere('v.planned_date < :rangeEnd', { rangeEnd: getDayRange(timezone, endDate).end });
      }
  }
}
