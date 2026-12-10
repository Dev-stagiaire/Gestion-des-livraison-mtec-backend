import { Type } from "class-transformer";
import { IsInt, IsOptional, Min } from "class-validator";
import { CreateEstablishmentDto } from "./create-establishment.dto";

/**
 * Colonnes obligatoires du fichier de POST /establishment/import/csv (fichier lu par importCsv, common/utils/import-csv.ts).
 * Chaque ligne est ensuite validée une par une par le service : une ligne invalide est signalée sans bloquer le fichier.
 */
export const ESTABLISHMENT_CSV_REQUIRED_COLUMNS = ["name", "address", "latitude", "longitude"];

/** Une ligne du CSV : les champs de création, plus l'id de l'établissement à mettre à jour s'il est présent. */
export class ImportEstablishmentRowDto extends CreateEstablishmentDto {

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    id?: number;
}
