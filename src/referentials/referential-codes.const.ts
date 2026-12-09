import type { ReferentialKind } from "./entities/referential.entity";

// Référentiels système : source unique des statuts, priorités et types de l'application.
// - Créés au démarrage s'ils manquent (ReferentialBootstrapService) et par npm run seed.
// - Le code s'y réfère par leur code (REFERENTIAL.* / *_CODE.*), jamais par leur id (attribué par la base).
// - Leur code et leurs valeurs système ne peuvent être ni modifiés ni supprimés ; leurs libellés, si.
// - legacyId : ancien id fixe (constantes d'avant les référentiels), sert à recopier les anciennes colonnes.

export const REFERENTIAL = {
    DELIVERY_STATUS: 'DELIVERY_STATUS',
    DELIVERY_NOTE_STATUS: 'DELIVERY_NOTE_STATUS',
    MISSION_STATUS: 'MISSION_STATUS',
    DRIVER_STATUS: 'DRIVER_STATUS',
    VEHICLE_STATUS: 'VEHICLE_STATUS',
    VEHICLE_TYPE: 'VEHICLE_TYPE',
    INCIDENT_TYPE: 'INCIDENT_TYPE',
    DOCUMENT_TYPE: 'DOCUMENT_TYPE',
    DELIVERY_PRIORITY: 'DELIVERY_PRIORITY',
} as const;

export type ReferentialCode = typeof REFERENTIAL[keyof typeof REFERENTIAL];

export const DELIVERY_STATUS_CODE = {
    SUCCEEDED: 'SUCCEEDED', IN_PROGRESS: 'IN_PROGRESS', PENDING: 'PENDING', PLANNED: 'PLANNED', CONFIRMED: 'CONFIRMED',
    CANCELLED: 'ANNULEE',   // code de la valeur déjà créée dans referential_values (écran des référentiels)
} as const;

export const DELIVERY_NOTE_STATUS_CODE = {
    RECEIVED: 'RECEIVED', PLANNED: 'PLANNED', PENDING: 'PENDING', IN_DELIVERY: 'IN_DELIVERY', DELIVERED: 'DELIVERED',
} as const;

export const MISSION_STATUS_CODE = {
    PLANNED: 'PLANNED', ASSIGNED: 'ASSIGNED', ON_ROUTE: 'ON_ROUTE', ARRIVED: 'ARRIVED', DELIVERED: 'DELIVERED', CLOSED: 'CLOSED',
} as const;

export const VEHICLE_STATUS_CODE = {
    AVAILABLE: 'AVAILABLE', ON_MISSION: 'ON_MISSION', MAINTENANCE: 'MAINTENANCE', IMMOBILIZED: 'IMMOBILIZED',
} as const;

export const PRIORITY_CODE = { LOW: 'LOW', NORMAL: 'NORMAL', HIGH: 'HIGH', URGENT: 'URGENT' } as const;

/** Bons « prioritaires » comptés par le regroupement par date. */
export const HIGH_PRIORITY_CODES = [PRIORITY_CODE.HIGH, PRIORITY_CODE.URGENT];

export interface ReferentialValueData { code: string; name: string; legacyId?: number }
export interface ReferentialData { code: ReferentialCode; name: string; kind: ReferentialKind; values: ReferentialValueData[] }

export const SYSTEM_REFERENTIALS: ReferentialData[] = [
    // Statuts
    { code: REFERENTIAL.DELIVERY_STATUS, name: "Statuts de livraison", kind: 'status', values: [
        { code: DELIVERY_STATUS_CODE.SUCCEEDED, name: "Réussie", legacyId: 1 },
        { code: DELIVERY_STATUS_CODE.IN_PROGRESS, name: "En cours", legacyId: 2 },
        { code: DELIVERY_STATUS_CODE.PENDING, name: "En attente", legacyId: 3 },
        { code: DELIVERY_STATUS_CODE.PLANNED, name: "Planifiée", legacyId: 4 },
        { code: DELIVERY_STATUS_CODE.CONFIRMED, name: "Confirmée", legacyId: 5 },
        { code: DELIVERY_STATUS_CODE.CANCELLED, name: "Annulée" },
    ]},
    { code: REFERENTIAL.DELIVERY_NOTE_STATUS, name: "Statuts de bon de livraison", kind: 'status', values: [
        { code: DELIVERY_NOTE_STATUS_CODE.RECEIVED, name: "Reçu", legacyId: 1 },
        { code: DELIVERY_NOTE_STATUS_CODE.PLANNED, name: "Planifié", legacyId: 2 },
        { code: DELIVERY_NOTE_STATUS_CODE.PENDING, name: "En attente", legacyId: 3 },
        { code: DELIVERY_NOTE_STATUS_CODE.IN_DELIVERY, name: "En livraison", legacyId: 4 },
        { code: DELIVERY_NOTE_STATUS_CODE.DELIVERED, name: "Livré", legacyId: 5 },
    ]},
    // Ancienne table mission_status : recopiée par nom (planned → PLANNED), pas par id
    { code: REFERENTIAL.MISSION_STATUS, name: "Statuts de mission", kind: 'status', values: [
        { code: MISSION_STATUS_CODE.PLANNED, name: "Planifiée" },
        { code: MISSION_STATUS_CODE.ASSIGNED, name: "Assignée" },
        { code: MISSION_STATUS_CODE.ON_ROUTE, name: "En route" },
        { code: MISSION_STATUS_CODE.ARRIVED, name: "Arrivée" },
        { code: MISSION_STATUS_CODE.DELIVERED, name: "Livrée" },
        { code: MISSION_STATUS_CODE.CLOSED, name: "Clôturée" },
    ]},
    { code: REFERENTIAL.DRIVER_STATUS, name: "Statuts de chauffeur", kind: 'status', values: [
        { code: "AVAILABLE", name: "Disponible", legacyId: 1 },
        { code: "ON_MISSION", name: "En mission", legacyId: 2 },
        { code: "ON_LEAVE", name: "En congé", legacyId: 3 },
        { code: "UNAVAILABLE", name: "Indisponible", legacyId: 4 },
    ]},
    { code: REFERENTIAL.VEHICLE_STATUS, name: "Statuts de véhicule", kind: 'status', values: [
        { code: VEHICLE_STATUS_CODE.AVAILABLE, name: "Disponible", legacyId: 1 },
        { code: VEHICLE_STATUS_CODE.ON_MISSION, name: "En mission", legacyId: 2 },
        { code: VEHICLE_STATUS_CODE.MAINTENANCE, name: "En maintenance", legacyId: 3 },
        { code: VEHICLE_STATUS_CODE.IMMOBILIZED, name: "Immobilisé", legacyId: 4 },
    ]},
    // Types
    { code: REFERENTIAL.VEHICLE_TYPE, name: "Types de véhicule", kind: 'type', values: [
        { code: "VAN", name: "Fourgonnette" },
        { code: "TRUCK", name: "Camion" },
        { code: "MOTORBIKE", name: "Moto" },
    ]},
    { code: REFERENTIAL.INCIDENT_TYPE, name: "Types d'incident", kind: 'type', values: [
        { code: "DAMAGED_PACKAGE", name: "Colis endommagé", legacyId: 1 },
        { code: "CUSTOMER_ABSENT", name: "Client absent", legacyId: 2 },
        { code: "WRONG_ADDRESS", name: "Adresse erronée", legacyId: 3 },
        { code: "DELIVERY_REFUSED", name: "Livraison refusée", legacyId: 4 },
        { code: "VEHICLE_BREAKDOWN", name: "Panne du véhicule", legacyId: 5 },
    ]},
    { code: REFERENTIAL.DOCUMENT_TYPE, name: "Types de document", kind: 'type', values: [
        { code: "DELIVERY_NOTE", name: "Bon de livraison" },
        { code: "INVOICE", name: "Facture" },
    ]},
    { code: REFERENTIAL.DELIVERY_PRIORITY, name: "Priorités de livraison", kind: 'type', values: [
        { code: PRIORITY_CODE.LOW, name: "Basse", legacyId: 1 },
        { code: PRIORITY_CODE.NORMAL, name: "Normale", legacyId: 2 },
        { code: PRIORITY_CODE.HIGH, name: "Haute", legacyId: 3 },
        { code: PRIORITY_CODE.URGENT, name: "Urgente", legacyId: 4 },
    ]},
];

export const isSystemReferential = (code: string) => SYSTEM_REFERENTIALS.some((referential) => referential.code === code);

export const isSystemValue = (referentialCode: string, valueCode: string) =>
    SYSTEM_REFERENTIALS.some((referential) => referential.code === referentialCode
        && referential.values.some((value) => value.code === valueCode));
