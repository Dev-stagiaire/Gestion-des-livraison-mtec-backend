import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { EstablishmentService } from './establishment.service';
import { CreateEstablishmentDto } from './dto/create-establishment.dto';
import { UpdateEstablishmentDto } from './dto/update-establishment.dto';
import { FilterEstablishmentDto } from './dto/filter-establishment.dto';
import { ESTABLISHMENT_CSV_REQUIRED_COLUMNS } from './dto/import-establishments-csv.dto';
import { Establishment } from './entities/establishment.entity';
import { importCsv } from '../common/utils/import-csv';
import { RequiredPermission } from '../common/decorators/required.permission.decorator';

// Chemins de Http/EstablishmentRequest.http
@Controller('establishment')
export class EstablishmentController {
  constructor(private readonly establishmentService: EstablishmentService) {}

  @RequiredPermission('CREATE_ESTABLISHMENT')
  @Post('create')
  async create(@Body() createEstablishmentDto: CreateEstablishmentDto) {
    return await this.establishmentService.create(createEstablishmentDto);
  }

  /** Fichier CSV (champ « file ») lu par importCsv : création, ou mise à jour quand la ligne a un id. */
  @RequiredPermission('CREATE_ESTABLISHMENT', 'UPDATE_ESTABLISHMENT')
  @Post('import/csv')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  async importFromCsv(@UploadedFile() file: Express.Multer.File) {
    return await this.establishmentService.importFromCsv(importCsv(file, ESTABLISHMENT_CSV_REQUIRED_COLUMNS, Establishment));
  }

  @Get('all')
  async findAll(@Query() filterEstablishmentDto: FilterEstablishmentDto) {
    return await this.establishmentService.filterEstablishments(filterEstablishmentDto);
  }

  @Get('find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return await this.establishmentService.findOne(id);
  }

  @RequiredPermission('UPDATE_ESTABLISHMENT')
  @Patch('update/:id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() updateEstablishmentDto: UpdateEstablishmentDto) {
    return await this.establishmentService.update(id, updateEstablishmentDto);
  }

  @RequiredPermission('DELETE_ESTABLISHMENT')
  @Delete('remove/:id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return await this.establishmentService.remove(id);
  }
}
