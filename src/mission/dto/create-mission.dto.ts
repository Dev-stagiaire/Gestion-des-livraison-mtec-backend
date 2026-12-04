import { Type } from "class-transformer";
import { IsDateString, IsInt, IsMilitaryTime, IsOptional, IsString, Min } from "class-validator";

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
}
