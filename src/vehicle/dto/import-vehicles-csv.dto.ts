import { Type } from "class-transformer";
import { IsInt, IsOptional, Min } from "class-validator";
import { CreateVehicleDto } from "./create-vehicle.dto";

/**
 * Colonnes obligatoires du fichier de POST /vehicle/import/csv (fichier lu par importCsv, common/utils/import-csv.ts).
 * Chaque ligne est ensuite validée une par une par le service : une ligne invalide est signalée sans bloquer le fichier.
 */
export const VEHICLE_CSV_REQUIRED_COLUMNS = ["name"];

/** Une ligne du CSV : les champs de création, plus l'id du véhicule à mettre à jour s'il est présent. */
export class ImportVehicleRowDto extends CreateVehicleDto {

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    id?: number;
}
