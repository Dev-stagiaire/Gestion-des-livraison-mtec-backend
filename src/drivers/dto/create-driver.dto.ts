import { Type } from "class-transformer";
import { IsDateString, IsInt, IsNotEmpty, IsString, Min } from "class-validator";

export class CreateDriverDto {

    // Compte utilisateur du chauffeur (obligatoire : Driver.userId n'est pas nullable)
    @Type(() => Number)
    @IsInt()
    @Min(1)
    userId: number

    @IsString()
    @IsNotEmpty()
    name: string;

    @IsString()
    @IsNotEmpty()
    matricule: string;

    @IsString()
    @IsNotEmpty()
    phone: string;

    @IsString()
    @IsNotEmpty()
    licenseNumber: string;

    // Date de fin de validité du permis (AAAA-MM-JJ)
    @IsDateString()
    licenseValidated: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    statusId: number
}
