import { Type } from "class-transformer";
import { IsInt, IsISO8601, IsOptional, Min } from "class-validator";

// Filtres communs aux trois ensembles (KPIs, résultats, ponctualité) ; tous facultatifs
export class FilterDashboardDto{

    @IsOptional()
    @IsISO8601({ strict: true })
    startDate?: string;   // "2026-11-27" : jour inclus, fuseau de l'application

    @IsOptional()
    @IsISO8601({ strict: true })
    endDate?: string;     // jour inclus

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    customerId?: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    driverId?: number;
}
