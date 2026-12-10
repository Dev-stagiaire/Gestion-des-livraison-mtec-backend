import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository } from 'typeorm';
import { Establishment } from './entities/establishment.entity';
import { CreateEstablishmentDto } from './dto/create-establishment.dto';
import { UpdateEstablishmentDto } from './dto/update-establishment.dto';
import { FilterEstablishmentDto } from './dto/filter-establishment.dto';
import { ImportEstablishmentRowDto } from './dto/import-establishments-csv.dto';
import { Generic } from '../generic/generic.service';
import { CsvImportResult, saveCsvRows } from '../common/utils/import-csv';

@Injectable()
export class EstablishmentService {

  constructor(
      @InjectRepository(Establishment)
      private readonly establishmentRepository: Repository<Establishment>,

      private readonly generic: Generic,
  ){}

  async create(createEstablishmentDto: CreateEstablishmentDto) {
      const saved = await this.establishmentRepository.save(createEstablishmentDto);
      return await this.findOne(saved.id);
  }

  async filterEstablishments(filterEstablishmentDto: FilterEstablishmentDto) {

      const searchTerm = filterEstablishmentDto?.searchTerm?.trim();
      const limit = filterEstablishmentDto.limit;
      const offset = filterEstablishmentDto.offset;

      const baseQuery = this.establishmentRepository.createQueryBuilder('h');

      if (searchTerm) {
          // % et _ saisis par l'utilisateur sont cherchés tels quels
          const escapedTerm = searchTerm.replace(/[\\%_]/g, '\\$&');
          baseQuery
            .andWhere(
              new Brackets((query) => {

                  query.orWhere('h.name ILIKE :searchTerm')
                    .orWhere('h.address ILIKE :searchTerm')
              }),
              { searchTerm: `%${escapedTerm}%`}
            )
      }

      // Ordre stable : sans ORDER BY, une page peut répéter ou sauter des établissements
      const [data, total] = await baseQuery
                        .orderBy('h.id', 'ASC')
                        .skip(offset)
                        .take(limit)
                        .getManyAndCount();

      return {
        data: data,
        total: total,
        limit,
        offset
      }
  }

  async findOne(id: number) {
      const establishment = await this.establishmentRepository.findOneBy({ id });

      if (!establishment) {
          throw new NotFoundException(`Establishment ${id} not found`);
      }

      return establishment;
  }

  async update(id: number, updateEstablishmentDto: UpdateEstablishmentDto) {
      let establishment = await this.findOne(id);

      establishment = this.generic.transfert(establishment, updateEstablishmentDto);
      await this.establishmentRepository.save(establishment);
      return await this.findOne(id);
  }

  /** Soft delete */
  async remove(id: number): Promise<void> {
      await this.findOne(id);
      await this.establishmentRepository.softDelete(id);
  }

  /**
   * Import des lignes d'un CSV : une ligne avec id met à jour cet établissement, sans id crée un établissement.
   * Lignes invalides ou id inconnu : signalés avec leur numéro de ligne sans bloquer les autres lignes.
   */
  // rows : lignes du fichier lues par importCsv (common/utils/import-csv.ts), enregistrées par saveCsvRows
  async importFromCsv(rows: object[]): Promise<CsvImportResult> {
      return await saveCsvRows(rows, ImportEstablishmentRowDto, async ({ id, ...data }) => {
          if (id !== undefined) {
              await this.update(id, data);
              return 'updated';
          }
          await this.create(data);
          return 'added';
      });
  }
}
