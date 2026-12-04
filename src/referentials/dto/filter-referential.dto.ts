import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from "class-validator";
import { REFERENTIAL_KINDS, type ReferentialKind } from "../entities/referential.entity";

// Recherche sur le nom et le code ; sert aussi aux valeurs d'un référentiel (kind ignoré)
export class FilterReferentialDto{

    @IsOptional()
    @IsIn(REFERENTIAL_KINDS)
    kind?: ReferentialKind;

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
