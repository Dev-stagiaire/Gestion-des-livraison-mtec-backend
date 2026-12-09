import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import 'multer';
import { randomUUID } from 'crypto';
import { extname } from 'path';
import type { Response } from 'express';
import { AttachementDto } from '../incident/dto/attachement.dto';
import { DeliveryService } from './delivery.service';
import { CreateDeliveryDto } from './dto/create-delivery.dto';
import { UpdateDeliveryDto } from './dto/update-delivery.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { FilterDeliveryDto } from './dto/filter-delivery-dto';
import { DeliveryEventDto } from './dto/delivery-event.dto';
import { RequiredPermission } from '../common/decorators/required.permission.decorator';

// Chemins de Http/DeliveryRequest.http
@Controller('delivery')
export class DeliveryController {
  constructor(
    private readonly deliveryService: DeliveryService,
  ) {}

  @RequiredPermission('CREATE_DELIVERY')
  @Post('create')
  async create(@Body() createDeliveryDto: CreateDeliveryDto) {
    return await this.deliveryService.create(createDeliveryDto);
  }

  // Une seule route GET all (il y en avait deux : la première, sans filtre, l'emportait)
  @Get('all')
  // Visibilité selon le compte connecté (ScopeService) : chauffeur, client ou tout
  async filterDelivery(@Query() filterDeliveryDto: FilterDeliveryDto, @CurrentUser() user: { sub: number }) {
    return await this.deliveryService.filterDelivery(filterDeliveryDto, user.sub);
  }

  @Get('status')
  getStatuses() {
    return this.deliveryService.getStatuses();
  }

  @Get('find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: { sub: number }) {
    return await this.deliveryService.findOne(id, user.sub);
  }

  // Exigeait UPDATE_PERMISSION (permission de gestion des permissions)
  @RequiredPermission('UPDATE_DELIVERY')
  @Patch('update/:id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() updateDeliveryDto: UpdateDeliveryDto) {
    return await this.deliveryService.update(id, updateDeliveryDto);
  }

  @RequiredPermission('DELETE_DELIVERY')
  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return await this.deliveryService.remove(id);
  }

  // Seul le chauffeur de la mission peut déclarer l'arrivée et la clôture (contrôlé par le service)
  @Post('arrive-at/:id')
  async arriveAtSite(@Param('id', ParseIntPipe) deliveryId: number, @Body() deliveryEventDto: DeliveryEventDto, @CurrentUser() user: { sub: number}){
      return await this.deliveryService.eventAtSite('arrival', deliveryId, deliveryEventDto, user.sub);
  }

  @Post('close/:id')
  async closeDelivery(@Param('id', ParseIntPipe) deliveryId: number, @Body() deliveryEventDto: DeliveryEventDto, @CurrentUser() user: { sub: number}){
    return await this.deliveryService.eventAtSite('closure', deliveryId, deliveryEventDto, user.sub);
  }

  /** Signature du destinataire (champ « signature », image PNG) : stockée comme les photos d'incident (uploads/incidents). */
  @Post(':id/signature')
  @UseInterceptors(
    FileInterceptor('signature', {
        storage: diskStorage({
            destination: './uploads/incidents',
            filename: (request, file, callback) => callback(null, `${randomUUID()}${extname(file.originalname).toLowerCase() || '.png'}`),
        }),
        limits: { fileSize: 2 * 1024 * 1024 },
        fileFilter: (request, file, callback) =>
          file.mimetype === 'image/png' ? callback(null, true) : callback(new BadRequestException('Format non autorisé (PNG attendu)'), false),
    }),
  )
  async saveSignature(
    @Param('id', ParseIntPipe) deliveryId: number,
    @Body() attachementDto: AttachementDto,
    @UploadedFile() signature: Express.Multer.File,
    @CurrentUser() user: { sub: number },
  ){
    return await this.deliveryService.saveSignature(deliveryId, attachementDto.checkLocalId, signature, user.sub);
  }

  /** Image de la signature (affichage web et mobile). */
  @Get(':id/signature/file')
  async getSignatureFile(@Param('id', ParseIntPipe) deliveryId: number, @Res() response: Response, @CurrentUser() user: { sub: number }) {
    const file = await this.deliveryService.getSignatureFile(deliveryId, user.sub);
    response.type(file.mimeType).sendFile(file.path);
  }
}
