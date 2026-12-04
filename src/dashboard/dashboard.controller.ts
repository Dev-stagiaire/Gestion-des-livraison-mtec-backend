import { Controller, Get, Query } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { FilterDashboardDto } from './dto/filter-dashboard.dto';

// Chemins de Http/DashboardRequest.http
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboardService: DashboardService,
  ) {}

  // KPIs, résultats et ponctualité des livraisons, avec les mêmes filtres
  @Get()
  async getStatistics(@Query() filterDashboardDto: FilterDashboardDto) {
    return await this.dashboardService.getStatistics(filterDashboardDto);
  }
}
