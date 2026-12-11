import { Injectable, InternalServerErrorException, Logger, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { CreateVehicleDto } from './dto/create-vehicle.dto';
import { UpdateVehicleDto } from './dto/update-vehicle.dto';
import { catchError, firstValueFrom, Observable } from 'rxjs';
import { Vehicle } from './entities/vehicule.entity';
import { AxiosError } from 'axios';
import { Brackets, FindOptionsRelations, MoreThan, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Generic } from '../generic/generic.service';
import { QueryDto } from '../common/dto/query.dto';
import { CommonService } from '../common/common.service';
import { FilterVehicleDto } from './dto/filter-vehicle.dto';
import { ReferentialsService } from '../referentials/referentials.service';
import { REFERENTIAL } from '../referentials/referential-codes.const';
import { CsvImportResult, saveCsvRows } from '../common/utils/import-csv';
import { ImportVehicleRowDto } from './dto/import-vehicles-csv.dto';
import { off } from 'process';

@Injectable()
export class VehicleService {

  constructor(
    private readonly httpService: HttpService,

    @InjectRepository(Vehicle)
    private readonly vehicleRepository: Repository<Vehicle>,

    private readonly generic: Generic,

    private readonly commonService: CommonService,

    private readonly referentialsService: ReferentialsService,
  ) {}

  private logger = new Logger(VehicleService.name);

  /** Statuts d'un véhicule : valeurs du référentiel VEHICLE_STATUS. */
  getStatuses() {
    return this.referentialsService.findValuesByCode(REFERENTIAL.VEHICLE_STATUS);
  }

  /** Types de véhicule : valeurs du référentiel VEHICLE_TYPE. */
  getTypes() {
    return this.referentialsService.findValuesByCode(REFERENTIAL.VEHICLE_TYPE);
  }

  // 400 si statusId / typeId ne sont pas des valeurs de VEHICLE_STATUS / VEHICLE_TYPE
  private async assertReferentialValues(dto: { statusId?: number | null; typeId?: number | null }) {
    await this.referentialsService.assertValue(REFERENTIAL.VEHICLE_STATUS, dto.statusId, 'statusId');
    await this.referentialsService.assertValue(REFERENTIAL.VEHICLE_TYPE, dto.typeId, 'typeId');
  }

  async create(createVehicleDto: CreateVehicleDto) {
    await this.assertReferentialValues(createVehicleDto);
    if (createVehicleDto.plate_number) await this.assertPlateAvailable(createVehicleDto.plate_number);
    const saved = await this.vehicleRepository.save(this.vehicleRepository.create(createVehicleDto as Partial<Vehicle>));
    return await this.findOne(saved.id);
  }

  async getDataByExternalService(id: number): Promise<any> {

      const {data: configs, total} = await this.commonService.findExternalServiceConfigsById(id);

      const mtecParameters = [
        "MTEC_ENDPOINT",
        "MTEC_API",
        "MTEC_COMMAND",
        "MTEC_KEY"
      ]

      const endpoint = configs.find((config) => config.name === 'MTEC_ENDPOINT')?.value;

      if (!endpoint) {
        this.logger.error('Config MTEC_ENDPOINT manquante');
        throw new InternalServerErrorException('Service configuration error');
      }

       const api = configs.find((config) => config.name === 'MTEC_API')?.value;

      if (!api) {
        this.logger.error('Config MTEC_API manquante');
        throw new InternalServerErrorException('Service configuration error');
      }

      const key = configs.find((config) => config.name === 'MTEC_KEY')?.value;

      if (!key) {
        this.logger.error('Config MTEC_KEY manquante');
        throw new InternalServerErrorException('Service configuration error');
      }

       const command = configs.find((config) => config.name === 'MTEC_COMMAND')?.value;

      if (!command) {
        this.logger.error('Config MTEC_COMMAND manquante');
        throw new InternalServerErrorException('Service configuration error');
      }

      const ver = configs.find((config) => config.name === 'MTEC_VER')?.value;

      if (!ver) {
        this.logger.error('Config MTEC_VER manquante');
        throw new InternalServerErrorException('Service configuration error');
      }

      const response = await firstValueFrom(
          this.httpService.get(endpoint, 
            {
              params: {
                api: api,
                ver: ver,
                key: key,
                cmd: command,
              },
            }
          ).pipe(
            catchError((error: AxiosError) => {
              this.logger.error(error.message);
              throw 'An error happened!';
            })
          )
      );
      return response.data;
  }

  async parseData(externalServiceId: number): Promise<Vehicle[]>{

    const data  = await this.getDataByExternalService(externalServiceId);

    // Réponse attendue : la liste des véhicules (sinon mapToEntites échouerait en 500)
    if (!Array.isArray(data)) {
        throw new NotFoundException(`No vehicle returned by external service ${externalServiceId}`);
    }
    const vehicles = this.generic.mapToEntites(data, Vehicle);
    // Statut et type du service externe : ses ids ne sont pas des valeurs de nos référentiels
    return vehicles.map((vehicle) => Object.assign(vehicle, { statusId: undefined, typeId: undefined }));
  }

  /**
   * Véhicule déjà en base (même plaque) : mis à jour ; sinon créé (pas de doublon à chaque import).
   * L'id du service externe est ignoré : il ne correspond pas à nos véhicules.
   * Un véhicule refusé (409, 400, 404) est signalé avec sa position dans la liste et sauté ; les autres sont importés.
   * Sans plaque : signalé et sauté (rien pour le retrouver à l'import suivant ; plaque '' unique en base).
   */
  async saveVehicles(externalServiceId: number): Promise<{ added: number, updated: number, errors: { line: number, messages: string[] }[] }>{
      const vehicles = await this.parseData(externalServiceId);
      const result = { added: 0, updated: 0, errors: [] as { line: number, messages: string[] }[] };
      for (const [index, { id: _id, ...fields }] of vehicles.entries()) {
          // Champs absents (undefined, ex. statusId / typeId retirés par parseData) : la mise à jour ne les efface pas
          const vehicle = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<Vehicle>;
          vehicle.plate_number = typeof vehicle.plate_number === 'string' ? vehicle.plate_number.trim() : '';
          if (!vehicle.plate_number) {
              result.errors.push({ line: index + 1, messages: [`${vehicle.name ?? ''} : plate_number is missing`] });
              continue;
          }
          try {
              const existing = await this.vehicleRepository.findOne({ where: { plate_number: vehicle.plate_number } });
              if (existing) {
                  await this.update(existing.id, vehicle as UpdateVehicleDto);
                  result.updated++;
              } else {
                  await this.create(vehicle as CreateVehicleDto);
                  result.added++;
              }
          } catch (error) {
              if (error instanceof ConflictException || error instanceof BadRequestException || error instanceof NotFoundException) {
                  result.errors.push({ line: index + 1, messages: [`${vehicle.plate_number ?? vehicle.name ?? ''} : ${error.message}`] });
                  continue;
              }
              throw error;
          }
      }
      return result;
  }

  async filterVehicles(filterVehicleDto: FilterVehicleDto){
      
      const searchTerm = filterVehicleDto.searchTerm?.trim();
      const statusId = filterVehicleDto.statusId;
      const limit = filterVehicleDto.limit;
      const offset = filterVehicleDto.offset;

      const baseQuery = this.vehicleRepository.createQueryBuilder('v');

      if (searchTerm) {
          // OU entre les champs (des AND exigeaient le terme dans tous les champs à la fois) ; % et _ littéraux
          const escapedTerm = searchTerm.replace(/[\\%_]/g, '\\$&');
          baseQuery.andWhere(
              new Brackets((query) => {
                  query.where('v.name ILIKE :searchTerm')
                    .orWhere('v.immatriculation ILIKE :searchTerm')
                    .orWhere('v.marque ILIKE :searchTerm')
                    .orWhere('v.plate_number ILIKE :searchTerm')
              }),
              { searchTerm: `%${escapedTerm}%`}
          )
      }

      if (statusId) {

          baseQuery.andWhere('v.statusId = :statusId', {statusId})
      }

      const [data, total] = await baseQuery
                                          .orderBy('v.id', 'ASC')
                                          .take(limit)
                                          .skip(offset)
                                          .getManyAndCount();

      return{

        data: data,
        total: total,
        limit,
        offset
      }


  }

  async findOne(id: number) {
      const vehicle = await this.vehicleRepository.findOne({ where: {id: id} });
      if (!vehicle) throw new NotFoundException(`Vehicle ${id} not found`);
      return vehicle;
  }

  /**
   * Import CSV (rows : lignes du fichier lues par importCsv, common/utils/import-csv.ts), ligne par ligne :
   * avec un id ou une plaque déjà enregistrée → update, sinon → create. Une ligne invalide est signalée sans bloquer le fichier.
   */
  async importFromCsv(rows: object[]): Promise<CsvImportResult> {
      return await saveCsvRows(rows, ImportVehicleRowDto, async ({ id, ...data }) => {
          const existingId = id ?? (data.plate_number
              ? (await this.vehicleRepository.findOne({ where: { plate_number: data.plate_number } }))?.id
              : undefined);
          if (existingId !== undefined) {
              await this.update(existingId, data);
              return 'updated';
          }
          await this.create(data);
          return 'added';
      });
  }

  async update(id: number, updateVehicleDto: UpdateVehicleDto) {

      await this.assertReferentialValues(updateVehicleDto);
      let vehicle = await this.findOne(id);
      if (updateVehicleDto.plate_number && updateVehicleDto.plate_number !== vehicle.plate_number) {
          await this.assertPlateAvailable(updateVehicleDto.plate_number);
      }
      // transfert ne copie que les clés déjà présentes : Object.assign pour les colonnes encore vides
      vehicle = Object.assign(vehicle, updateVehicleDto);
      await this.vehicleRepository.save(vehicle);
      return await this.findOne(id);
  }

  /** Suppression douce : les missions gardent leur référence au véhicule. */
  async remove(id: number): Promise<void> {
      await this.findOne(id);
      await this.vehicleRepository.softDelete(id);
  }

  private async assertPlateAvailable(plate_number: string): Promise<void> {
      const existing = await this.vehicleRepository.findOne({ where: { plate_number }, withDeleted: true });
      if (existing) throw new ConflictException(`A vehicle with plate number ${plate_number} already exists`);
  }






}
