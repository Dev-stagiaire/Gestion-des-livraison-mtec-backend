import { Controller, Get, Post, Body, Patch, Param, Query, ParseIntPipe } from '@nestjs/common';
import { DeliveryNoteService } from './delivery-note.service';
import { ReceiveDeliveryDto } from './dto/receive-delivery-note.dto';
import { NotesFilterDto } from './dto/notes-filter-dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';

// Chemins de Http/DeliveryNoteRequest.http. Les bons viennent d'EBP (synchro) : pas de création ni suppression manuelle.
// L'ajout des bons à une mission se fait par POST /mission/:id/delivery-notes (contrôle de capacité).
@Controller('delivery-note')
export class DeliveryNoteController {
  constructor(private readonly deliveryNoteService: DeliveryNoteService) {}

  // Filtres en query string (ils étaient lus dans le corps, que le navigateur n'envoie pas en GET)
  @Get('all')
  async findAll(@Query() notesFilterDto: NotesFilterDto) {
    return await this.deliveryNoteService.filterNotes(notesFilterDto);
  }

  @Get('status')
  getStatuses() {
    return this.deliveryNoteService.getStatuses();
  }

  @Get('priorities')
  getPriorities() {
    return this.deliveryNoteService.getPriorities();
  }

  @Get('find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return await this.deliveryNoteService.findOne(id);
  }

  @Get(':id/lines')
  async getLines(@Param('id', ParseIntPipe) id: number) {
    return await this.deliveryNoteService.getLines(id);
  }

  @Post('sync/run')
  async runSync() {
    // Synchro manuelle : lancée même si la synchro automatique est arrêtée ; erreur et résultat dans le statut
    await this.deliveryNoteService.sync(true);
    return this.deliveryNoteService.syncStatus();
  }

  @Post('sync/start')
  async start() {
    this.deliveryNoteService.startSync();
    return this.deliveryNoteService.syncStatus();
  }

  @Post('sync/stop')
  async stop() {
    this.deliveryNoteService.stopSync();
    return this.deliveryNoteService.syncStatus();
  }

  @Get('sync/status')
  async status() {
    return this.deliveryNoteService.syncStatus();
  }

  @Get('group/by')
  async getNotesGroupByDate(@Query() notesFilterDto: NotesFilterDto){
      return await this.deliveryNoteService.getNotesGroupByDate(notesFilterDto);
  }

  // Appelait this.getNotesByDate (lui-même) : récursion infinie
  @Get('by/date')
  async getNotesByDate(@Query() notesFilterDto: NotesFilterDto){
      return await this.deliveryNoteService.getNotesByDate(notesFilterDto);
  }

  @Patch('receive')
  async receivedDeliveryNote(@Body() receiveDeliveryDto: ReceiveDeliveryDto, @CurrentUser() user: { sub: number }){
      return await this.deliveryNoteService.receiveDeliveryNote(receiveDeliveryDto, user.sub);
  }
}
