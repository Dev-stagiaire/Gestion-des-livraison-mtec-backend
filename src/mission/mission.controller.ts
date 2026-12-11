import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe } from '@nestjs/common';
import { MissionService } from './mission.service';
import { CreateMissionDto } from './dto/create-mission.dto';
import { UpdateMissionDto } from './dto/update-mission.dto';
import { FilterMissionDto } from './dto/filter-mission.dto';
import { AddDeliveryNotesDto } from './dto/add-delivery-notes.dto';
import { ReorderDeliveriesDto } from './dto/reorder-deliveries.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { DeliveryEventDto } from '../delivery/dto/delivery-event.dto';
import { AuthorizedRoles } from '../common/decorators/roles.decorator';
import { RequiredPermission } from '../common/decorators/required.permission.decorator';
import { PERM } from '../auth/constants/permissions';

// Chemins alignés sur Http/MissionRequest.http (les routes avec @Param('id') n'avaient pas de :id)
@Controller('mission')
export class MissionController {
  constructor(
    private readonly missionService: MissionService,
  ) {}

  @AuthorizedRoles('ADMIN', 'PLANIFICATEUR')
  @Post('create')
  async create(@Body() createMissionDto: CreateMissionDto, @CurrentUser() user: { sub: number }) {
    return await this.missionService.create(createMissionDto, user.sub);
  }

  @Get('all')
  // Visibilité selon le compte connecté (ScopeService) : chauffeur, client ou tout
  async findAll(@Query() filterMissionDto: FilterMissionDto, @CurrentUser() user: { sub: number }) {
    return await this.missionService.filterMissions(filterMissionDto, user.sub);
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

  // Carte des flottes : position GPS des véhicules des missions « en route » visibles (client : celles qui portent ses livraisons)
  @AuthorizedRoles('ADMIN', 'PLANIFICATEUR', 'RESPONSABLE', 'CLIENT')
  @Get('fleet/locations')
  async getFleetLocations(@CurrentUser() user: { sub: number }) {
    return await this.missionService.getFleetLocations(user.sub);
  }

  @Get('find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: { sub: number }) {
    return await this.missionService.findOne(id, user.sub);
  }


  @AuthorizedRoles('DRIVER')
  @Get('find/assign/to')
  async getMissionsAssignToDriver(@CurrentUser() user: { sub: number}) {
    return await this.missionService. getMissionsAssignToDriver(user.sub);
  }

  @Get(':id/validations')
  async getValidations(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: { sub: number }) {
    return await this.missionService.getMissionValidations(id, user.sub);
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
  async getMissionDeliveries(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: { sub: number }){
     return await this.missionService.getMissionDeliveries(id, user.sub);
  }

  /**
   * Ajoute des bons de livraison à la mission (une livraison par bon).
   * 422 si tous ne tiennent pas dans le véhicule : fittingDeliveryNoteIds = ceux qui peuvent être pris.
   */
  @Post(':id/delivery-notes')
  async addDeliveryNotes(@Param('id', ParseIntPipe) missionId: number, @Body() addDeliveryNotesDto: AddDeliveryNotesDto){
     return await this.missionService.addDeliveryNote(missionId, addDeliveryNotesDto.deliveryNoteIds);
  }

  /** Recalcule les tronçons de la tournée et les estimations depuis les données en base ; renvoie la mission. */
  @Post(':id/routes')
  async recalculateRoutes(@Param('id', ParseIntPipe) missionId: number){
     return await this.missionService.recalculateRoutes(missionId);
  }

  /** Nouvel ordre de passage des livraisons (rang = position dans deliveryIds) ; itinéraires recalculés, renvoie la mission. */
  @Patch(':id/deliveries/order')
  async reorderDeliveries(@Param('id', ParseIntPipe) missionId: number, @Body() reorderDeliveriesDto: ReorderDeliveriesDto){
     return await this.missionService.reorderDeliveries(missionId, reorderDeliveriesDto.deliveryIds);
  }

  /** Abandonne une livraison de la mission : bon de livraison « reçu », livraison retirée, tournée recalculée. */
  @Delete(':id/deliveries/:deliveryId')
  async abandonDelivery(@Param('id', ParseIntPipe) missionId: number, @Param('deliveryId', ParseIntPipe) deliveryId: number){
     return await this.missionService.abandonDelivery(missionId, deliveryId);
  }

  // Annulation d'une livraison (statut « annulée ») et reprise (statut « planifiée »)
  @RequiredPermission(PERM.DELIVERY_CANCEL)
  @Patch('deliveries/:deliveryId/cancel')
  async cancelDelivery(@Param('deliveryId', ParseIntPipe) deliveryId: number){
     return await this.missionService.cancelDelivery(deliveryId);
  }

  @RequiredPermission(PERM.DELIVERY_CANCEL)
  @Patch('deliveries/:deliveryId/resume')
  async resumeDelivery(@Param('deliveryId', ParseIntPipe) deliveryId: number){
     return await this.missionService.resumeDelivery(deliveryId);
  }

  /** Rattache une livraison existante à la mission (en fin de tournée). */
  @Post(':id/deliveries/:deliveryId')
  async addDelivery(@Param('id', ParseIntPipe) missionId: number, @Param('deliveryId', ParseIntPipe) deliveryId: number){
     return await this.missionService.addDelivery(missionId, deliveryId);
  }

  // Validation du planning : réservée aux responsables (et à l'ADMIN), 403 pour les autres rôles
  @AuthorizedRoles('ADMIN', 'RESPONSABLE')
  @Patch(':id/validate/planing')
  async validatePlaning(@Param('id', ParseIntPipe) missionId: number, @CurrentUser() user: { sub: number}){

      return await this.missionService.validationMission(missionId, user.sub, "delivery_plan");
  }

  // Validation de la clôture : réservée aux responsables (et à l'ADMIN), 403 pour les autres rôles
  @AuthorizedRoles('ADMIN', 'RESPONSABLE')
  @Patch(':id/validate/closure')
  async validateClosure(@Param('id', ParseIntPipe) missionId: number, @CurrentUser() user: { sub: number}){

      return await this.missionService.validationMission(missionId, user.sub, "closure");
  }

  @Patch('accept/:id')
  async acceptMission(@Param('id', ParseIntPipe) missionId: number, @CurrentUser() user: { sub: number}){
      return await this.missionService.acceptMission(missionId, user.sub);
  }

  // Seul le chauffeur de la mission peut déclarer le départ et le retour (contrôlé par le service)
  @AuthorizedRoles('DRIVER')
  @Post('departure/:id')
  async departureMission(@Param('id', ParseIntPipe) missionId: number, @Body() deliveryEventDto: DeliveryEventDto, @CurrentUser() user: { sub: number}){
      return await this.missionService.eventMission('departure', missionId, deliveryEventDto, user.sub);
  }

  // Clôture par le chauffeur après l'arrivée ; le statut « clôturée » vient de la validation de clôture
  @AuthorizedRoles('DRIVER')
  @Patch('close/:id')
  async closeMission(@Param('id', ParseIntPipe) missionId: number, @CurrentUser() user: { sub: number}){
      return await this.missionService.closeMission(missionId, user.sub);
  }

  @AuthorizedRoles('DRIVER')
  @Post('return/:id')
  async returnMission(@Param('id', ParseIntPipe) missionId: number, @Body() deliveryEventDto: DeliveryEventDto, @CurrentUser() user: { sub: number}){
      return await this.missionService.eventMission('return', missionId, deliveryEventDto, user.sub);
  }
}
