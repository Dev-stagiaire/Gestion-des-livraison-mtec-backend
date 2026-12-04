import { Transform, Type } from "class-transformer";
import { IsInt, IsOptional, IsString, Length, Matches, Max, Min } from "class-validator";

export class FilterCitiesDto {

    // Code ISO du pays (ex. "MG") : seulement les villes de ce pays
    @IsOptional()
    @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
    @IsString()
    @Length(2, 2)
    @Matches(/^[A-Z]{2}$/)
    country?: string;

    // Début ou partie du nom de la ville (insensible à la casse)
    @IsOptional()
    @IsString()
    searchTerm?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(200)
    limit: number = 50;
}
