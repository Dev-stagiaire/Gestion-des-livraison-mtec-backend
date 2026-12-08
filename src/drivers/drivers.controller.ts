import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DriversService } from './drivers.service';
import { CreateDriverDto } from './dto/create-driver.dto';
import { UpdateDriverDto } from './dto/update-driver.dto';
import { FilterDriverDto } from './dto/filter-driver.dto';
import { DRIVER_CSV_REQUIRED_COLUMNS } from './dto/import-drivers-csv.dto';
import { importCsv } from '../common/utils/import-csv';
import { Driver } from './entities/driver.entity';
import { RequiredPermission } from '../common/decorators/required.permission.decorator';

@Controller('drivers')
export class DriversController {
  constructor(private readonly driversService: DriversService) {}

  @RequiredPermission('CREATE_DRIVER')
  @Post('create')
  async create(@Body() createDriverDto: CreateDriverDto) {
    return await this.driversService.create(createDriverDto);
  }

  /** Fichier CSV (champ « file ») lu par importCsv : création, ou mise à jour quand la ligne a un id. */
  @RequiredPermission('CREATE_DRIVER', 'UPDATE_DRIVER')
  @Post('import/csv')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  async importFromCsv(@UploadedFile() file: Express.Multer.File) {
    return await this.driversService.importFromCsv(importCsv(file, DRIVER_CSV_REQUIRED_COLUMNS, Driver));
  }

  @Get('all')
  async findAll(@Query() filterDriverDto: FilterDriverDto) {
    return await this.driversService.filterDrivers(filterDriverDto);
  }

  /** Statuts possibles d'un chauffeur (Driver.statusId). */
  @Get('status')
  getStatuses() {
    return this.driversService.getStatuses();
  }

  @Get('find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return await this.driversService.findOne(id);
  }

  @RequiredPermission('UPDATE_DRIVER')
  @Patch('update/:id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() updateDriverDto: UpdateDriverDto) {
    return await this.driversService.update(id, updateDriverDto);
  }

  @RequiredPermission('DELETE_DRIVER')
  @Delete('remove/:id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return await this.driversService.remove(id);
  }
}
