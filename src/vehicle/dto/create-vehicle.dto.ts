import { Type } from "class-transformer";
import { IsBoolean, IsDateString, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from "class-validator";

// Colonnes de l'entité Vehicle modifiables par l'API (le DTO était vide : avec whitelist, tout était ignoré)
export class CreateVehicleDto {

    @IsString()
    @IsNotEmpty()
    name: string;

    @IsOptional() @IsString()
    immatriculation?: string;

    // Plaque : unique
    @IsOptional() @IsString() @IsNotEmpty()
    plate_number?: string;

    @IsOptional() @IsString()
    marque?: string;

    @IsOptional() @IsString()
    model?: string;

    @IsOptional() @Type(() => Number) @IsInt()
    typeId?: number;

    // Capacité : kg et m³ (contrôle de place des missions)
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
    payload_capacity?: number;

    @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
    cargo_volume?: number;

    @IsOptional() @IsString()
    charge_supportee?: string;

    @IsOptional() @IsString()
    consommation?: string;

    @IsOptional() @Type(() => Number) @IsInt() @Min(1)
    statusId?: number;

    @IsOptional() @Type(() => Number) @IsInt() @Min(0)
    odo?: number;

    @IsOptional() @IsString() imei?: string;
    @IsOptional() @IsString() port?: string;
    @IsOptional() @IsString() ip?: string;
    @IsOptional() @IsBoolean() active?: boolean;
    @IsOptional() @IsBoolean() expire?: boolean;
    @IsOptional() @IsDateString() expire_dt?: string;
    @IsOptional() @IsString() device?: string;
    @IsOptional() @IsString() sim_number?: string;
    @IsOptional() @IsString() vin?: string;
}
