import { Transform, Type } from "class-transformer";
import { IsBoolean, IsInt, IsOptional, IsString, Max, Min } from "class-validator";

export class FilterCustomerDto{

    @IsOptional()
    @IsString()
    searchTerm: string;

    @IsOptional()
    @IsString()
    city: string;

    @IsOptional()
    @IsString()
    postCode: string;

    // true : clients ayant un compte utilisateur, false : clients sans compte (query string "true" / "false")
    @IsOptional()
    @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
    @IsBoolean()
    hasUser?: boolean;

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