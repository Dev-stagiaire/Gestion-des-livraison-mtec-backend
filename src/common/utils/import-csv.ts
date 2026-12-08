import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

/** Résultat d'un import : lignes ajoutées, mises à jour, et erreurs par ligne (line = numéro dans le fichier). */
export interface CsvImportResult {
    added: number;
    updated: number;
    errors: { line: number; messages: string[] }[];
}

/** Nombre maximal de lignes d'un fichier importé (en-tête non compris). */
export const CSV_IMPORT_MAX_ROWS = 1000;

/**
 * Lit un fichier CSV envoyé (multer, en mémoire) et renvoie une instance de l'entité par ligne : clés = en-tête.
 * - séparateur « , » ou « ; » détecté sur l'en-tête, champs entre guillemets gérés ("" = guillemet), BOM ignoré ;
 * - headers : colonnes obligatoires (casse ignorée).
 * 400 si le fichier est absent, n'est pas un .csv, est vide, dépasse maxRows lignes ou s'il manque une colonne.
 * Cellules vides ignorées (champ « non fourni ») ; les valeurs restent du texte : chaque service valide
 * et enregistre les lignes (create / update).
 */
export function importCsv<T extends object>(
    file: Express.Multer.File | undefined,
    headers: string[],
    entity: new () => T,
    maxRows = CSV_IMPORT_MAX_ROWS,
): T[] {

    if (!file) throw new BadRequestException('file is required');
    if (!file.originalname.toLowerCase().endsWith('.csv')) throw new BadRequestException('The file must be a .csv file');

    const { headers: fileHeaders, rows } = parseCsv(file.buffer.toString('utf8'));

    if (rows.length === 0) throw new BadRequestException('The CSV file is empty');
    if (rows.length > maxRows) throw new BadRequestException(`The CSV file has more than ${maxRows} rows`);

    const normalize = (value: string) => value.trim().toLowerCase();
    const missing = headers.filter((header) => !fileHeaders.some((fileHeader) => normalize(fileHeader) === normalize(header)));
    if (missing.length) throw new BadRequestException(`Missing columns: ${missing.join(', ')}`);

    return rows.map((row) => Object.assign(new entity(), Object.fromEntries(Object.entries(row).filter(([, value]) => value !== ''))));
}

/**
 * Enregistrement des lignes lues par importCsv, une par une :
 * - chaque ligne est validée par rowDto (types convertis, colonnes inconnues retirées) ;
 * - save enregistre la ligne (create ou update du service) et indique ce qui a été fait ;
 * - une ligne invalide, un id inconnu (404), un doublon (409) ou une valeur refusée (400) est signalé
 *   avec son numéro de ligne (en-tête = ligne 1) sans bloquer les autres lignes.
 * Les champs absents de la ligne ne sont pas transmis : une mise à jour n'efface rien.
 */
export async function saveCsvRows<R extends object>(
    rows: object[],
    rowDto: new () => R,
    save: (row: R) => Promise<'added' | 'updated'>,
): Promise<CsvImportResult> {

    const result: CsvImportResult = { added: 0, updated: 0, errors: [] };

    for (const [index, raw] of rows.entries()) {
        const line = index + 2;
        const row = plainToInstance(rowDto, raw);
        const validationErrors = await validate(row, { whitelist: true });
        if (validationErrors.length) {
            result.errors.push({ line, messages: validationErrors.flatMap((error) => Object.values(error.constraints ?? {})) });
            continue;
        }

        // Champs de la classe absents de la ligne : undefined sur l'instance, retirés
        const fields = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as R;
        try {
            result[await save(fields)]++;
        } catch (error) {
            if (error instanceof NotFoundException || error instanceof ConflictException || error instanceof BadRequestException) {
                result.errors.push({ line, messages: [error.message] });
                continue;
            }
            throw error;
        }
    }

    return result;
}

// Même lecture que parseCsv du frontend (genericFunction.ts)
function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
    // BOM UTF-8 (fichiers enregistrés par Excel) ignoré
    const content = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const firstLine = content.split(/\r?\n/, 1)[0] ?? '';
    const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';

    const lines: string[][] = [];
    let field = '';
    let line: string[] = [];
    let inQuotes = false;

    for (let i = 0; i < content.length; i++) {
        const char = content[i];

        if (inQuotes) {
            if (char === '"' && content[i + 1] === '"') { field += '"'; i++; }
            else if (char === '"') inQuotes = false;
            else field += char;
        }
        else if (char === '"') inQuotes = true;
        else if (char === delimiter) { line.push(field); field = ''; }
        else if (char === '\n' || char === '\r') {
            if (char === '\r' && content[i + 1] === '\n') i++;
            line.push(field); field = '';
            lines.push(line); line = [];
        }
        else field += char;
    }
    if (field !== '' || line.length > 0) { line.push(field); lines.push(line); }

    const nonEmpty = lines.filter((cells) => cells.some((cell) => cell.trim() !== ''));
    const headers = (nonEmpty[0] ?? []).map((header) => header.trim());

    const rows = nonEmpty.slice(1).map((cells) =>
        Object.fromEntries(headers.map((header, index) => [header, (cells[index] ?? '').trim()]))
    );

    return { headers, rows };
}
