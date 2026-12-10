import { Controller, Header, MessageEvent, Sse } from '@nestjs/common';
import { Observable } from 'rxjs';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ScopeService } from '../auth/access/scope.service';
import { EventsService } from './events.service';

@Controller('events')
export class EventsController {
  constructor(
    private readonly eventsService: EventsService,
    private readonly scopeService: ScopeService,
  ) {}

  /**
   * GET /events : flux SSE des événements de mission visibles par le compte connecté.
   * Protégé par l'AuthGuard global (jeton dans l'en-tête Authorization, 401 sinon) ; scope lu depuis le jeton.
   * X-Accel-Buffering : pas de mise en tampon si un proxy nginx est placé devant l'API.
   */
  @Sse()
  @Header('X-Accel-Buffering', 'no')
  async events(
    @CurrentUser() user: { sub: number },
  ): Promise<Observable<MessageEvent>> {
    const scope = await this.scopeService.getScope(user.sub);
    return this.eventsService.streamFor(user.sub, scope);
  }
}
