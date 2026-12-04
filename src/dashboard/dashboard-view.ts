import { readFileSync } from 'fs';
import { join } from 'path';
import { DataSource } from 'typeorm';

/** Vues des statistiques du dashboard, définies dans vueSql.sql à la racine du projet : livraisons (vue commune des KPIs, résultats et ponctualité). */
export const DASHBOARD_VIEW = 'vw_delivery_dashboard';

/** Vue de l'utilisation de la flotte ; définie dans le même fichier. */
export const FLEET_VIEW = 'vw_vehicle_dashboard';

/** Vue des incidents ; définie dans le même fichier. */
export const INCIDENT_VIEW = 'vw_incident_dashboard';

// Lancé depuis la racine du projet (npm run start, npm run seed, jest) : même chemin pour src/ et dist/
const DASHBOARD_VIEW_FILE = join(process.cwd(), 'vueSql.sql');

/** CREATE OR REPLACE VIEW : sans effet sur les données, relancé à chaque démarrage. */
export async function createDashboardView(dataSource: DataSource) {
    await dataSource.query(readFileSync(DASHBOARD_VIEW_FILE, 'utf8'));
}
