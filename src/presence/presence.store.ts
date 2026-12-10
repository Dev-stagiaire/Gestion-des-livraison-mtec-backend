import { Injectable } from '@nestjs/common';

export interface PresenceRecord {
  online: boolean;
  lastSeenAt: Date;
}

/**
 * Stockage des statuts de présence. Méthodes asynchrones : une implémentation partagée (Redis)
 * pourra remplacer InMemoryPresenceStore sans changer PresenceService.
 */
export interface PresenceStore {
  setOnline(driverId: number, at: Date): Promise<void>;
  setOffline(driverId: number, at: Date): Promise<void>;
  /** Met à jour lastSeenAt d'un chauffeur déjà connu, sans changer online. */
  touch(driverId: number, at: Date): Promise<void>;
  get(driverId: number): Promise<PresenceRecord | undefined>;
  getMany(driverIds: number[]): Promise<Map<number, PresenceRecord>>;
}

export const PRESENCE_STORE = Symbol('PRESENCE_STORE');

/** shortcut: en mémoire, perdu au redémarrage et valable pour UNE instance ; plusieurs instances : store Redis. */
@Injectable()
export class InMemoryPresenceStore implements PresenceStore {
  private readonly records = new Map<number, PresenceRecord>();

  setOnline(driverId: number, at: Date) {
    this.records.set(driverId, { online: true, lastSeenAt: at });
    return Promise.resolve();
  }

  setOffline(driverId: number, at: Date) {
    this.records.set(driverId, { online: false, lastSeenAt: at });
    return Promise.resolve();
  }

  touch(driverId: number, at: Date) {
    const record = this.records.get(driverId);
    if (record) record.lastSeenAt = at;
    return Promise.resolve();
  }

  get(driverId: number) {
    const record = this.records.get(driverId);
    return Promise.resolve(record ? { ...record } : undefined);
  }

  getMany(driverIds: number[]) {
    const found = new Map<number, PresenceRecord>();
    for (const driverId of driverIds) {
      const record = this.records.get(driverId);
      if (record) found.set(driverId, { ...record });
    }
    return Promise.resolve(found);
  }
}
