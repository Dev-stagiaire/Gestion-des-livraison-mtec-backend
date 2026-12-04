import { Type } from "class-transformer";
import { IsDate, IsInt, IsISO8601, IsOptional, IsString, Max, Min } from "class-validator";

export class FilterDeliveryDto{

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

    @IsOptional()
    @IsISO8601({ strict: true })
    startDate?: string;   // "2026-11-27"

    @IsOptional()
    @IsISO8601({ strict: true })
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