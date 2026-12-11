import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { LocationService } from './location.service';
import { AuthorizedRoles } from '../common/decorators/roles.decorator';

// objectName en query : les noms M-Tec contiennent des espaces (ex. « Isuzu NPR »)
// N'importe quel véhicule par son nom : pas pour les chauffeurs ni les clients (carte des flottes : GET /mission/fleet/locations)
@AuthorizedRoles('ADMIN', 'PLANIFICATEUR', 'RESPONSABLE')
@Controller('location')
export class LocationController {
  constructor(private readonly locationService: LocationService) {}

  // GET /location?objectName=Isuzu NPR : { lat, lng }
  @Get()
  async getLocation(@Query('objectName') objectName: string) {
    return await this.locationService.getLocation(this.required(objectName));
  }

  // GET /location/speed?objectName=… : { speed }
  @Get('speed')
  async getSpeed(@Query('objectName') objectName: string) {
    return await this.locationService.getSpeed(this.required(objectName));
  }

  // GET /location/engine-status?objectName=… : { acc }
  @Get('engine-status')
  async getEngineStatus(@Query('objectName') objectName: string) {
    return await this.locationService.getEngineStatus(this.required(objectName));
  }

  // GET /location/fuel?objectName=… : { accv }
  @Get('fuel')
  async getFuel(@Query('objectName') objectName: string) {
    return await this.locationService.getFuel(this.required(objectName));
  }

  // GET /location/odometer?objectName=… : { odometer }
  @Get('odometer')
  async getOdometer(@Query('objectName') objectName: string) {
    return await this.locationService.getOdometer(this.required(objectName));
  }

  // GET /location/engine-hours?objectName=… : { engine_hours }
  @Get('engine-hours')
  async getEngineHours(@Query('objectName') objectName: string) {
    return await this.locationService.getEngineHours(this.required(objectName));
  }

  private required(objectName?: string): string {
    if (!objectName?.trim()) throw new BadRequestException('objectName is required');
    return objectName;
  }
}
