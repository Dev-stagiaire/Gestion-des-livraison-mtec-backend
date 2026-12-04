import { IsInt, IsNotEmpty, IsOptional, IsString } from "class-validator";

export class CreateReferentialValueDto {

    @IsInt()
    referentialId: number;

    // Facultatif : déduit du nom si absent (« En attente » → EN_ATTENTE)
    @IsOptional()
    @IsString()
    @IsNotEmpty()
    code?: string;

    @IsString()
    @IsNotEmpty()
    name: string;
}
