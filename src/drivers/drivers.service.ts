import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateDriverDto } from './dto/create-driver.dto';
import { UpdateDriverDto } from './dto/update-driver.dto';
import { FilterDriverDto } from './dto/filter-driver.dto';
import { Brackets, Not, Repository } from 'typeorm';
import { Driver } from './entities/driver.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { Generic } from '../generic/generic.service';
import { User } from '../user/entities/user.entity';
import { ReferentialsService } from '../referentials/referentials.service';
import { REFERENTIAL } from '../referentials/referential-codes.const';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ImportDriverRowDto } from './dto/import-drivers-csv.dto';

/** Same shape as the frontend ImportResult. line = line in the CSV file (header = line 1). */
export interface DriverCsvImportResult {
  added: number;
  updated: number;
  errors: { line: number; messages: string[] }[];
}

@Injectable()
export class DriversService {

  constructor(
      @InjectRepository(Driver)
      private readonly driverRepository: Repository<Driver>,

      @InjectRepository(User)
      private readonly userRepository: Repository<User>,

      private readonly generic: Generic,

      private readonly referentialsService: ReferentialsService,
  ){}

  /** Statuts d'un chauffeur : valeurs du référentiel DRIVER_STATUS. */
  getStatuses() {
      return this.referentialsService.findValuesByCode(REFERENTIAL.DRIVER_STATUS);
  }

  async create(createDriverDto: CreateDriverDto) {
      await this.referentialsService.assertValue(REFERENTIAL.DRIVER_STATUS, createDriverDto.statusId, 'statusId');
      await this.assertUserAvailable(createDriverDto.userId);
      await this.assertMatriculeAvailable(createDriverDto.matricule);

      const saved = await this.driverRepository.save(createDriverDto);
      return await this.findOne(saved.id);
  }

  async filterDrivers(filterDriverDto: FilterDriverDto) {

      const searchTerm = filterDriverDto?.searchTerm?.trim();
      const status = filterDriverDto?.status;
      const limit = filterDriverDto.limit;
      const offset = filterDriverDto.offset;

      const baseQuery = this.driverRepository
            .createQueryBuilder('d')
            .leftJoinAndSelect('d.user', 'u');

      if (searchTerm) {
          // % et _ saisis par l'utilisateur sont cherchés tels quels
          const escapedTerm = searchTerm.replace(/[\\%_]/g, '\\$&');
          baseQuery
            .andWhere(
              new Brackets((query) => {

                  query.orWhere('d.name ILIKE :searchTerm')
                    .orWhere('d.matricule ILIKE :searchTerm')
                    .orWhere('d.phone ILIKE :searchTerm')
              }),
              { searchTerm: `%${escapedTerm}%`}
            )
      }

      if (status) {
          baseQuery
            .andWhere('d.statusId = :status', {status})
      }

      // Ordre stable : sans ORDER BY, une page peut répéter ou sauter des chauffeurs
      const [data, total] = await baseQuery
                        .orderBy('d.id', 'ASC')
                        .skip(offset)
                        .take(limit)
                        .getManyAndCount();

      return {

        data: data.map((driver) => this.withoutSecrets(driver)),
        total: total,
        limit,
        offset
      }
  }

  async findOne(id: number) {
      const driver = await this.driverRepository.findOne({
        where: { id: id},
        relations: { user: true },
      });

      if (!driver) {
          throw new NotFoundException(`Driver ${id} not found`);
      }

      return this.withoutSecrets(driver);
  }

  async update(id: number, updateDriverDto: UpdateDriverDto) {
      // Chargé sans la relation user : sinon l'objet user chargé l'emporte sur un nouveau userId
      let driver = await this.driverRepository.findOneBy({ id });
      if (!driver) {
          throw new NotFoundException(`Driver ${id} not found`);
      }

      await this.referentialsService.assertValue(REFERENTIAL.DRIVER_STATUS, updateDriverDto.statusId, 'statusId');
      if (updateDriverDto.userId !== undefined && updateDriverDto.userId !== driver.userId) {
          await this.assertUserAvailable(updateDriverDto.userId);
      }
      if (updateDriverDto.matricule !== undefined && updateDriverDto.matricule !== driver.matricule) {
          await this.assertMatriculeAvailable(updateDriverDto.matricule, id);
      }

      driver = this.generic.transfert(driver, updateDriverDto);
      await this.driverRepository.save(driver);
      return await this.findOne(id);
  }

  /** Soft delete : les missions gardent leur référence au chauffeur. */
  async remove(id: number): Promise<void> {
      await this.findOne(id);
      await this.driverRepository.softDelete(id);
  }

  /**
   * Import des lignes d'un CSV : une ligne avec id met à jour ce chauffeur, sans id crée un chauffeur.
   * Le chauffeur est rattaché au compte utilisateur existant de l'e-mail de la ligne (aucun compte créé).
   * Lignes invalides, id inconnu, compte introuvable ou déjà chauffeur, matricule en double : signalés avec
   * leur numéro de ligne sans bloquer les autres lignes.
   */
  async importFromCsv(rows: Record<string, unknown>[]): Promise<DriverCsvImportResult> {
      const result: DriverCsvImportResult = { added: 0, updated: 0, errors: [] };

      for (const [index, raw] of rows.entries()) {
          const line = index + 2;
          const row = plainToInstance(ImportDriverRowDto, this.cleanCsvRow(raw));
          const validationErrors = await validate(row, { whitelist: true });
          if (validationErrors.length) {
              result.errors.push({
                  line,
                  messages: validationErrors.flatMap((error) => Object.values(error.constraints ?? {})),
              });
              continue;
          }

          const user = await this.userRepository.findOne({ where: { email: row.email } });
          if (!user) {
              result.errors.push({ line, messages: [`No user account with email ${row.email}`] });
              continue;
          }

          const { id, email, ...fields } = row;
          const data: CreateDriverDto = { ...fields, userId: user.id };
          try {
              if (id !== undefined) {
                  await this.update(id, data);
                  result.updated++;
              } else {
                  await this.create(data);
                  result.added++;
              }
          } catch (error) {
              if (error instanceof NotFoundException || error instanceof ConflictException || error instanceof BadRequestException) {
                  result.errors.push({ line, messages: [error.message] });
                  continue;
              }
              throw error;
          }
      }

      return result;
  }

  private async assertUserAvailable(userId: number): Promise<void> {
      const user = await this.userRepository.findOne({ where: { id: userId } });
      if (!user) {
          throw new NotFoundException(`User ${userId} not found`);
      }
      // withDeleted : la contrainte unique sur user_id s'applique aussi aux chauffeurs supprimés
      const driver = await this.driverRepository.findOne({ where: { userId }, withDeleted: true });
      if (driver) {
          throw new ConflictException(`User ${userId} is already linked to a driver`);
      }
  }

  private async assertMatriculeAvailable(matricule: string, exceptId?: number): Promise<void> {
      const driver = await this.driverRepository.findOne({
          where: exceptId ? { matricule, id: Not(exceptId) } : { matricule },
      });
      if (driver) {
          throw new ConflictException(`A driver with matricule ${matricule} already exists`);
      }
  }

  /** Trims text cells and drops empty ones, so that an empty optional cell is "not provided". */
  private cleanCsvRow(raw: Record<string, unknown>): Record<string, unknown> {
      const row: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(raw ?? {})) {
          const cleaned = typeof value === 'string' ? value.trim() : value;
          if (cleaned === '' || cleaned === null || cleaned === undefined) continue;
          row[key.trim()] = cleaned;
      }
      return row;
  }

  /** Le mot de passe (hash) et l'OTP du compte ne sortent jamais de l'API. */
  private withoutSecrets(driver: Driver): Driver {
      if (driver.user) {
          const { password, otp_token, ...user } = driver.user;
          driver.user = user as User;
      }
      return driver;
  }
}
