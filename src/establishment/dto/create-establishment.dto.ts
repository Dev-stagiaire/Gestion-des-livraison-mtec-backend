import { Type } from "class-transformer";
import { IsLatitude, IsLongitude, IsNotEmpty, IsString } from "class-validator";

export class CreateEstablishmentDto {

    @IsString()
    @IsNotEmpty()
    name: string;

    @IsString()
    @IsNotEmpty()
    address: string;

    @Type(() => Number)
    @IsLatitude()
    latitude: number;

    @Type(() => Number)
    @IsLongitude()
    longitude: number;
}
