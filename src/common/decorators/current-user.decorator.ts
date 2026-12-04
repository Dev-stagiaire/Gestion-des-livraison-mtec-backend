import { createParamDecorator, ExecutionContext } from "@nestjs/common";

// Utilisateur du jeton JWT (payload : { sub, ... }) déposé dans la requête par AuthGuard.
// Nest appelle la fabrique avec (data, context) : le contexte est le 2e paramètre.
export const CurrentUser = createParamDecorator(
    (_data: unknown, context: ExecutionContext) => context.switchToHttp().getRequest().user,
);
