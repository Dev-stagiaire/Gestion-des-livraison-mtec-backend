import { IsISO8601, IsLatitude, IsLongitude, IsNumber, IsOptional, Min } from "class-validator";

export class DeliveryEventDto {
  @IsISO8601({ strict: true })
  occurredAt: string;

  @IsLatitude()
  latitude: number;

  @IsLongitude()
  longitude: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  accuracy?: number;
}