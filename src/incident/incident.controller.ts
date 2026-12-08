import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe, UseInterceptors, BadRequestException, UploadedFile, Res } from '@nestjs/common';
import { IncidentService } from './incident.service';
import { CreateIncidentDto } from './dto/create-incident.dto';
import { UpdateIncidentDto } from './dto/update-incident.dto';
import { FilterIncidentDto } from './dto/filter-incident.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'crypto';
import { extname } from 'path';
import { AttachementDto } from './dto/attachement.dto';
import 'multer';
import { diskStorage } from 'multer';
import type { Response } from 'express';

// Chemins de Http/IncidentRequest.http
@Controller('incident')
export class IncidentController {
  constructor(private readonly incidentService: IncidentService) {}

  @Post('report/:deliveryId')
  async create(@Param('deliveryId', ParseIntPipe) deliveryId: number, @Body() createIncidentDto: CreateIncidentDto, @CurrentUser() user: { sub: number}) {
    return await this.incidentService.reportIncident(deliveryId, createIncidentDto, user.sub);
  }

  @Get('all')
  // Visibilité selon le compte connecté (ScopeService) : chauffeur, client ou tout
  async findAll(@Query() filterIncidentDto: FilterIncidentDto, @CurrentUser() user: { sub: number }) {
    return await this.incidentService.filterIncidents(filterIncidentDto, user.sub);
  }

  @Get('types')
  getTypes() {
    return this.incidentService.getTypes();
  }

  @Get('find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: { sub: number }) {
    return await this.incidentService.findOne(id, user.sub);
  }

  // Avait le même chemin que find/:id : jamais atteinte
  @Get('delivery/:deliveryId')
  async findByDeliveryId(@Param('deliveryId', ParseIntPipe) deliveryId: number, @CurrentUser() user: { sub: number }) {
    return await this.incidentService.findByDeliveryId(deliveryId, user.sub);
  }

  @Patch('update/:id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() updateIncidentDto: UpdateIncidentDto) {
    return await this.incidentService.update(id, updateIncidentDto);
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return await this.incidentService.remove(id);
  }

  @Post(':id/attachement')
  @UseInterceptors(
    FileInterceptor('photo', {
        storage: diskStorage({
            destination: './uploads/incidents',
            // randomUUID() et toLowerCase() étaient référencés sans être appelés : nom identique pour toutes
            // les photos (elles s'écrasaient)
            filename: (request, file, callback) =>
              callback(null, `${randomUUID()}${extname(file.originalname).toLowerCase()}`),
        }),
        limits: { fileSize: 5 * 1024 * 1024},
        fileFilter: (request, file, callback) =>
          /^image\/(jpeg|png|webp)$/.test(file.mimetype)
          ? callback(null, true)
          : callback(new BadRequestException('Format non autorisé'), false),
    }),
  )
  async addAttachements(
    @Param('id', ParseIntPipe) incidentId: number,
    @Body() attachementDto: AttachementDto,
    @UploadedFile() photo: Express.Multer.File,
  ){
      return await this.incidentService.addAttachements(incidentId, attachementDto.checkLocalId, photo);
  }

  /** Photo d'un incident (affichage dans le frontend). */
  @Get('attachement/:attachementId/file')
  async getAttachementFile(@Param('attachementId', ParseIntPipe) attachementId: number, @Res() response: Response, @CurrentUser() user: { sub: number }) {
    const file = await this.incidentService.getAttachementFile(attachementId, user.sub);
    response.type(file.mimeType).sendFile(file.path);
  }
}
