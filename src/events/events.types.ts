// Événements temps réel d'une mission (flux SSE GET /events) : seulement « quoi a changé » (type + identifiants).
// Le client recharge ensuite la donnée par l'API REST, qui applique déjà les permissions et le scope.
export type MissionEventType =
  | 'delivery.arrived'
  | 'delivery.closed'
  | 'incident.created'
  | 'incident.attachment_added'
  | 'mission.validated'
  | 'mission.updated'
  | 'delivery.signed';

export interface MissionEvent {
  type: MissionEventType;
  missionId: number;
  deliveryId?: number;
  incidentId?: number;
  occurredAt: string; // ISO
}

// Interne : sert uniquement au filtrage par scope, n'est JAMAIS envoyé au client
export interface InternalEvent extends MissionEvent {
  driverId: number;
  // Clients des livraisons concernées : une seule pour une livraison ou un incident, toutes celles de la mission sinon
  customerIds: number[];
}
