import { Type } from "class-transformer";
import { IsLatitude, IsLongitude, IsNotEmpty, IsString } from "class-validator";

export class CreateHeadOfficeDto {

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
