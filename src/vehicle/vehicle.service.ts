import { Injectable, InternalServerErrorException, Logger, NotFoundException, ConflictException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { CreateVehicleDto } from './dto/create-vehicle.dto';
import { UpdateVehicleDto } from './dto/update-vehicle.dto';
import { catchError, firstValueFrom, Observable } from 'rxjs';
import { Vehicle } from './entities/vehicule.entity';
import { AxiosError } from 'axios';
import { Brackets, FindOptionsRelations, MoreThan, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Generic } from '../generic/generic.service';
import { ParseDataDto } from './dto/parse-data.dto';
import { QueryDto } from '../common/dto/query.dto';
import { CommonService } from '../common/common.service';
import { FilterVehicleDto } from './dto/filter-vehicle.dto';
import { ReferentialsService } from '../referentials/referentials.service';
import { REFERENTIAL } from '../referentials/referential-codes.const';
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

      const response = await firstValueFrom(
          this.httpService.get(endpoint, 
            {
              params: {
                api: api,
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

  async parseData(externalServiceId: number, parseDataDto: ParseDataDto): Promise<Vehicle[]>{

    const filter = parseDataDto.customerEmail;
    const data  = await this.getDataByExternalService(externalServiceId);

    const item = data.find((item) => {
      return  item?.email === filter.trim();   
    });


    if (!item) {
        throw new NotFoundException(
            `Customer ${parseDataDto.customerEmail} not found`
        );
    }
    const vehicles = this.generic.mapToEntites(item.objects, Vehicle);
    // Statut et type du service externe : ses ids ne sont pas des valeurs de nos référentiels
    return vehicles.map((vehicle) => Object.assign(vehicle, { statusId: undefined, typeId: undefined }));
  }

  async saveVehicles(externalServiceId: number, parseDataDto: ParseDataDto): Promise<Vehicle[]>{
      const vehicles = await this.parseData(externalServiceId, parseDataDto);
      return await this.vehicleRepository.save(vehicles);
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
