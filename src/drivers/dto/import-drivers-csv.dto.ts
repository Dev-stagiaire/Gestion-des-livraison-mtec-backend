import { Type } from "class-transformer";
import { IsDateString, IsEmail, IsInt, IsNotEmpty, IsOptional, IsString, Min } from "class-validator";

/**
 * Colonnes obligatoires du fichier de POST /drivers/import/csv (fichier lu par importCsv, common/utils/import-csv.ts).
 * Chaque ligne est ensuite validée une par une par le service : une ligne invalide est signalée sans bloquer le fichier.
 */
export const DRIVER_CSV_REQUIRED_COLUMNS = ["email", "name", "phone", "matricule", "licenseNumber", "licenseValidated", "statusId"];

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
