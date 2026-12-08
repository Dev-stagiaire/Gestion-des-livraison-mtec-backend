import { Transform, Type } from "class-transformer";
import { IsBoolean, IsInt, IsOptional, IsString, Max, Min } from "class-validator";

export class FilterUserDto{


    @IsOptional()
    @Type(() => String)
    @IsString()
    searchTerm?: string;


    @IsOptional()
    @Type(() => Number)
    @IsInt()
    roleId?: number;

    // Query string "true" / "false" (@Type(() => Boolean) transformait "false" en true)
    @IsOptional()
    @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
    @IsBoolean()
    isActive?: boolean;

    // true : compte rattaché à une fiche chauffeur ou client ; false : ni l'une ni l'autre (compte à rattacher)
    @IsOptional()
    @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
    @IsBoolean()
    hasProfile?: boolean;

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
