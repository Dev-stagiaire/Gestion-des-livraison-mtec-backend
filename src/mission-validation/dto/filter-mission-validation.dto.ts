import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

export class FilterMissionValidationDto {
  // pending : validations attendues (sans valideur ni date) ; all : attendues puis déjà faites
  @IsOptional()
  @IsIn(['pending', 'all'])
  status?: 'pending' | 'all';

  @IsOptional()
  @IsIn(['delivery_plan', 'closure'])
  type?: 'delivery_plan' | 'closure';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  driverId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  vehicleId?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset: number;
}
