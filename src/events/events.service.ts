import {
  HttpException,
  HttpStatus,
  Injectable,
  MessageEvent,
} from '@nestjs/common';
import {
  defer,
  filter,
  finalize,
  interval,
  map,
  merge,
  Observable,
  Subject,
} from 'rxjs';
import { Scope } from '../auth/access/scope.types';
import { InternalEvent, MissionEvent } from './events.types';

export const MAX_CONNECTIONS_PER_USER = 5;
// Message de maintien de connexion (proxies, mobiles qui coupent un flux silencieux)
export const HEARTBEAT_MS = 25_000;

// Champs publics seulement (liste blanche) : driverId et customerIds ne sortent jamais
const toPublic = ({
  type,
  missionId,
  deliveryId,
  incidentId,
  occurredAt,
}: InternalEvent): MissionEvent => ({
  type,
  missionId,
  deliveryId,
  incidentId,
  occurredAt,
});

/**
 * Diffusion en mémoire des événements de mission vers les flux SSE ouverts.
 * shortcut: bus en mémoire, valable pour UNE instance du serveur ; plusieurs instances : bus partagé (Redis).
 */
@Injectable()
export class EventsService {
  private readonly bus = new Subject<InternalEvent>();
  // Flux ouverts par utilisateur : un client qui se reconnecte en boucle ne sature pas le serveur
  private readonly connections = new Map<number, number>();

  /** À appeler APRÈS un enregistrement réussi en base. */
  emit(event: InternalEvent) {
    this.bus.next(event);
  }

  /**
   * Flux d'un compte connecté, filtré par son scope (ScopeService, lu depuis le jeton).
   * 429 au-delà de MAX_CONNECTIONS_PER_USER flux ouverts. Le compteur et l'abonnement au bus sont libérés
   * à la fermeture du flux (Nest désabonne l'Observable quand le client se déconnecte).
   */
  streamFor(userId: number, scope: Scope): Observable<MessageEvent> {
    if ((this.connections.get(userId) ?? 0) >= MAX_CONNECTIONS_PER_USER) {
      throw new HttpException(
        'Trop de connexions temps réel ouvertes',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const events$ = this.bus.pipe(
      filter((event) => this.canSee(scope, event)),
      map((event): MessageEvent => ({ data: toPublic(event) })),
    );
    const heartbeat$ = interval(HEARTBEAT_MS).pipe(
      map((): MessageEvent => ({ type: 'ping', data: {} })),
    );

    return defer(() => {
      this.connections.set(userId, (this.connections.get(userId) ?? 0) + 1);
      return merge(events$, heartbeat$);
    }).pipe(
      finalize(() => {
        const left = (this.connections.get(userId) ?? 1) - 1;
        if (left > 0) this.connections.set(userId, left);
        else this.connections.delete(userId);
      }),
    );
  }

  /** Même visibilité que les listes : all → tout ; chauffeur → ses missions ; client → ses livraisons. */
  private canSee(scope: Scope, event: InternalEvent): boolean {
    if (scope.type === 'all') return true;
    if (scope.type === 'driver') return event.driverId === scope.driverId;
    return event.customerIds.includes(scope.customerId);
  }
}
