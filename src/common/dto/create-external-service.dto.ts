import { IsNotEmpty, IsString } from "class-validator";

export class CreateExternalServiceDto {

    @IsString()
    @IsNotEmpty()
    name: string;
}
