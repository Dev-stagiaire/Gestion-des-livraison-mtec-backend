import { Type } from "class-transformer";
import { IsInt, IsOptional, IsString, Max, Min } from "class-validator";

export class FilterVehicleDto{

    // Nom, immatriculation, marque ou plaque (insensible à la casse)
    @IsOptional()
    @IsString()
    searchTerm?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    statusId?: number;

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
