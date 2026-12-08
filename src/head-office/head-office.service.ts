import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository } from 'typeorm';
import { HeadOffice } from './entities/head-office.entity';
import { CreateHeadOfficeDto } from './dto/create-head-office.dto';
import { UpdateHeadOfficeDto } from './dto/update-head-office.dto';
import { FilterHeadOfficeDto } from './dto/filter-head-office.dto';
import { ImportHeadOfficeRowDto } from './dto/import-head-offices-csv.dto';
import { Generic } from '../generic/generic.service';
import { CsvImportResult, saveCsvRows } from '../common/utils/import-csv';

@Injectable()
export class HeadOfficeService {

  constructor(
      @InjectRepository(HeadOffice)
      private readonly headOfficeRepository: Repository<HeadOffice>,

      private readonly generic: Generic,
  ){}

  async create(createHeadOfficeDto: CreateHeadOfficeDto) {
      const saved = await this.headOfficeRepository.save(createHeadOfficeDto);
      return await this.findOne(saved.id);
  }

  async filterHeadOffices(filterHeadOfficeDto: FilterHeadOfficeDto) {

      const searchTerm = filterHeadOfficeDto?.searchTerm?.trim();
      const limit = filterHeadOfficeDto.limit;
      const offset = filterHeadOfficeDto.offset;

      const baseQuery = this.headOfficeRepository.createQueryBuilder('h');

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

      // Ordre stable : sans ORDER BY, une page peut répéter ou sauter des sièges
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
      const headOffice = await this.headOfficeRepository.findOneBy({ id });

      if (!headOffice) {
          throw new NotFoundException(`Head office ${id} not found`);
      }

      return headOffice;
  }

  async update(id: number, updateHeadOfficeDto: UpdateHeadOfficeDto) {
      let headOffice = await this.findOne(id);

      headOffice = this.generic.transfert(headOffice, updateHeadOfficeDto);
      await this.headOfficeRepository.save(headOffice);
      return await this.findOne(id);
  }

  /** Soft delete */
  async remove(id: number): Promise<void> {
      await this.findOne(id);
      await this.headOfficeRepository.softDelete(id);
  }

  /**
   * Import des lignes d'un CSV : une ligne avec id met à jour ce siège, sans id crée un siège.
   * Lignes invalides ou id inconnu : signalés avec leur numéro de ligne sans bloquer les autres lignes.
   */
  // rows : lignes du fichier lues par importCsv (common/utils/import-csv.ts), enregistrées par saveCsvRows
  async importFromCsv(rows: object[]): Promise<CsvImportResult> {
      return await saveCsvRows(rows, ImportHeadOfficeRowDto, async ({ id, ...data }) => {
          if (id !== undefined) {
              await this.update(id, data);
              return 'updated';
          }
          await this.create(data);
          return 'added';
      });
  }
}
