import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe } from '@nestjs/common';
import { CustomerService } from './customer.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { FilterCustomerDto } from './dto/filter-customer.dto';
import { ImportCustomersCsvDto } from './dto/import-customers-csv.dto';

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

  /** Imports the rows of a CSV file (parsed by the frontend): creation, or update when the row has an id. */
  @Post('import/csv')
  async importFromCsv(@Body() importCustomersCsvDto: ImportCustomersCsvDto) {
    return await this.customerService.importFromCsv(importCustomersCsvDto.rows);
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
