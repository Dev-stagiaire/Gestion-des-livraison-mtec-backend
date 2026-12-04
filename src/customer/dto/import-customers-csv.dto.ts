import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsInt, IsObject, IsOptional, Min } from "class-validator";
import { CreateCustomerDto } from "./create-customer.dto";

export const CSV_IMPORT_MAX_ROWS = 1000;

/**
 * Body of POST /customer/import/csv: the rows of the CSV file, already parsed by the frontend
 * (header line = keys). Each row is validated one by one by the service so that a bad line
 * is reported without rejecting the whole file.
 */
export class ImportCustomersCsvDto {

    @IsArray()
    @ArrayNotEmpty()
    @ArrayMaxSize(CSV_IMPORT_MAX_ROWS)
    @IsObject({ each: true })
    rows: Record<string, unknown>[];
}

/** One CSV row: the creation fields, plus the id of the customer to update when present. */
export class ImportCustomerRowDto extends CreateCustomerDto {

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    id?: number;
}
