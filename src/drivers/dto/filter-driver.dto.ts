import { Type } from "class-transformer";
import { IsInt, IsOptional, IsString, Max, Min } from "class-validator";

export class FilterDriverDto{

    // Nom, matricule ou téléphone (insensible à la casse)
    @IsOptional()
    @IsString()
    searchTerm?: string;

    // Statut (Driver.statusId) : facultatif, tous les statuts si absent
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    status?: number;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limit: number;

    @Type(() => Number)
    @IsInt()
    @Min(0)
    offset: number;
}
