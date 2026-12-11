import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export class FilterNotificationDto {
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
