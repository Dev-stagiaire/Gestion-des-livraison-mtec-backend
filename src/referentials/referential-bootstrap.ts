import { Logger } from "@nestjs/common";
import { DataSource } from "typeorm";
import { Referential } from "./entities/referential.entity";
import { ReferentialValues } from "./entities/referential-values.entity";
import {
    DELIVERY_NOTE_STATUS_CODE, DELIVERY_STATUS_CODE, MISSION_STATUS_CODE, PRIORITY_CODE, REFERENTIAL,
    ReferentialCode, SYSTEM_REFERENTIALS,
} from "./referential-codes.const";

const logger = new Logger('Referentials');

/**
 * Crée les référentiels système et leurs valeurs s'ils manquent, restaure ceux qui ont été supprimés
 * et corrige leur catégorie. Ne modifie jamais un libellé (l'administrateur a pu le changer).
 */
export async function ensureSystemReferentials(dataSource: DataSource): Promise<void> {
    const referentialRepository = dataSource.getRepository(Referential);
    const valueRepository = dataSource.getRepository(ReferentialValues);

    for (const data of SYSTEM_REFERENTIALS) {
        let referential = await referentialRepository.findOne({ where: { code: data.code }, withDeleted: true });
        if (!referential) {
            const nameTaken = await referentialRepository.exists({ where: { name: data.name }, withDeleted: true });
            referential = await referentialRepository.save(referentialRepository.create({
                code: data.code, name: nameTaken ? `${data.name} (${data.code})` : data.name, kind: data.kind,
            }));
        } else if (referential.deleted_at || referential.is_deleted || referential.kind !== data.kind) {
            await referentialRepository.restore(referential.id);
            await referentialRepository.update(referential.id, { is_deleted: false, kind: data.kind });
        }

        for (const value of data.values) {
            const existing = await valueRepository.findOne({ where: { referentialId: referential.id, code: value.code }, withDeleted: true });
            if (!existing) {
                const nameTaken = await valueRepository.exists({ where: { referentialId: referential.id, name: value.name }, withDeleted: true });
                await valueRepository.save(valueRepository.create({
                    referentialId: referential.id, code: value.code, name: nameTaken ? `${value.name} (${value.code})` : value.name,
                }));
            } else if (existing.deleted_at || existing.is_deleted) {
                await valueRepository.restore(existing.id);
                await valueRepository.update(existing.id, { is_deleted: false });
            }
        }
    }
}

// Anciennes colonnes (ids fixes des constantes) → nouvelles colonnes (id de referential_values)
const LEGACY_COLUMNS: { table: string; legacy: string; column: string; referential: ReferentialCode }[] = [
    { table: 'delivery', legacy: 'status', column: 'status_id', referential: REFERENTIAL.DELIVERY_STATUS },
    { table: 'delivery', legacy: 'priority', column: 'priority_id', referential: REFERENTIAL.DELIVERY_PRIORITY },
    { table: 'delivery_note', legacy: 'status', column: 'status_id', referential: REFERENTIAL.DELIVERY_NOTE_STATUS },
    { table: 'delivery_note', legacy: 'priority', column: 'priority_id', referential: REFERENTIAL.DELIVERY_PRIORITY },
    { table: 'drivers', legacy: 'statusId', column: 'status_id', referential: REFERENTIAL.DRIVER_STATUS },
    { table: 'vehicle', legacy: 'statusId', column: 'status_id', referential: REFERENTIAL.VEHICLE_STATUS },
    { table: 'incident', legacy: 'type', column: 'type_id', referential: REFERENTIAL.INCIDENT_TYPE },
];

// Valeur donnée aux lignes restées vides (colonnes obligatoires pour l'application)
const DEFAULTS: { table: string; column: string; referential: ReferentialCode; code: string }[] = [
    { table: 'delivery', column: 'status_id', referential: REFERENTIAL.DELIVERY_STATUS, code: DELIVERY_STATUS_CODE.PLANNED },
    { table: 'delivery', column: 'priority_id', referential: REFERENTIAL.DELIVERY_PRIORITY, code: PRIORITY_CODE.NORMAL },
    { table: 'delivery_note', column: 'status_id', referential: REFERENTIAL.DELIVERY_NOTE_STATUS, code: DELIVERY_NOTE_STATUS_CODE.PENDING },
    { table: 'delivery_note', column: 'priority_id', referential: REFERENTIAL.DELIVERY_PRIORITY, code: PRIORITY_CODE.NORMAL },
    { table: 'drivers', column: 'status_id', referential: REFERENTIAL.DRIVER_STATUS, code: 'AVAILABLE' },
];

const VALUE_ID_SQL = `SELECT rv.id FROM "referential_values" rv JOIN "referentials" r ON r.id = rv.referential_id
                      WHERE r.code = $1 AND rv.code = $2 AND rv.deleted_at IS NULL`;

async function columnsOf(dataSource: DataSource, table: string): Promise<Set<string>> {
    const rows: { column_name: string }[] = await dataSource.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`, [table],
    );
    return new Set(rows.map((row) => row.column_name));
}

/**
 * Recopie les anciennes colonnes dans les nouvelles, seulement là où la nouvelle est vide : sans effet
 * une fois faite, et sans effet quand une ancienne colonne a été supprimée. Les anciennes colonnes
 * ne sont pas modifiées (retour arrière possible) ; elles pourront être supprimées plus tard.
 */
export async function migrateLegacyReferentialColumns(dataSource: DataSource): Promise<void> {
    const columnsCache = new Map<string, Set<string>>();
    const columns = async (table: string) => {
        if (!columnsCache.has(table)) columnsCache.set(table, await columnsOf(dataSource, table));
        return columnsCache.get(table)!;
    };

    for (const { table, legacy, column, referential } of LEGACY_COLUMNS) {
        const existing = await columns(table);
        if (!existing.has(legacy) || !existing.has(column)) continue;

        const mapping = SYSTEM_REFERENTIALS.find((r) => r.code === referential)!.values.filter((v) => v.legacyId !== undefined);
        const params: unknown[] = [referential];
        const pairs = mapping.map((value) => {
            params.push(value.legacyId, value.code);
            return `($${params.length - 1}::int, $${params.length}::varchar)`;
        });
        const result = await dataSource.query(
            `UPDATE "${table}" t SET "${column}" = rv.id
             FROM "referential_values" rv
             JOIN "referentials" r ON r.id = rv.referential_id
             JOIN (VALUES ${pairs.join(', ')}) AS m(legacy_id, code) ON m.code = rv.code
             WHERE r.code = $1 AND rv.deleted_at IS NULL AND t."${legacy}" = m.legacy_id AND t."${column}" IS NULL`,
            params,
        );
        const updated = Array.isArray(result) ? result[1] : 0;
        if (updated) logger.log(`${table}.${legacy} → ${column} : ${updated} ligne(s) recopiée(s)`);
    }

    // Missions : ancienne table mission_status, recopiée par nom (planned → PLANNED)
    const missionColumns = await columns('mission');
    if (missionColumns.has('status_id') && missionColumns.has('mission_status_id') && (await columns('mission_status')).has('name')) {
        const result = await dataSource.query(
            `UPDATE "mission" m SET "mission_status_id" = rv.id
             FROM "mission_status" ms, "referential_values" rv, "referentials" r
             WHERE r.id = rv.referential_id AND r.code = $1 AND rv.deleted_at IS NULL
               AND rv.code = UPPER(ms.name) AND m."status_id" = ms.id AND m."mission_status_id" IS NULL`,
            [REFERENTIAL.MISSION_STATUS],
        );
        const updated = Array.isArray(result) ? result[1] : 0;
        if (updated) logger.log(`mission.status_id → mission_status_id : ${updated} ligne(s) recopiée(s)`);
    }
    if (missionColumns.has('mission_status_id')) {
        const [planned] = await dataSource.query(VALUE_ID_SQL, [REFERENTIAL.MISSION_STATUS, MISSION_STATUS_CODE.PLANNED]);
        const [closed] = await dataSource.query(VALUE_ID_SQL, [REFERENTIAL.MISSION_STATUS, MISSION_STATUS_CODE.CLOSED]);
        if (planned && closed) {
            await dataSource.query(
                `UPDATE "mission" SET "mission_status_id" = CASE WHEN "is_closed" THEN $2::int ELSE $1::int END WHERE "mission_status_id" IS NULL`,
                [planned.id, closed.id],
            );
        }
    }

    for (const { table, column, referential, code } of DEFAULTS) {
        if (!(await columns(table)).has(column)) continue;
        const [value] = await dataSource.query(VALUE_ID_SQL, [referential, code]);
        if (value) await dataSource.query(`UPDATE "${table}" SET "${column}" = $1 WHERE "${column}" IS NULL`, [value.id]);
    }
}
