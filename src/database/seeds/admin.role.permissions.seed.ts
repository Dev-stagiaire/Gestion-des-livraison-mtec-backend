
import { DataSource } from "typeorm";
import { Seeder } from "typeorm-extension";
import { Role } from "../../role/entities/role.entity";
import { Permission } from "../../permission/entities/permission.entity";

export default class AdminRolePermissions implements Seeder{

    async run(dataSource: DataSource){

        const role = await dataSource.getRepository(Role).findOne({
            where: { name: 'ADMIN'},
            relations: ['permissions'],
        });

        const permissions = await dataSource.getRepository(Permission).find();

        if(!role || !permissions){
           throw new Error("Role or permissions doesn t exist");
        }

        const permissions_to_add = (await permissions).filter(
            permissions_ => !role.permissions.some(
                role_permission => role_permission.id === permissions_.id
        ));

        await dataSource
            .createQueryBuilder()
            .relation(Role, "permissions")
            .of(role)        
            .add(permissions_to_add); 

        // PLANIFICATEUR : annulation et reprise des livraisons (ses autres permissions ne sont pas modifiées)
        const planner = await dataSource.getRepository(Role).findOne({ where: { name: 'PLANIFICATEUR' }, relations: ['permissions'] });
        const cancelDelivery = permissions.find((item) => item.name === 'CANCEL_DELIVERY');
        if (planner && cancelDelivery && !planner.permissions.some((item) => item.id === cancelDelivery.id)) {
            await dataSource.createQueryBuilder().relation(Role, "permissions").of(planner).add(cancelDelivery);
        }
        
        console.log(true);
    }
}