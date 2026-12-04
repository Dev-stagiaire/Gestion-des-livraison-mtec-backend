import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { DashboardService } from './dashboard.service';
import { TimezoneService } from '../common/timezone.service';
import { DASHBOARD_VIEW, FLEET_VIEW, INCIDENT_VIEW } from './dashboard-view';
import { ReferentialsService } from '../referentials/referentials.service';
import { REFERENTIAL } from '../referentials/referential-codes.const';
import { refId, referentialsServiceMock } from '../referentials/testing/referentials.mock';

const INCIDENT_TYPE = (code: string) => refId(REFERENTIAL.INCIDENT_TYPE, code);

// Ligne renvoyée par PostgreSQL : COUNT(*) en chaîne
const row = (overrides: Record<string, string> = {}) => ({
  total: '20', pending: '3', inProgress: '5', succeeded: '8',
  resultInProgress: '4', resultLate: '2', onTime: '6', deliveredLate: '1',
  ...overrides,
});

const buildQueryBuilder = (result: Record<string, string> | undefined) => {
  const qb: Record<string, jest.Mock> = {};
  for (const method of ['from', 'select', 'addSelect', 'setParameters', 'andWhere', 'groupBy']) {
    qb[method] = jest.fn().mockReturnValue(qb);
  }
  qb.getRawOne = jest.fn().mockResolvedValue(result);
  qb.getRawMany = jest.fn().mockResolvedValue([]);
  return qb;
};

describe('DashboardService', () => {
  let service: DashboardService;
  let qb: Record<string, jest.Mock>;
  let fleetQb: Record<string, jest.Mock>;
  let incidentQb: Record<string, jest.Mock>;
  let dataSource: { createQueryBuilder: jest.Mock; query: jest.Mock };

  beforeEach(async () => {
    qb = buildQueryBuilder(row());
    fleetQb = buildQueryBuilder({ total: '8', inService: '3', available: '4', immobilized: '1' });
    incidentQb = buildQueryBuilder(undefined);
    // Incidents groupés par type : 3 colis endommagés, 1 client absent, 1 sans type
    incidentQb.getRawMany.mockResolvedValue([
      { typeId: INCIDENT_TYPE('DAMAGED_PACKAGE'), count: '3' },
      { typeId: INCIDENT_TYPE('CUSTOMER_ABSENT'), count: '1' },
      { typeId: null, count: '1' },
    ]);
    // 1re requête : livraisons ; 2e : flotte ; 3e : incidents
    dataSource = { createQueryBuilder: jest.fn().mockReturnValueOnce(qb).mockReturnValueOnce(fleetQb).mockReturnValueOnce(incidentQb), query: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DashboardService,
        { provide: DataSource, useValue: dataSource },
        { provide: TimezoneService, useValue: { getTimezone: jest.fn().mockResolvedValue('Indian/Antananarivo') } },
        { provide: ReferentialsService, useValue: referentialsServiceMock() },
      ],
    }).compile();

    service = module.get(DashboardService);
  });

  it('should create the views from vueSql.sql on startup', async () => {
    await service.onModuleInit();

    expect(dataSource.query).toHaveBeenCalledWith(expect.stringContaining(`CREATE OR REPLACE VIEW ${DASHBOARD_VIEW}`));
    expect(dataSource.query).toHaveBeenCalledWith(expect.stringContaining(`CREATE OR REPLACE VIEW ${FLEET_VIEW}`));
    expect(dataSource.query).toHaveBeenCalledWith(expect.stringContaining(`CREATE OR REPLACE VIEW ${INCIDENT_VIEW}`));
  });

  it('should return the KPIs, results and punctuality from a single aggregate query on the view, and the fleet usage', async () => {
    const stats = await service.getStatistics({});

    expect(dataSource.createQueryBuilder).toHaveBeenCalledTimes(3);
    expect(qb.from).toHaveBeenCalledWith(DASHBOARD_VIEW, 'v');
    expect(qb.setParameters).toHaveBeenCalledWith({ pending: 'PENDING', inProgress: 'IN_PROGRESS', succeeded: 'SUCCEEDED' });
    expect(qb.andWhere).not.toHaveBeenCalled();
    expect(fleetQb.from).toHaveBeenCalledWith(FLEET_VIEW, 'f');
    expect(fleetQb.setParameters).toHaveBeenCalledWith({ onMission: 'ON_MISSION', available: 'AVAILABLE', immobilized: ['MAINTENANCE', 'IMMOBILIZED'] });
    expect(fleetQb.andWhere).not.toHaveBeenCalled();
    expect(stats).toEqual({
      kpis: { total: 20, pending: 3, inProgress: 5, succeeded: 8 },
      results: {
        total: 20,
        completed: { count: 8, percentage: 40 },
        in_progress: { count: 4, percentage: 20 },
        late: { count: 2, percentage: 10 },
        failed: { count: 0, percentage: 0 },
      },
      punctuality: {
        evaluated: 7,
        onTime: { count: 6, percentage: 85.7 },
        late: { count: 1, percentage: 14.3 },
        rate: 85.7,
      },
      fleet: {
        total: 8,
        inService: { count: 3, percentage: 37.5 },
        available: { count: 4, percentage: 50 },
        immobilized: { count: 1, percentage: 12.5 },
        usageRate: 37.5,
      },
      incidents: {
        total: 5,
        types: [
          { id: INCIDENT_TYPE('DAMAGED_PACKAGE'), code: 'DAMAGED_PACKAGE', name: 'Colis endommagé', count: 3, percentage: 60 },
          { id: INCIDENT_TYPE('CUSTOMER_ABSENT'), code: 'CUSTOMER_ABSENT', name: 'Client absent', count: 1, percentage: 20 },
          { id: INCIDENT_TYPE('WRONG_ADDRESS'), code: 'WRONG_ADDRESS', name: 'Adresse erronée', count: 0, percentage: 0 },
          { id: INCIDENT_TYPE('DELIVERY_REFUSED'), code: 'DELIVERY_REFUSED', name: 'Livraison refusée', count: 0, percentage: 0 },
          { id: INCIDENT_TYPE('VEHICLE_BREAKDOWN'), code: 'VEHICLE_BREAKDOWN', name: 'Panne du véhicule', count: 0, percentage: 0 },
        ],
      },
    });
    expect(incidentQb.from).toHaveBeenCalledWith(INCIDENT_VIEW, 'v');
    expect(incidentQb.groupBy).toHaveBeenCalledWith('v.type_id');
  });

  it('should apply the customer, driver and local-day period filters before aggregating', async () => {
    await service.getStatistics({ customerId: 4, driverId: 9, startDate: '2026-11-01', endDate: '2026-11-30' });

    expect(qb.andWhere).toHaveBeenCalledWith('v.customer_id = :customerId', { customerId: 4 });
    expect(qb.andWhere).toHaveBeenCalledWith('v.driver_id = :driverId', { driverId: 9 });
    // Jours inclus à Antananarivo (UTC+3) : du 01/11 00:00 au 01/12 00:00 heure locale
    expect(qb.andWhere).toHaveBeenCalledWith('v.planned_date >= :rangeStart', { rangeStart: new Date('2026-10-31T21:00:00.000Z') });
    expect(qb.andWhere).toHaveBeenCalledWith('v.planned_date < :rangeEnd', { rangeEnd: new Date('2026-11-30T21:00:00.000Z') });
    // Incidents : mêmes filtres que les livraisons
    expect(incidentQb.andWhere).toHaveBeenCalledWith('v.customer_id = :customerId', { customerId: 4 });
    expect(incidentQb.andWhere).toHaveBeenCalledWith('v.driver_id = :driverId', { driverId: 9 });
    expect(incidentQb.andWhere).toHaveBeenCalledWith('v.planned_date >= :rangeStart', { rangeStart: new Date('2026-10-31T21:00:00.000Z') });
    // Flotte : statut actuel des véhicules, sans filtre
    expect(fleetQb.andWhere).not.toHaveBeenCalled();
  });

  it('should return zeros without dividing by zero when no delivery and no vehicle match', async () => {
    qb.getRawOne.mockResolvedValue(row({
      total: '0', pending: '0', inProgress: '0', succeeded: '0', resultInProgress: '0', resultLate: '0', onTime: '0', deliveredLate: '0',
    }));

    fleetQb.getRawOne.mockResolvedValue({ total: '0', inService: '0', available: '0', immobilized: '0' });
    incidentQb.getRawMany.mockResolvedValue([]);

    const stats = await service.getStatistics({ customerId: 1 });

    expect(stats.results.completed).toEqual({ count: 0, percentage: 0 });
    expect(stats.punctuality).toEqual({ evaluated: 0, onTime: { count: 0, percentage: 0 }, late: { count: 0, percentage: 0 }, rate: 0 });
    expect(stats.fleet).toEqual({ total: 0, inService: { count: 0, percentage: 0 }, available: { count: 0, percentage: 0 }, immobilized: { count: 0, percentage: 0 }, usageRate: 0 });
    expect(stats.incidents.total).toBe(0);
    expect(stats.incidents.types.every((type) => type.count === 0 && type.percentage === 0)).toBe(true);
  });

  it('should rethrow a database error', async () => {
    qb.getRawOne.mockRejectedValue(new Error('relation "vw_delivery_dashboard" does not exist'));

    await expect(service.getStatistics({})).rejects.toThrow('does not exist');
  });
});
