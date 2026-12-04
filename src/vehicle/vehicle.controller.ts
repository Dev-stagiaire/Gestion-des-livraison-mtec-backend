import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe } from '@nestjs/common';
import { VehicleService } from './vehicle.service';
import { CreateVehicleDto } from './dto/create-vehicle.dto';
import { UpdateVehicleDto } from './dto/update-vehicle.dto';
import { Vehicle } from './entities/vehicule.entity';
import { ParseDataDto } from './dto/parse-data.dto';
import { FilterVehicleDto } from './dto/filter-vehicle.dto';

// Chemins de Http/VehicleRequest.http (POST /vehicle pour la création)
@Controller('vehicle')
export class VehicleController {
  constructor(private readonly vehicleService: VehicleService) {}

  @Post()
  async create(@Body() createVehicleDto: CreateVehicleDto) {
    return await this.vehicleService.create(createVehicleDto);
  }

  // Service externe (M-Tec) : routes authentifiées (elles étaient publiques) avec l'id du service dans le chemin
  // (@Param('externalServiceId') sans :externalServiceId dans le chemin donnait NaN)
  @Get("external/service/:externalServiceId")
  async getApiData(@Param('externalServiceId', ParseIntPipe) externalServiceId: number): Promise<unknown> {
    return await this.vehicleService.getDataByExternalService(externalServiceId);
  }

  // customerEmail en query string : un GET ne transporte pas de corps depuis le navigateur
  @Get("parse/data/:externalServiceId")
  async parseData(@Param('externalServiceId', ParseIntPipe) externalServiceId: number, @Query() parseDataDto: ParseDataDto): Promise<Vehicle[]> {
    return await this.vehicleService.parseData(externalServiceId, parseDataDto);
  }

  @Post("retrieve/save/vehicles/:externalServiceId")
  async retrieveSaveVehicles(@Param('externalServiceId', ParseIntPipe) externalServiceId: number, @Body() parseDataDto: ParseDataDto): Promise<Vehicle[]> {
    return await this.vehicleService.saveVehicles(externalServiceId, parseDataDto);
  }

  @Get("find/all")
  async findAll(@Query() filterVehicleDto: FilterVehicleDto) {
      return await this.vehicleService.filterVehicles(filterVehicleDto);
  }

  @Get('status')
  getStatuses() {
    return this.vehicleService.getStatuses();
  }

  /** Types de véhicule (Vehicle.typeId). */
  @Get('types')
  getTypes() {
    return this.vehicleService.getTypes();
  }

  @Get('find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return await this.vehicleService.findOne(id);
  }

  @Patch('update/:id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() updateVehicleDto: UpdateVehicleDto) {
    return await this.vehicleService.update(id, updateVehicleDto);
  }

  @Delete('delete/:id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return await this.vehicleService.remove(id);
  }
}
