import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { VehicleService } from './vehicle.service';
import { CreateVehicleDto } from './dto/create-vehicle.dto';
import { UpdateVehicleDto } from './dto/update-vehicle.dto';
import { Vehicle } from './entities/vehicule.entity';
import { ParseDataDto } from './dto/parse-data.dto';
import { FilterVehicleDto } from './dto/filter-vehicle.dto';
import { VEHICLE_CSV_REQUIRED_COLUMNS } from './dto/import-vehicles-csv.dto';
import { importCsv } from '../common/utils/import-csv';

// Chemins de Http/VehicleRequest.http (POST /vehicle pour la création)
@Controller('vehicle')
export class VehicleController {
  constructor(private readonly vehicleService: VehicleService) {}

  @Post()
  async create(@Body() createVehicleDto: CreateVehicleDto) {
    return await this.vehicleService.create(createVehicleDto);
  }

  /** Fichier CSV (champ « file ») lu par importCsv : création, ou mise à jour quand la ligne a un id ou une plaque connue. */
  @Post('import/csv')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  async importFromCsv(@UploadedFile() file: Express.Multer.File) {
    return await this.vehicleService.importFromCsv(importCsv(file, VEHICLE_CSV_REQUIRED_COLUMNS, Vehicle));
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
  async retrieveSaveVehicles(@Param('externalServiceId', ParseIntPipe) externalServiceId: number, @Body() parseDataDto: ParseDataDto): Promise<{ added: number, updated: number, errors: { line: number, messages: string[] }[] }> {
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
