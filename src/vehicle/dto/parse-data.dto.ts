import { IsEmail } from "class-validator";

export class ParseDataDto {

    @IsEmail()
    customerEmail: string;
}