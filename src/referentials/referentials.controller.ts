import { Controller, Get, Post, Body, Patch, Param, Delete, ParseIntPipe, Query } from '@nestjs/common';
import { ReferentialsService } from './referentials.service';
import { CreateReferentialDto } from './dto/create-referential.dto';
import { UpdateReferentialDto } from './dto/update-referential.dto';
import { FilterReferentialDto } from './dto/filter-referential.dto';
import { CreateReferentialValueDto } from './dto/create-referential-value.dto';
import { UpdateReferentialValueDto } from './dto/update-referential-value.dto';
import { AuthorizedRoles } from '../common/decorators/roles.decorator';

@Controller('referential')
export class ReferentialsController {
  constructor(private readonly referentialsService: ReferentialsService) {}

  @AuthorizedRoles("ADMIN")
  @Post("/create")
  async create(@Body() createReferentialDto: CreateReferentialDto) {
    return await this.referentialsService.create(createReferentialDto);
  }

  @Get("/find/all")
  async findAll(@Query() filterReferentialDto: FilterReferentialDto) {
    return await this.referentialsService.findAll(filterReferentialDto);
  }

  @Get('/find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return await this.referentialsService.findById(+id);
  }

  @AuthorizedRoles("ADMIN")
  @Patch('/update/:id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() updateReferentialDto: UpdateReferentialDto) {
    return await this.referentialsService.update(+id, updateReferentialDto);
  }

  @AuthorizedRoles("ADMIN")
  @Delete('/remove/:id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return await this.referentialsService.remove(+id);
  }

  // ---------- Valeurs ----------

  // Toutes les valeurs d'un référentiel par son code (ex. VEHICLE_TYPE) : listes de choix des formulaires
  @Get('/code/:code/values')
  async findValuesByCode(@Param('code') code: string) {
    return await this.referentialsService.findValuesByCode(code);
  }

  @Get('/:id/values')
  async findValues(@Param('id', ParseIntPipe) id: number, @Query() filterReferentialDto: FilterReferentialDto) {
    return await this.referentialsService.findValues(+id, filterReferentialDto);
  }

  @AuthorizedRoles("ADMIN")
  @Post("/value/create")
  async createValue(@Body() createReferentialValueDto: CreateReferentialValueDto) {
    return await this.referentialsService.createValue(createReferentialValueDto);
  }

  @AuthorizedRoles("ADMIN")
  @Patch('/value/update/:id')
  async updateValue(@Param('id', ParseIntPipe) id: number, @Body() updateReferentialValueDto: UpdateReferentialValueDto) {
    return await this.referentialsService.updateValue(+id, updateReferentialValueDto);
  }

  @AuthorizedRoles("ADMIN")
  @Delete('/value/remove/:id')
  async removeValue(@Param('id', ParseIntPipe) id: number) {
    return await this.referentialsService.removeValue(+id);
  }
}
