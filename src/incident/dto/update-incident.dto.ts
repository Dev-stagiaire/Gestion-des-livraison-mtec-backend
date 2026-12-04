import { OmitType, PartialType } from '@nestjs/mapped-types';
import { CreateIncidentDto } from './create-incident.dto';

// checkLocalId identifie l'incident : il ne change pas
export class UpdateIncidentDto extends PartialType(OmitType(CreateIncidentDto, ['checkLocalId'] as const)) {}
