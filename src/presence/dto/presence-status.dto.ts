/** Statut de présence d'un chauffeur (événement presence:update et GET /presence/drivers/:driverId). */
export class PresenceStatusDto {
  driverId: string;
  online: boolean;
  /** ISO 8601 ; null : chauffeur jamais vu depuis le démarrage du serveur. */
  lastSeenAt: string | null;
}
