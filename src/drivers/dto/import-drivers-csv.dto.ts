import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsDateString, IsEmail, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Min } from "class-validator";

export const DRIVER_CSV_IMPORT_MAX_ROWS = 1000;

/**
 * Corps de POST /drivers/import/csv : lignes du fichier CSV lues par le frontend (en-tête = clés).
 * Chaque ligne est validée une par une par le service : une ligne invalide est signalée sans bloquer le fichier.
 */
export class ImportDriversCsvDto {

    @IsArray()
    @ArrayNotEmpty()
    @ArrayMaxSize(DRIVER_CSV_IMPORT_MAX_ROWS)
    @IsObject({ each: true })
    rows: Record<string, unknown>[];
}

/**
 * Une ligne du CSV. Le chauffeur est rattaché au compte utilisateur existant qui a cet e-mail
 * (aucun compte n'est créé par l'import). Avec un id, le chauffeur existant est mis à jour.
 */
export class ImportDriverRowDto {

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    id?: number;

    @IsEmail()
    email: string;

    @IsString()
    @IsNotEmpty()
    name: string;

    @IsString()
    @IsNotEmpty()
    matricule: string;

    @IsString()
    @IsNotEmpty()
    phone: string;

    @IsString()
    @IsNotEmpty()
    licenseNumber: string;

    @IsDateString()
    licenseValidated: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    statusId: number;
}
