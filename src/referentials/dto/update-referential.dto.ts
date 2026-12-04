import { PartialType } from '@nestjs/mapped-types';
import { CreateReferentialDto } from './create-referential.dto';

export class UpdateReferentialDto extends PartialType(CreateReferentialDto) {}
