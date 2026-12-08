import { Type } from "class-transformer";
import { IsDateString, IsInt, IsISO8601, IsLatitude, IsLongitude, IsNotEmpty, IsOptional, IsString, Min } from "class-validator";

// Livraison saisie à la main (sans bon de livraison EBP). Les livraisons issues de bons passent par
// POST /mission/:id/delivery-notes. reference, rank et status sont fixés par le serveur.
export class CreateDeliveryDto {

    @Type(() => Number)
    @IsInt()
    @Min(1)
    customerId: number

    @Type(() => Number)
    @IsInt()
    @Min(1)
    missionId: number;

    // Jour de livraison (AAAA-MM-JJ) ; celui de la mission si absent
    @IsOptional()
    @IsDateString()
    date?: string;

    @IsOptional()
    @IsISO8601({ strict: true })
    expectedArrivalTime?: string

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    priority?: number;

    @IsString()
    @IsNotEmpty()
    recipientName: string;

    @IsString()
    @IsNotEmpty()
    recipientPhone: string;

    // Les décorateurs étaient inversés (IsLatitude sur la longitude)
    @Type(() => Number)
    @IsLongitude()
    recipientAddressLongitude: number;

    @Type(() => Number)
    @IsLatitude()
    recipientAddressLatitude: number;

    @IsString()
    @IsNotEmpty()
    Delivery_address: string;

    // Bon de livraison d'origine (création de mission) ; absent pour une livraison saisie à la main
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    deliveryNoteId?: number;
}
