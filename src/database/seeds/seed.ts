import { AppDataSource } from "../data.source";
import AdminRolePermissions from "./admin.role.permissions.seed";
import AdminSeed from "./admin.seed";
import PermissionSeed from "./permission.seed";
import RoleSeed from "./role.seed";
import ReferentialSeed from "./referential.seed";
import DashboardViewSeed from "./dashboard-view.seed";

export async function run(){

    const roleSeed = new RoleSeed();
    const permissionSeed = new PermissionSeed();
    const adminRolePermissions = new AdminRolePermissions();
    const adminSeed = new AdminSeed();

    await AppDataSource.initialize();

    await roleSeed.run(AppDataSource);

    await permissionSeed.run(AppDataSource);

    await adminRolePermissions.run(AppDataSource);

    await adminSeed.run(AppDataSource);

    // Statuts, priorités et types (remplacent l'ancienne table mission_status)
    await new ReferentialSeed().run(AppDataSource);

    // Vue des statistiques du dashboard (après les tables delivery, mission et referential_values)
    await new DashboardViewSeed().run(AppDataSource);

    await AppDataSource.destroy();
}

run();
