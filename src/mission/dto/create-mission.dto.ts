import { Type } from "class-transformer";
import { ArrayUnique, IsArray, IsDateString, IsInt, IsLatitude, IsLongitude, IsMilitaryTime, IsOptional, IsString, Min } from "class-validator";

export class CreateMissionDto {

    @Type(() => Number)
    @IsInt()
    @Min(1)
    driverId: number;
    
    @Type(() => Number)
    @IsInt()
    @Min(1)
    vehicleId: number;
     
    // Jour de la mission (AAAA-MM-JJ)
    @IsDateString()
    date: string;
 
    // Heure de départ prévue (HH:MM, heure locale de l'application) ; enregistrée en date et heure complètes
    @IsOptional()
    @IsMilitaryTime()
    plannedDepartureTime?: string;
     
    @IsOptional()
    @IsString()
    observation?: string;

    // Points de départ et de retour de la mission (zone contrôlée au départ et au retour du chauffeur)
    @IsOptional()
    @Type(() => Number)
    @IsLatitude()
    departureLatitude?: number;

    @IsOptional()
    @Type(() => Number)
    @IsLongitude()
    departureLongitude?: number;

    @IsOptional()
    @Type(() => Number)
    @IsLatitude()
    returnLatitude?: number;

    @IsOptional()
    @Type(() => Number)
    @IsLongitude()
    returnLongitude?: number;

    // Bons de livraison sélectionnés : une livraison créée par bon au statut « Reçu » (les autres sont ignorés)
    @IsOptional()
    @IsArray()
    @ArrayUnique()
    @Type(() => Number)
    @IsInt({ each: true })
    @Min(1, { each: true })
    deliveryNoteIds?: number[];
}
