import { IsLatitude, IsLongitude } from "class-validator";

export class CoordinatesDto{

    @IsLongitude()
    longitude: number;

    @IsLatitude()
    latitude: number;
}