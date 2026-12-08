import { PartialType } from '@nestjs/mapped-types';
import { CreateHeadOfficeDto } from './create-head-office.dto';

export class UpdateHeadOfficeDto extends PartialType(CreateHeadOfficeDto) {}
