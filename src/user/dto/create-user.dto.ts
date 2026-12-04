import { Type } from "class-transformer";
import { IsEmail, IsInt, IsNumber, IsOptional, isString, IsString, IsStrongPassword, Min, MinLength } from "class-validator";

export class CreateUserDto {

        @IsString()
        first_name: string;

        @IsString()
        @IsEmail()
        @MinLength(6)
        email: string;

        @IsString()
        phone: string;

        // Facultatif : le service n'affecte le rôle que s'il est fourni
        @IsOptional()
        @IsNumber()
        role_id?: number;

        // Client à rattacher au compte créé (facultatif, pas en même temps qu'un chauffeur)
        @IsOptional()
        @Type(() => Number)
        @IsInt()
        @Min(1)
        customerId?: number;

        // Chauffeur à rattacher au compte créé (facultatif, pas en même temps qu'un client)
        @IsOptional()
        @Type(() => Number)
        @IsInt()
        @Min(1)
        driverId?: number;
}
