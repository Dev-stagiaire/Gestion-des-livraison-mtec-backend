import { Type } from "class-transformer";
import { IsInt, IsLatitude, IsLongitude, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, Min } from "class-validator";

export class CreateIncidentDto {

    // Identifiant généré hors ligne par l'application mobile : un même incident n'est enregistré qu'une fois
    @IsUUID()
    checkLocalId: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    type: number;

    @IsString()
    @IsNotEmpty()
    @MaxLength(255)
    cause: string;

    @IsString()
    @MaxLength(2000)
    description: string;

    @Type(() => Number)
    @IsLatitude()
    latitude: number;

    @Type(() => Number)
    @IsLongitude()
    longitude: number;

    // Signature tracée sur le mobile (SignaturePad) : SVG en data URL, sous la limite du corps JSON (2 Mo)
    @IsOptional()
    @IsString()
    @Matches(/^data:image\/svg\+xml/)
    @MaxLength(1000000)
    signature?: string;
}
