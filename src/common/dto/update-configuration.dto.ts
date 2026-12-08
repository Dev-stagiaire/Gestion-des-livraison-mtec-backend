import { OmitType, PartialType } from '@nestjs/mapped-types';
import { CreateConfigurationDto } from './create-configuration.dto';

// Un paramètre ne change pas de service
export class UpdateConfigurationDto extends PartialType(OmitType(CreateConfigurationDto, ['externalServiceId'] as const)) {}
