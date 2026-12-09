-- Vue commune des statistiques du dashboard : KPIs, résultats et ponctualité des livraisons.
-- Une ligne par livraison (jointures sur des clés uniques : mission.id, referential_values.id).
-- Exécutée (CREATE OR REPLACE) au démarrage du serveur et par npm run seed : src/dashboard/dashboard-view.ts.
-- Aucun filtre dynamique ici : client, chauffeur et période sont appliqués par DashboardService, avant les agrégations.
CREATE OR REPLACE VIEW vw_delivery_dashboard AS
SELECT
    d.id                    AS delivery_id,
    d.status_id,
    rv.code                 AS status_code,       
    d.customer_id,
    m.driver_id,                                
    d.mission_id,
    d.date                  AS planned_date,      
    d.expected_arrival_time,                     
    d.is_closed_at          AS delivered_at,      
    d.is_closed
FROM delivery d
LEFT JOIN mission m ON m.id = d.mission_id
LEFT JOIN referential_values rv ON rv.id = d.status_id
WHERE d.deleted_at IS NULL;

-- Vue de l'utilisation de la flotte : une ligne par véhicule (jointure sur referential_values.id).
-- Statut actuel du véhicule (référentiel VEHICLE_STATUS) ; agrégée par DashboardService.
CREATE OR REPLACE VIEW vw_vehicle_dashboard AS
SELECT
    v.id                    AS vehicle_id,
    v.status_id,
    rv.code                 AS status_code
FROM vehicle v
LEFT JOIN referential_values rv ON rv.id = v.status_id
WHERE v.deleted_at IS NULL;

-- Vue des incidents : une ligne par incident (jointures sur des clés uniques : delivery.id, mission.id, referential_values.id).
-- Client, chauffeur et date prévue : ceux de la livraison concernée, pour appliquer les mêmes filtres que vw_delivery_dashboard.
CREATE OR REPLACE VIEW vw_incident_dashboard AS
SELECT
    i.id                    AS incident_id,
    i.type_id,
    rv.code                 AS type_code,
    i.date                  AS reported_at,
    i.delivery_id,
    d.customer_id,
    m.driver_id,
    d.date                  AS planned_date
FROM incident i
LEFT JOIN delivery d ON d.id = i.delivery_id
LEFT JOIN mission m ON m.id = d.mission_id
LEFT JOIN referential_values rv ON rv.id = i.type_id
WHERE i.deleted_at IS NULL;



