import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { NotificationService } from './notification.service';
import { FilterNotificationDto } from './dto/filter-notification.dto';
import { AuthorizedRoles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@Controller('notification')
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  // Notifications des mails de suivi : ADMIN toutes, planificateur et responsable les leurs
  @AuthorizedRoles('ADMIN', 'PLANIFICATEUR', 'RESPONSABLE')
  @Get('all')
  async findAll(
    @Query() filter: FilterNotificationDto,
    @CurrentUser() user: { sub: number },
  ) {
    return await this.notificationService.findAll(filter, user.sub);
  }

  // Fiche livraison : mail de fin de livraison envoyé au client (client : seulement ses livraisons)
  @AuthorizedRoles('ADMIN', 'PLANIFICATEUR', 'RESPONSABLE', 'CLIENT')
  @Get('delivery/:deliveryId')
  async findDeliveryClientNotification(
    @Param('deliveryId', ParseIntPipe) deliveryId: number,
    @CurrentUser() user: { sub: number },
  ) {
    return await this.notificationService.findDeliveryClientNotification(
      deliveryId,
      user.sub,
    );
  }
}
