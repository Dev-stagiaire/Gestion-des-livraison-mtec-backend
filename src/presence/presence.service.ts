import { Inject, Injectable } from '@nestjs/common';
import { PresenceStatusDto } from './dto/presence-status.dto';
import {
  PRESENCE_STORE,
  type PresenceRecord,
  type PresenceStore,
} from './presence.store';

/** Rôles qui voient la présence des chauffeurs (room « managers » et GET /presence/drivers/:driverId). */
export const MANAGER_ROLES = ['ADMIN', 'RESPONSABLE'];

const toStatus = (
  driverId: number,
  record?: PresenceRecord,
): PresenceStatusDto => ({
  driverId: String(driverId),
  online: record?.online ?? false,
  lastSeenAt: record ? record.lastSeenAt.toISOString() : null,
});

/** Présence des chauffeurs : en ligne tant qu'au moins une socket de l'application mobile est ouverte. */
@Injectable()
export class PresenceService {
  // Sockets ouvertes par chauffeur (plusieurs appareils, ou reconnexion avant la fermeture de l'ancienne socket)
  private readonly sockets = new Map<number, Set<string>>();

  constructor(@Inject(PRESENCE_STORE) private readonly store: PresenceStore) {}

  async connect(
    driverId: number,
    socketId: string,
  ): Promise<PresenceStatusDto> {
    const sockets = this.sockets.get(driverId) ?? new Set<string>();
    sockets.add(socketId);
    this.sockets.set(driverId, sockets);
    await this.store.setOnline(driverId, new Date());
    return this.getStatus(driverId);
  }

  /** Statut hors ligne quand la dernière socket du chauffeur est fermée ; null s'il en reste une ouverte. */
  async disconnect(
    driverId: number,
    socketId: string,
  ): Promise<PresenceStatusDto | null> {
    const sockets = this.sockets.get(driverId);
    sockets?.delete(socketId);
    if (sockets?.size) return null;
    this.sockets.delete(driverId);
    await this.store.setOffline(driverId, new Date());
    return this.getStatus(driverId);
  }

  heartbeat(driverId: number): Promise<void> {
    return this.store.touch(driverId, new Date());
  }

  async getStatus(driverId: number): Promise<PresenceStatusDto> {
    return toStatus(driverId, await this.store.get(driverId));
  }
}
