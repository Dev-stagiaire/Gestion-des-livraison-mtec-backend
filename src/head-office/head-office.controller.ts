import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { HeadOfficeService } from './head-office.service';
import { CreateHeadOfficeDto } from './dto/create-head-office.dto';
import { UpdateHeadOfficeDto } from './dto/update-head-office.dto';
import { FilterHeadOfficeDto } from './dto/filter-head-office.dto';
import { HEAD_OFFICE_CSV_REQUIRED_COLUMNS } from './dto/import-head-offices-csv.dto';
import { HeadOffice } from './entities/head-office.entity';
import { importCsv } from '../common/utils/import-csv';
import { RequiredPermission } from '../common/decorators/required.permission.decorator';

// Chemins de Http/HeadOfficeRequest.http
@Controller('head-office')
export class HeadOfficeController {
  constructor(private readonly headOfficeService: HeadOfficeService) {}

  @RequiredPermission('CREATE_HEAD_OFFICE')
  @Post('create')
  async create(@Body() createHeadOfficeDto: CreateHeadOfficeDto) {
    return await this.headOfficeService.create(createHeadOfficeDto);
  }

  /** Fichier CSV (champ « file ») lu par importCsv : création, ou mise à jour quand la ligne a un id. */
  @RequiredPermission('CREATE_HEAD_OFFICE', 'UPDATE_HEAD_OFFICE')
  @Post('import/csv')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  async importFromCsv(@UploadedFile() file: Express.Multer.File) {
    return await this.headOfficeService.importFromCsv(importCsv(file, HEAD_OFFICE_CSV_REQUIRED_COLUMNS, HeadOffice));
  }

  @Get('all')
  async findAll(@Query() filterHeadOfficeDto: FilterHeadOfficeDto) {
    return await this.headOfficeService.filterHeadOffices(filterHeadOfficeDto);
  }

  @Get('find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return await this.headOfficeService.findOne(id);
  }

  @RequiredPermission('UPDATE_HEAD_OFFICE')
  @Patch('update/:id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() updateHeadOfficeDto: UpdateHeadOfficeDto) {
    return await this.headOfficeService.update(id, updateHeadOfficeDto);
  }

  @RequiredPermission('DELETE_HEAD_OFFICE')
  @Delete('remove/:id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return await this.headOfficeService.remove(id);
  }
}
