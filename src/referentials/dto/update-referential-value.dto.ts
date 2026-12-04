import { OmitType, PartialType } from '@nestjs/mapped-types';
import { CreateReferentialValueDto } from './create-referential-value.dto';

// Une valeur ne change pas de référentiel
export class UpdateReferentialValueDto extends PartialType(OmitType(CreateReferentialValueDto, ['referentialId'] as const)) {}
