import { IsInt, IsNotEmpty, IsString } from "class-validator";

export class CreateConfigurationDto {

    @IsInt()
    externalServiceId: number;

    @IsString()
    @IsNotEmpty()
    name: string;

    // Peut être vide (ex. mot de passe non défini)
    @IsString()
    value: string;
}
