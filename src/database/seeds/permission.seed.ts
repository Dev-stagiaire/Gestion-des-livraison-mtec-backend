import { DataSource } from "typeorm/browser";
import { Seeder } from "typeorm-extension";
import { permission } from "process";
import { Generic } from "../../generic/generic.service";
import { Permission } from "../../permission/entities/permission.entity";

export default class PermissionSeed implements Seeder{


    async run(dataSource: DataSource){
        const generic = new Generic();

        const permissions= [

            'CREATE_ROLE',
            'UPDATE_ROLE',
            'READ_ROLE',
            'DELETE_ROLE',

            'CREATE_PERMISSION',
            'UPDATE_PERMISSION',
            'READ_PERMISSION',
            'DELETE_PERMISSION',

            'CREATE_USER',
            'UPDATE_USER',
            'READ_USER',
            'DELETE_USER',

            // Utilisées par DriversController (@RequiredPermission)
            'CREATE_DRIVER',
            'UPDATE_DRIVER',
            'DELETE_DRIVER',

            // Utilisées par DeliveryController (@RequiredPermission)
            'CREATE_DELIVERY',
            'UPDATE_DELIVERY',
            'DELETE_DELIVERY',

            // Utilisée par MissionController (annulation / reprise d'une livraison), donnée aussi au PLANIFICATEUR
            'CANCEL_DELIVERY',

            // Utilisées par EstablishmentController (@RequiredPermission)
            'CREATE_ESTABLISHMENT',
            'UPDATE_ESTABLISHMENT',
            'DELETE_ESTABLISHMENT',
        ];

        let permissions_saved = await generic.createAfterCheck(dataSource, Permission, 'name', permissions);

    }


}