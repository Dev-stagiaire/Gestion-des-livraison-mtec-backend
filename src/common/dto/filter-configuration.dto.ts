import { Type } from "class-transformer";
import { IsInt, IsOptional, IsString, Max, Min } from "class-validator";

// Recherche sur le nom ; sert aux services externes et à leurs paramètres
export class FilterConfigurationDto{

    @IsOptional()
    @Type(() => String)
    @IsString()
    search_term?: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limit: number;

    @Type(() => Number)
    @IsInt()
    @Min(0)
    offset: number
}
