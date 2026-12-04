import { OmitType, PartialType } from '@nestjs/mapped-types';
import { CreateDeliveryDto } from './create-delivery.dto';

// Changer de mission passe par POST /mission/:id/deliveries/:deliveryId (contrôle de capacité et des rangs)
export class UpdateDeliveryDto extends PartialType(OmitType(CreateDeliveryDto, ['missionId'] as const)) {}
