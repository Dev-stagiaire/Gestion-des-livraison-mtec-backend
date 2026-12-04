import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe } from '@nestjs/common';
import { MissionService } from './mission.service';
import { CreateMissionDto } from './dto/create-mission.dto';
import { UpdateMissionDto } from './dto/update-mission.dto';
import { FilterMissionDto } from './dto/filter-mission.dto';
import { AddDeliveryNotesDto } from './dto/add-delivery-notes.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { DeliveryEventDto } from '../delivery/dto/delivery-event.dto';

// Chemins alignés sur Http/MissionRequest.http (les routes avec @Param('id') n'avaient pas de :id)
@Controller('mission')
export class MissionController {
  constructor(
    private readonly missionService: MissionService,
  ) {}

  @Post('create')
  async create(@Body() createMissionDto: CreateMissionDto) {
    return await this.missionService.create(createMissionDto);
  }

  @Get('all')
  async findAll(@Query() filterMissionDto: FilterMissionDto) {
    return await this.missionService.filterMissions(filterMissionDto);
  }

  @Get('status')
  async getStatuses() {
    return await this.missionService.getStatuses();
  }

  /** Missions ouvertes ayant la place pour tous les bons sélectionnés. */
  @Post('eligible')
  async getEligibleMissions(@Body() addDeliveryNotesDto: AddDeliveryNotesDto) {
    return await this.missionService.getEligibleMissions(addDeliveryNotesDto.deliveryNoteIds);
  }

  /** Aucune mission éligible : mission ouverte qui peut prendre le plus de bons parmi la sélection. */
  @Post('suggested')
  async getSuggestedMission(@Body() addDeliveryNotesDto: AddDeliveryNotesDto) {
    return await this.missionService.getSuggestedMission(addDeliveryNotesDto.deliveryNoteIds);
  }

  @Get('find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return await this.missionService.findOne(id);
  }

  @Get(':id/validations')
  async getValidations(@Param('id', ParseIntPipe) id: number) {
    return await this.missionService.getMissionValidations(id);
  }

  @Patch(':id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() updateMissionDto: UpdateMissionDto) {
    return await this.missionService.update(id, updateMissionDto);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.missionService.remove(id);
  }

  @Get('all/deliveries/:id')
  async getMissionDeliveries(@Param('id', ParseIntPipe) id: number){
     return await this.missionService.getMissionDeliveries(id);
  }

  /**
   * Ajoute des bons de livraison à la mission (une livraison par bon).
   * 422 si tous ne tiennent pas dans le véhicule : fittingDeliveryNoteIds = ceux qui peuvent être pris.
   */
  @Post(':id/delivery-notes')
  async addDeliveryNotes(@Param('id', ParseIntPipe) missionId: number, @Body() addDeliveryNotesDto: AddDeliveryNotesDto){
     return await this.missionService.addDeliveryNote(missionId, addDeliveryNotesDto.deliveryNoteIds);
  }

  /** Rattache une livraison existante à la mission (en fin de tournée). */
  @Post(':id/deliveries/:deliveryId')
  async addDelivery(@Param('id', ParseIntPipe) missionId: number, @Param('deliveryId', ParseIntPipe) deliveryId: number){
     return await this.missionService.addDelivery(missionId, deliveryId);
  }

  @Patch(':id/validate/planing')
  async validatePlaning(@Param('id', ParseIntPipe) missionId: number, @CurrentUser() user: { sub: number}){

      return await this.missionService.validationMission(missionId, user.sub, "delivery_plan");
  }

  @Patch(':id/validate/closure')
  async validateClosure(@Param('id', ParseIntPipe) missionId: number, @CurrentUser() user: { sub: number}){

      return await this.missionService.validationMission(missionId, user.sub, "closure");
  }

  @Patch('accept/:id')
  async acceptMission(@Param('id', ParseIntPipe) missionId: number, @CurrentUser() user: { sub: number}){
      return await this.missionService.acceptMission(missionId, user.sub);
  }

  // Seul le chauffeur de la mission peut déclarer le départ et le retour (contrôlé par le service)
  @Post('departure/:id')
  async departureMission(@Param('id', ParseIntPipe) missionId: number, @Body() deliveryEventDto: DeliveryEventDto, @CurrentUser() user: { sub: number}){
      return await this.missionService.eventMission('departure', missionId, deliveryEventDto, user.sub);
  }

  @Post('return/:id')
  async returnMission(@Param('id', ParseIntPipe) missionId: number, @Body() deliveryEventDto: DeliveryEventDto, @CurrentUser() user: { sub: number}){
      return await this.missionService.eventMission('return', missionId, deliveryEventDto, user.sub);
  }
}
