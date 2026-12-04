import { Transform, Type } from "class-transformer";
import { IsBoolean, IsDateString, IsInt, IsOptional, IsString, Max, Min } from "class-validator";

export class FilterMissionDto{

    // Référence, chauffeur (nom, matricule, téléphone) ou véhicule (nom, immatriculation, marque, plaque)
    @IsOptional()
    @IsString()
    searchTerm?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    statusId?: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    driverId?: number;

    // Jours inclus (AAAA-MM-JJ)
    @IsOptional()
    @IsDateString()
    startDate?: string;

    @IsOptional()
    @IsDateString()
    endDate?: string;

    // false : missions encore ouvertes (ajout de livraisons possible)
    @IsOptional()
    @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
    @IsBoolean()
    isClosed?: boolean;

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
