import { Controller, Get, Query } from '@nestjs/common';
import { AuthorizedRoles } from '../common/decorators/roles.decorator';
import { FilterMissionValidationDto } from './dto/filter-mission-validation.dto';
import { MissionValidationService } from './mission-validation.service';

// Mêmes rôles que les validations (PATCH /mission/:id/validate/...) : 403 pour les autres
@AuthorizedRoles('ADMIN', 'RESPONSABLE')
@Controller('mission-validation')
export class MissionValidationController {
  constructor(
    private readonly missionValidationService: MissionValidationService,
  ) {}

  /** Validations en attente (status=pending, par défaut) ou toutes (status=all), filtrables par chauffeur, véhicule, type. */
  @Get('all')
  findAll(@Query() filter: FilterMissionValidationDto) {
    return this.missionValidationService.findAll(filter);
  }

  @Get('pending/count')
  countPending() {
    return this.missionValidationService.countPending();
  }
}
