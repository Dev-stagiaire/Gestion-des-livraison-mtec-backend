import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CustomerService } from './customer.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { FilterCustomerDto } from './dto/filter-customer.dto';
import { CUSTOMER_CSV_REQUIRED_COLUMNS } from './dto/import-customers-csv.dto';
import { importCsv } from '../common/utils/import-csv';
import { Customer } from './entities/customer.entity';

@Controller('customer')
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  @Post('create')
  async create(@Body() createCustomerDto: CreateCustomerDto) {
    return await this.customerService.create(createCustomerDto);
  }

  /** Imports the customers created or modified in EBP since the last import. */
  @Post('import/ebp')
  async importFromEbp() {
    return await this.customerService.importFromEbp();
  }

  /** Fichier CSV (champ « file ») lu par importCsv : création, ou mise à jour quand la ligne a un id. */
  @Post('import/csv')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  async importFromCsv(@UploadedFile() file: Express.Multer.File) {
    return await this.customerService.importFromCsv(importCsv(file, CUSTOMER_CSV_REQUIRED_COLUMNS, Customer));
  }

  @Get('all')
  async findAll() {
    return await this.customerService.findAll();
  }

  @Get('filters')
  async filterCustomers(@Query() filterCustomerDto: FilterCustomerDto) {
    return await this.customerService.filterCustomers(filterCustomerDto);
  }

  @Get('find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return await this.customerService.findOne(id);
  }

  @Patch('update/:id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() updateCustomerDto: UpdateCustomerDto) {
    return await this.customerService.update(id, updateCustomerDto);
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return await this.customerService.remove(id);
  }
}
