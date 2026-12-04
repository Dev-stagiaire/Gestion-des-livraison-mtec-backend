/** Poids et volume d'un bon de livraison (totalWeight / totalVolume de l'entité ; null compte pour 0). */
export interface DeliveryNoteLoad {
    id: number;
    weight: number | null;   // kg
    volume: number | null;   // m³
}

/** Capacité du véhicule (payload_capacity / cargo_volume) ; null = capacité non renseignée, sans limite. */
export interface VehicleCapacity {
    weight: number | null;
    volume: number | null;
}

export interface MissionLoad {
    weight: number;
    volume: number;
}

export interface CapacityPlan {
    /** Bons qui tiennent, dans l'ordre de sélection, en remplissant la place restante. */
    fittingIds: number[];
    /** Bons qui ne tiennent plus une fois les précédents placés. */
    rejectedIds: number[];
    /** Place restante avant l'ajout (null = sans limite). */
    remaining: { weight: number | null; volume: number | null };
    /** Poids et volume de l'ensemble des bons demandés. */
    requested: MissionLoad;
}

const round = (value: number, decimals = 3) => Math.round(value * 10 ** decimals) / 10 ** decimals;
const amount = (value: number | null | undefined) => (value && value > 0 ? value : 0);

/** Poids et volume cumulés de bons de livraison. */
export function sumLoad(notes: { weight: number | null; volume: number | null }[]): MissionLoad {
    return {
        weight: round(notes.reduce((total, note) => total + amount(note.weight), 0)),
        volume: round(notes.reduce((total, note) => total + amount(note.volume), 0)),
    };
}

/**
 * Répartit les bons sélectionnés selon la place restante du véhicule : chaque bon, dans l'ordre de
 * sélection, est pris s'il tient (en poids ET en volume) avec ceux déjà pris ; sinon il est refusé.
 */
export function planDeliveryNotes(notes: DeliveryNoteLoad[], capacity: VehicleCapacity, current: MissionLoad): CapacityPlan {
    const remaining = {
        weight: capacity.weight === null ? null : round(capacity.weight - current.weight),
        volume: capacity.volume === null ? null : round(capacity.volume - current.volume),
    };

    const fittingIds: number[] = [];
    const rejectedIds: number[] = [];
    let weight = 0;
    let volume = 0;

    for (const note of notes) {
        const nextWeight = round(weight + amount(note.weight));
        const nextVolume = round(volume + amount(note.volume));
        const fitsWeight = remaining.weight === null || nextWeight <= remaining.weight;
        const fitsVolume = remaining.volume === null || nextVolume <= remaining.volume;

        if (fitsWeight && fitsVolume) {
            fittingIds.push(note.id);
            weight = nextWeight;
            volume = nextVolume;
        } else {
            rejectedIds.push(note.id);
        }
    }

    return { fittingIds, rejectedIds, remaining, requested: sumLoad(notes) };
}

/** Taux de remplissage en % (0 à 100, 1 décimale) : la dimension la plus remplie ; 0 si aucune capacité connue. */
export function fillRate(load: MissionLoad, capacity: VehicleCapacity): number {
    const rates = [
        capacity.weight ? load.weight / capacity.weight : null,
        capacity.volume ? load.volume / capacity.volume : null,
    ].filter((rate): rate is number => rate !== null);
    if (!rates.length) return 0;
    return Math.min(100, round(Math.max(...rates) * 100, 1));
}
