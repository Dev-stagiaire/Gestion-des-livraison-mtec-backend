import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';
import { AuthorizedRoles } from '../common/decorators/roles.decorator';
import { PresenceStatusDto } from './dto/presence-status.dto';
import { MANAGER_ROLES, PresenceService } from './presence.service';

@Controller('presence')
export class PresenceController {
  constructor(private readonly presenceService: PresenceService) {}

  /** État initial (avant les presence:update de la socket). Chauffeur inconnu ou jamais vu : hors ligne, lastSeenAt null. */
  @Get('drivers/:driverId')
  @AuthorizedRoles(...MANAGER_ROLES)
  getDriver(
    @Param('driverId', ParseIntPipe) driverId: number,
  ): Promise<PresenceStatusDto> {
    return this.presenceService.getStatus(driverId);
  }
}
