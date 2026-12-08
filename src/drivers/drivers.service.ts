import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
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
import { ImportDriverRowDto } from './dto/import-drivers-csv.dto';
import { CsvImportResult, saveCsvRows } from '../common/utils/import-csv';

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
  // rows : lignes du fichier lues par importCsv (common/utils/import-csv.ts), enregistrées par saveCsvRows
  async importFromCsv(rows: object[]): Promise<CsvImportResult> {
      return await saveCsvRows(rows, ImportDriverRowDto, async ({ id, email, ...fields }) => {
          const user = await this.userRepository.findOne({ where: { email } });
          if (!user) throw new NotFoundException(`No user account with email ${email}`);

          const data: CreateDriverDto = { ...fields, userId: user.id };
          if (id !== undefined) {
              await this.update(id, data);
              return 'updated';
          }
          await this.create(data);
          return 'added';
      });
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

  /** Le mot de passe (hash) et l'OTP du compte ne sortent jamais de l'API. */
  private withoutSecrets(driver: Driver): Driver {
      if (driver.user) {
          const { password, otp_token, ...user } = driver.user;
          driver.user = user as User;
      }
      return driver;
  }
}
