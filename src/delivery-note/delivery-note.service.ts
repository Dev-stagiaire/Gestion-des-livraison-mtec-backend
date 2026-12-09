import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, In, IsNull, Repository } from 'typeorm';
import { DeliveryNote } from './entities/delivery-note.entity';
import { Product } from './entities/item.entity';
import { DeliveryNoteLine } from './entities/delivery-note-line.entity';
import { Cron } from '@nestjs/schedule';
import { EbpService } from '../ebp/ebp/ebp.service';
import { ReceiveDeliveryDto } from './dto/receive-delivery-note.dto';
import { NotesFilterDto } from './dto/notes-filter-dto';
import { Customer } from '../customer/entities/customer.entity';
import { TimezoneService } from '../common/timezone.service';
import { getDayRange } from '../common/utils/date.util';
import { ReferentialsService } from '../referentials/referentials.service';
import { DELIVERY_NOTE_STATUS_CODE, HIGH_PRIORITY_CODES, PRIORITY_CODE, REFERENTIAL } from '../referentials/referential-codes.const';

/** Regroupement par jour (fuseau de l'application). */
export interface DeliveryNoteGroupRow {
  date: string;          // AAAA-MM-JJ
  total: number;
  priorityCount: number; // bons de priorité haute ou urgente
}

@Injectable()
export class DeliveryNoteService {

  constructor(

      private readonly ebpService: EbpService,

      private readonly datasource: DataSource,

      @InjectRepository(DeliveryNote)
      private readonly deliveryNoteRepository: Repository<DeliveryNote>,

      private readonly timezoneService: TimezoneService,

      private readonly referentialsService: ReferentialsService,
  ){}
  private readonly logger = new Logger(DeliveryNoteService.name);
  private enabled = true;
  private running = false;
  private lastRunAt: Date | null;
  // Résultat de la dernière synchro, renvoyé par syncStatus() (les erreurs ne remontent pas : appel du cron)
  private lastError: string | null = null;
  private synced = 0;
  private skipped = 0;

  /** Statuts d'un bon : valeurs du référentiel DELIVERY_NOTE_STATUS. */
  getStatuses() {
      return this.referentialsService.findValuesByCode(REFERENTIAL.DELIVERY_NOTE_STATUS);
  }

  /** Priorités : valeurs du référentiel DELIVERY_PRIORITY. */
  getPriorities() {
      return this.referentialsService.findValuesByCode(REFERENTIAL.DELIVERY_PRIORITY);
  }

  /**
   * Bons filtrés et paginés. Les dates (startDate, endDate, byDate) sont des jours du fuseau de
   * l'application : un bon livré à 23h30 à Antananarivo appartient à ce jour-là, pas au lendemain UTC.
   */
  async filterNotes(notesFilterDto: NotesFilterDto):
    Promise<{
      data: DeliveryNote[],
      total: number,
      limit: number,
      offset: number
    }> {

      const searchTerm = notesFilterDto.search_term?.trim();
      const limit = notesFilterDto.limit;
      const offset = notesFilterDto.offset;

      const baseQuery = this.deliveryNoteRepository
          .createQueryBuilder('n')
          .leftJoinAndSelect('n.customer', 'c');

      await this.applyDateRange(baseQuery, notesFilterDto.startDate, notesFilterDto.endDate);

      if (searchTerm) {
          // % et _ saisis par l'utilisateur sont cherchés tels quels
          const escapedTerm = searchTerm.replace(/[\\%_]/g, '\\$&');
          baseQuery
            .andWhere(
              new Brackets((query) => {

                query.where('n.documentNumber ILIKE :searchTerm')
                  .orWhere('n.deliveryAddress ILIKE :searchTerm')
                  .orWhere('n.customerName ILIKE :searchTerm')
                  .orWhere('c.name ILIKE :searchTerm')
              }),
              { searchTerm: `%${escapedTerm}%`}
            );
      }

      if (notesFilterDto.status) {
          baseQuery.andWhere('n.status = :status', {status: notesFilterDto.status})
      }

      if (notesFilterDto.priority) {
        baseQuery.andWhere('n.priority = :priority', {priority: notesFilterDto.priority})
      }

      const [data, total] = await baseQuery
        .orderBy('n.deliveryDate', 'ASC')
        .addOrderBy('n.id', 'ASC')
        .take(limit)
        .skip(offset)
        .getManyAndCount();

      return{
        data: data,
        total: total,
        limit,
        offset,
      }
  }

  /** Bons d'un seul jour (fuseau de l'application). */
  async getNotesByDate(notesFilterDto: NotesFilterDto) {
      return await this.filterNotes({ ...notesFilterDto, startDate: notesFilterDto.byDate, endDate: notesFilterDto.byDate });
  }

  async findOne(id: number): Promise<DeliveryNote> {
      const deliveryNote = await this.deliveryNoteRepository.findOne({
        where: {id: id},
        relations: { customer: true, lines: { ebpItem: true } },
      });
      if (!deliveryNote) throw new NotFoundException(`Delivery note ${id} not found`);
      return deliveryNote;
  }

  /**
   * Lignes (articles) d'un bon, avec le poids et le volume de chaque ligne (quantité × poids / volume de l'article)
   * et leurs totaux : affichés tels quels par les fiches web et mobile.
   */
  async getLines(id: number) {
      const deliveryNote = await this.findOne(id);
      const round = (value: number) => Math.round(value * 1000) / 1000;
      const amount = (quantity: number, unit?: number | null) => (Number(quantity) || 0) * (Number(unit) || 0);
      const lines = (deliveryNote.lines ?? []).map((line) => Object.assign(line, {
          weight: round(amount(line.quantity, line.ebpItem?.weight)),
          volume: round(amount(line.quantity, line.ebpItem?.volume)),
      }));
      return {
          data: lines,
          total: lines.length,
          totalWeight: round(lines.reduce((sum, line) => sum + amount(line.quantity, line.ebpItem?.weight), 0)),
          totalVolume: round(lines.reduce((sum, line) => sum + amount(line.quantity, line.ebpItem?.volume), 0)),
      };
  }

  /** Nombre de bons par jour (fuseau de l'application), du plus récent au plus ancien. */
  async getNotesGroupByDate(notesFilterDto: NotesFilterDto): Promise<{ data: DeliveryNoteGroupRow[]; total: number; limit: number; offset: number }> {

      const timezone = await this.timezoneService.getTimezone();
      const localDay = `CAST(n.delivery_date AT TIME ZONE :tz AS DATE)`;

      const highPriorityIds = await this.referentialsService.getValueIds(REFERENTIAL.DELIVERY_PRIORITY, HIGH_PRIORITY_CODES);
      const baseQuery = this.deliveryNoteRepository.createQueryBuilder('n').setParameter('tz', timezone);
      await this.applyDateRange(baseQuery, notesFilterDto.startDate, notesFilterDto.endDate);

      const totalRow = await baseQuery.clone()
        .select(`COUNT(DISTINCT ${localDay})`, 'total')
        .getRawOne<{ total: string }>();

      const rows = await baseQuery
        .select(`TO_CHAR(${localDay}, 'YYYY-MM-DD')`, 'date')
        .addSelect('COUNT(*)', 'total')
        .addSelect('COUNT(*) FILTER (WHERE n.priority IN (:...highPriorityIds))', 'priorityCount')
        .setParameter('highPriorityIds', highPriorityIds)
        .groupBy(localDay)
        .orderBy(localDay, 'DESC')
        .limit(notesFilterDto.limit)
        .offset(notesFilterDto.offset)
        .getRawMany<{ date: string; total: string; priorityCount: string }>();

      return {
          data: rows.map((row) => ({ date: row.date, total: Number(row.total), priorityCount: Number(row.priorityCount) })),
          total: Number(totalRow?.total ?? 0),
          limit: notesFilterDto.limit,
          offset: notesFilterDto.offset
      };
  }

  /**
   * Réception des bons par l'utilisateur connecté (receivedBy = lui, receivedAt = maintenant).
   * 404 si un des bons n'existe pas (aucun bon n'est alors modifié).
   */
  async receiveDeliveryNote(receiveDeliveryDto: ReceiveDeliveryDto, userId: number){

      const pendingId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_NOTE_STATUS, DELIVERY_NOTE_STATUS_CODE.PENDING);
      const receivedId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_NOTE_STATUS, DELIVERY_NOTE_STATUS_CODE.RECEIVED);

      return await this.datasource.transaction(async (manager) => {
          const ids = receiveDeliveryDto.deliveryNoteIds;
          const notes = await manager.find(DeliveryNote, { where: { id: In(ids) } });
          const missing = ids.filter((id) => !notes.some((note) => note.id === id));
          if (missing.length) throw new NotFoundException(`Delivery notes not found: ${missing.join(', ')}`);

          const receivedAt = new Date();
          for (const note of notes) {
              note.isReceiced = true;
              note.receivedAt = receivedAt;
              note.receivedBy = userId;
              // Un bon encore en attente passe à « reçu » ; un bon déjà planifié ou livré garde son statut
              if (note.status === pendingId) note.status = receivedId;
          }
          const saved = await manager.save(DeliveryNote, notes);
          return { data: saved, total: saved.length };
      });
  }

  /** startDate / endDate (jours inclus) convertis en bornes UTC du fuseau de l'application. */
  private async applyDateRange(query: ReturnType<Repository<DeliveryNote>['createQueryBuilder']>, startDate?: string, endDate?: string) {
      if (!startDate && !endDate) return;
      const timezone = await this.timezoneService.getTimezone();
      if (startDate) query.andWhere('n.deliveryDate >= :rangeStart', { rangeStart: getDayRange(timezone, startDate).start });
      if (endDate) query.andWhere('n.deliveryDate < :rangeEnd', { rangeEnd: getDayRange(timezone, endDate).end });
  }

  //   ------------------------ Synchronisation EBP ------------------------------

  @Cron('*/2 * * * *')
  // manual : lancée par POST sync/run, même si la synchro automatique est arrêtée
  async sync(manual = false){
      if ((!this.enabled && !manual) || this.running) return;
      this.running = true;

      try {
        this.lastRunAt = new Date();
        this.lastError = null;
        this.synced = 0;
        this.skipped = 0;
        const lastUpdate = await this.deliveryNoteRepository
            .createQueryBuilder('n')
            .select('MAX(n.ebpUpdatedAt)', 'max')
            .getRawOne();

        const since = lastUpdate?.max ? new Date(lastUpdate.max) : new Date(0);

        // Alias = propriétés de l'entité DeliveryNote (les anciens alias "number" / "date" n'existaient pas)
        const sql_get_notes = `SELECT TOP 1000
                                sd.Id AS ebpId,
                                sd.DocumentNumber AS documentNumber,
                                sd.CustomerId AS customerCode,
                                sd.DocumentDate AS documentDate,
                                sd.DocumentType AS documentType,
                                sd.sysModifiedDate AS ebpUpdatedAt,
                                sd.DeliveryDate AS deliveryDate,
                                sd.DeliveryState AS deliveryState,
                                sd.DeliveryAddress_Address1 AS deliveryAddress1,
                                sd.DeliveryAddress_Address2 AS deliveryAddress2,
                                sd.DeliveryAddress_Address3 AS deliveryAddress3,
                                sd.DeliveryAddress_Address4 AS deliveryAddress4,
                                sd.DeliveryAddress_ZipCode AS deliveryZipCode,
                                sd.DeliveryAddress_City AS deliveryCity,
                                sd.DeliveryAddress_Latitude AS deliveryLatitude,
                                sd.DeliveryAddress_Longitude AS deliveryLongitude,
                                sd.DeliveryContact_FirstName AS deliveryContactFirstName,
                                sd.DeliveryContact_Name AS deliveryContactName,
                                sd.DeliveryContact_Phone AS deliveryContactPhone,
                                sd.DeliveryContact_CellPhone AS deliveryContactCellPhone
                                FROM SaleDocument sd
                                WHERE sd.DocumentType = 2
                                AND sd.sysModifiedDate >= @0
                                ORDER BY sd.sysModifiedDate ASC`;

        const notes = await this.ebpService.query(sql_get_notes, [since]);

        if (!notes.length) return;

        const notesIds = notes.map((note) => note.ebpId);
        const notesIds_params_index = notesIds.map((noteId, index) => `@${index}`).join(',');
        const slq_get_lines = `SELECT
                                sdl.Id AS ebpId,
                                sdl.DocumentId AS documentId,
                                sdl.ItemId AS productId,
                                sdl.LineType AS lineType,
                                sdl.RealQuantity AS quantity
                                FROM SaleDocumentLine sdl
                                WHERE sdl.DocumentId IN (${notesIds_params_index})
        `;
        const lines = await this.ebpService.query(slq_get_lines, notesIds);

        const itemIds = [...new Set(lines.map((l) => l.productId).filter(Boolean))];

        let items: any[] = [];
        if (itemIds?.length > 0) {

              const itemIds_params_index = itemIds.map((item, index) => `@${index}`).join(",");

             const sql_get_items = `
              SELECT
              i.Id AS ebpId,
              i.Height AS height,
              i.Width AS width,
              i.Length AS length,
              i.Volume AS volume,
              i.VolumeUnitId AS volumeUnitId,
              i.Weight AS weight,
              i.NetWeight AS netWeight,
              i.Caption AS name
              FROM Item i
              WHERE i.Id IN (${itemIds_params_index})
            `;

            items = await this.ebpService.query(sql_get_items, itemIds);
        }

        // Client de chaque bon : Customer.ebpId = code client EBP (import des clients). Un bon dont le client
        // n'est pas encore importé est ignoré (customer_id obligatoire) et repris à la synchro suivante.
        const customerCodes = [...new Set(notes.map((note) => note.customerCode).filter(Boolean))];
        const customers = customerCodes.length
            ? await this.datasource.getRepository(Customer).find({ where: { ebpId: In(customerCodes) } })
            : [];
        const customerByCode = new Map(customers.map((customer) => [customer.ebpId, customer]));

        // Poids et volume du bon : somme des quantités × poids / volume des articles (contrôle de capacité des missions)
        const itemByEbpId = new Map(items.map((item) => [item.ebpId, item]));
        const totals = new Map<string, { weight: number; volume: number; netWeight: number }>();
        for (const line of lines) {
            const item = itemByEbpId.get(line.productId);
            const quantity = Number(line.quantity) || 0;
            const total = totals.get(line.documentId) ?? { weight: 0, volume: 0, netWeight: 0 };
            total.weight += quantity * (Number(item?.weight) || 0);
            total.volume += quantity * (Number(item?.volume) || 0);
            total.netWeight += quantity * (Number(item?.netWeight) || 0);
            totals.set(line.documentId, total);
        }

        const skipped: string[] = [];
        const noteEntities = notes.flatMap((note) => {
            const customer = customerByCode.get(note.customerCode);
            if (!customer) {
                skipped.push(note.ebpId);
                return [];
            }
            const total = totals.get(note.ebpId);
            // Livraison saisie dans EBP en priorité ; adresse et coordonnées du client seulement si elles sont vides
            const ebpAddress = [note.deliveryAddress1, note.deliveryAddress2, note.deliveryAddress3, note.deliveryAddress4, note.deliveryZipCode, note.deliveryCity]
                .map((part) => (part == null ? '' : String(part).trim()))
                .filter(Boolean)
                .join(', ');
            // decimal SQL Server : chaîne ou nombre ; 0 = non renseigné dans EBP
            const latitude = Number(note.deliveryLatitude) || null;
            const longitude = Number(note.deliveryLongitude) || null;
            const hasEbpPosition = latitude !== null && longitude !== null;
            const contactName = [note.deliveryContactFirstName, note.deliveryContactName]
                .map((part) => (part == null ? '' : String(part).trim()))
                .filter(Boolean)
                .join(' ');
            const contactPhone = [note.deliveryContactPhone, note.deliveryContactCellPhone]
                .map((part) => (part == null ? '' : String(part).trim()))
                .find(Boolean);
            return [{
                ebpId: note.ebpId,
                documentNumber: note.documentNumber,
                documentDate: note.documentDate,
                documentType: note.documentType != null ? String(note.documentType) : undefined,
                ebpUpdatedAt: note.ebpUpdatedAt,
                customerId: customer.id,
                customerName: customer.name,
                // Date et adresse de livraison : à défaut d'information EBP, date du document et adresse du client
                deliveryDate: note.deliveryDate ?? note.documentDate,
                deliveryState: note.deliveryState != null ? String(note.deliveryState) : null,
                deliveryAddress: ebpAddress || customer.address,
                deliveryLatitude: hasEbpPosition ? latitude : customer.latitude,
                deliveryLongitude: hasEbpPosition ? longitude : customer.longitude,
                deliveryContact_Name: contactName || null,
                deliveryContact_Phone: contactPhone ?? null,
                totalWeight: total ? Math.round(total.weight * 1000) / 1000 : null,
                totalVolume: total ? Math.round(total.volume * 1000) / 1000 : null,
                totolNetWeight: total ? Math.round(total.netWeight * 1000) / 1000 : null,
            }];
        });
        const importedIds = new Set(noteEntities.map((note) => note.ebpId));
        // Statut et priorité d'un nouveau bon (l'upsert ne les contient pas : ceux d'un bon existant sont conservés)
        const pendingId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_NOTE_STATUS, DELIVERY_NOTE_STATUS_CODE.PENDING);
        const normalId = await this.referentialsService.getValueId(REFERENTIAL.DELIVERY_PRIORITY, PRIORITY_CODE.NORMAL);
        const noteUpdatedAt = new Map(notes.map((note) => [note.ebpId, note.ebpUpdatedAt]));

        await this.datasource.transaction(async (manager) => {

            if (noteEntities.length) {
              await manager.upsert(DeliveryNote, noteEntities, ['ebpId']);
              await manager.update(DeliveryNote, { ebpId: In([...importedIds]), status: IsNull() }, { status: pendingId });
              await manager.update(DeliveryNote, { ebpId: In([...importedIds]), priority: IsNull() }, { priority: normalId });
            }

            if (items.length) {
              await manager.upsert(Product, items, ['ebpId']);
            }

            const saved_notes = await manager.find(DeliveryNote,
              {
                where: { ebpId: In([...importedIds])},
                select: ['id', 'ebpId']
              }
            );
            const noteMap = new Map(saved_notes.map((sn) => [sn.ebpId, sn.id]));

            const saved_items = itemIds.length
              ? await manager.find(Product, { where: { ebpId: In(itemIds)}, select: ['id', 'ebpId'] })
              : [];

            const itemMap = new Map((saved_items.map((si) => [si.ebpId, si.id])));

            const lineEntities = lines
              .filter((line) => importedIds.has(line.documentId))
              .map((line) => ({
                ebpId: line.ebpId,
                ebpUpdatedAt: noteUpdatedAt.get(line.documentId),
                documentId: line.documentId,
                productId: line.productId ? itemMap.get(line.productId) ?? null : null,
                lineType: line.lineType,
                quantity: line.quantity,
                deliveryNoteId: noteMap.get(line.documentId)
            }));

            if (lineEntities.length) {
              await manager.upsert(DeliveryNoteLine, lineEntities, ['ebpId']);
            }
        })

        this.synced = noteEntities.length;
        this.skipped = skipped.length;
        this.logger.log(`${noteEntities.length} bons synchronisés, ${skipped.length} ignorés (client non importé)`);
      } catch (error) {
        this.lastError = (error as Error).message;
        this.logger.error('Synchro EBP échouée', (error as Error).stack);
      } finally {
        this.running = false;
      }
  }

  startSync(){
      this.enabled = true;
  }

  stopSync(){
    this.enabled = false;
  }

  syncStatus(){

    return{
      enabled: this.enabled,
      running: this.running,
      lastRunAt: this.lastRunAt,
      lastError: this.lastError,
      synced: this.synced,
      skipped: this.skipped
    };
  }
}
