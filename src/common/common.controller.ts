import { Controller, Get, Post, Body, Patch, Param, Delete, ParseIntPipe, Query } from '@nestjs/common';
import { CommonService } from './common.service';
import { CreateExternalServiceDto } from './dto/create-external-service.dto';
import { FilterConfigurationDto } from './dto/filter-configuration.dto';
import { CreateConfigurationDto } from './dto/create-configuration.dto';
import { UpdateConfigurationDto } from './dto/update-configuration.dto';
import { AuthorizedRoles } from './decorators/roles.decorator';

// Réservé à l'ADMIN, lecture comprise : les valeurs contiennent des mots de passe (EBP) ; sauf la liste des services
@Controller('common')
export class CommonController {
  constructor(private readonly commonService: CommonService) {}

  // ---------- Services externes ----------

  // Noms des services seulement : liste de choix des pages d'import (paramètres réservés à l'ADMIN)
  @AuthorizedRoles("ADMIN", "RESPONSABLE", "PLANIFICATEUR")
  @Get("/external-service/find/all")
  async findExternalServices(@Query() filterConfigurationDto: FilterConfigurationDto) {
    return await this.commonService.findExternalServices(filterConfigurationDto);
  }

  @AuthorizedRoles("ADMIN")
  @Post("/external-service/create")
  async createExternalService(@Body() createExternalServiceDto: CreateExternalServiceDto) {
    return await this.commonService.createExternalService(createExternalServiceDto);
  }

  @AuthorizedRoles("ADMIN")
  @Delete('/external-service/remove/:id')
  async removeExternalService(@Param('id', ParseIntPipe) id: number) {
    return await this.commonService.removeExternalService(+id);
  }

  // ---------- Paramètres ----------

  @AuthorizedRoles("ADMIN")
  @Get('/external-service/:id/configurations')
  async findConfigurations(@Param('id', ParseIntPipe) id: number, @Query() filterConfigurationDto: FilterConfigurationDto) {
    return await this.commonService.findConfigurations(+id, filterConfigurationDto);
  }

  @AuthorizedRoles("ADMIN")
  @Post("/configuration/create")
  async createConfiguration(@Body() createConfigurationDto: CreateConfigurationDto) {
    return await this.commonService.createConfiguration(createConfigurationDto);
  }

  @AuthorizedRoles("ADMIN")
  @Patch('/configuration/update/:id')
  async updateConfiguration(@Param('id', ParseIntPipe) id: number, @Body() updateConfigurationDto: UpdateConfigurationDto) {
    return await this.commonService.updateConfiguration(+id, updateConfigurationDto);
  }

  @AuthorizedRoles("ADMIN")
  @Delete('/configuration/remove/:id')
  async removeConfiguration(@Param('id', ParseIntPipe) id: number) {
    return await this.commonService.removeConfiguration(+id);
  }
}
