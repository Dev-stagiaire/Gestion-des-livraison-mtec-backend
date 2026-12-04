import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe } from '@nestjs/common';
import { DriversService } from './drivers.service';
import { CreateDriverDto } from './dto/create-driver.dto';
import { UpdateDriverDto } from './dto/update-driver.dto';
import { FilterDriverDto } from './dto/filter-driver.dto';
import { ImportDriversCsvDto } from './dto/import-drivers-csv.dto';
import { RequiredPermission } from '../common/decorators/required.permission.decorator';

@Controller('drivers')
export class DriversController {
  constructor(private readonly driversService: DriversService) {}

  @RequiredPermission('CREATE_DRIVER')
  @Post('create')
  async create(@Body() createDriverDto: CreateDriverDto) {
    return await this.driversService.create(createDriverDto);
  }

  /** Imports the rows of a CSV file (parsed by the frontend): creation, or update when the row has an id. */
  @RequiredPermission('CREATE_DRIVER', 'UPDATE_DRIVER')
  @Post('import/csv')
  async importFromCsv(@Body() importDriversCsvDto: ImportDriversCsvDto) {
    return await this.driversService.importFromCsv(importDriversCsvDto.rows);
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
