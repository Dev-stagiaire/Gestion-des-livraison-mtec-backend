import { IsDateString, IsInt, IsOptional, IsString, Max, Min } from "class-validator";
import { Type } from "class-transformer";

// Filtres en query string. Les dates sont des jours AAAA-MM-JJ du fuseau de l'application (bornes incluses).
export class NotesFilterDto{

    @IsOptional()
    @IsString()
    search_term?: string;

    // Jour unique (GET /delivery-note/by/date)
    @IsOptional()
    @IsDateString()
    byDate?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    priority?: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    status?: number;

    @IsOptional()
    @IsDateString()
    startDate?: string;

    @IsOptional()
    @IsDateString()
    endDate?: string;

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
