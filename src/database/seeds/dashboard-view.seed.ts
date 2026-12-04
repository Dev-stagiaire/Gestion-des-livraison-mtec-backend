import { DataSource } from "typeorm";
import { Seeder } from "typeorm-extension";
import { createDashboardView } from "../../dashboard/dashboard-view";

// Vue vw_delivery_dashboard (vueSql.sql) : le serveur la recrée aussi à chaque démarrage
export default class DashboardViewSeed implements Seeder{

    async run(dataSource: DataSource){
        await createDashboardView(dataSource);
    }
}
