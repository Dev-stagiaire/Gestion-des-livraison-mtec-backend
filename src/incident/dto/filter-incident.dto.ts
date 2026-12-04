import { Type } from "class-transformer";
import { IsDateString, IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";

export class FilterIncidentDto{

    // Cause, description, destinataire ou numéro de bon (insensible à la casse)
    @IsOptional()
    @IsString()
    @MaxLength(100)
    searchTerm?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    type?:number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    deliveryId?: number;

    // Jours inclus (AAAA-MM-JJ) du fuseau de l'application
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
