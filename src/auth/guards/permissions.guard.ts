import { CanActivate, ExecutionContext, Injectable, NotFoundException } from "@nestjs/common";
import { Observable } from "rxjs";
import { Reflector } from '@nestjs/core';
import { permission } from "process";
import { dir } from "console";
import { UserService } from "../../user/user.service";
import { PERMISSION_KEY } from "../../common/decorators/required.permission.decorator";

@Injectable()
export class PermissionsGuard implements CanActivate{

    constructor( private reflector: Reflector,
        private userService: UserService,
    ){}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        
        const requiredPermissions = await this.reflector.getAllAndOverride(PERMISSION_KEY,[
            context.getHandler(),
            context.getClass(),
        ])

        if (!requiredPermissions) return true;

        const { user } = context.switchToHttp().getRequest();
        const user_ = await this.userService.findById(user.sub);
        
        if(!user_) throw new NotFoundException("User not found");

        // console.dir(user_);

        // Utilisateur sans rôle : aucune permission (403, au lieu d'une TypeError en 500)
        const user_permissions = (user_.role?.permissions ?? [])
            .map(permission => permission.name.trim());

        return requiredPermissions.every(permission => user_permissions.includes(permission));

    }
    
}