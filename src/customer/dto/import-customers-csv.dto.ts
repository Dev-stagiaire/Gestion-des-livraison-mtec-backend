import { Type } from "class-transformer";
import { IsInt, IsOptional, Min } from "class-validator";
import { CreateCustomerDto } from "./create-customer.dto";

/**
 * Colonnes obligatoires du fichier de POST /customer/import/csv (fichier lu par importCsv, common/utils/import-csv.ts).
 * Chaque ligne est ensuite validée une par une par le service : une ligne invalide est signalée sans bloquer le fichier.
 */
export const CUSTOMER_CSV_REQUIRED_COLUMNS = ["name", "phone", "email", "address", "postCode", "city", "country", "latitude", "longitude"];

/** One CSV row: the creation fields, plus the id of the customer to update when present. */
export class ImportCustomerRowDto extends CreateCustomerDto {

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    id?: number;
}

// Colonnes obligatoires dans l'en-tête, mais cellule vide acceptée (client sans GPS) ; une valeur présente
// reste contrôlée par @IsLatitude / @IsLongitude de CreateCustomerDto. Décorateur appliqué ici : TypeScript
// interdit de redéclarer une propriété héritée pour la décorer.
IsOptional()(ImportCustomerRowDto.prototype, 'latitude');
IsOptional()(ImportCustomerRowDto.prototype, 'longitude');
