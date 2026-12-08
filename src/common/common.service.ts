import { ConflictException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Configuration } from './entities/configuration.entity';
import { ILike, Not, Repository } from 'typeorm';
import { ConfigurationDto } from './dto/configurationDto.dto';
import { CreateExternalServiceDto } from './dto/create-external-service.dto';
import { FilterConfigurationDto } from './dto/filter-configuration.dto';
import { CreateConfigurationDto } from './dto/create-configuration.dto';
import { UpdateConfigurationDto } from './dto/update-configuration.dto';
import { Generic } from '../generic/generic.service';
import { ExternalService } from './entities/ExternalService.entity';

// Paramètres lus par l'application : EbpService (connexion EBP) et TimezoneService
const SYSTEM_CONFIGS = ['EBP_HOST', 'EBP_PORT', 'EBP_USERNAME', 'EBP_PASSWORD', 'EBP_DATABASE', 'APP_TIMEZONE'];

@Injectable()
export class CommonService {

    constructor(

        @InjectRepository(Configuration)
        private readonly configRepository: Repository<Configuration>,

        @InjectRepository(ExternalService)
        private readonly externalServiceRepository: Repository<ExternalService>,

        private readonly generic: Generic,

        private logger: Logger
    ){}

    async findConfigById(id: number): Promise<Configuration | null>{

        const config = await this.configRepository.findOne({
          where: {id: id}
        });

        if (!config) throw new NotFoundException(`Configuration introuvable`);
        return config;
    }

    async findExternalServiceByName(name: string){

        const service = await this.externalServiceRepository.findOne({
            where: { name}
        });

        if (!service) throw new NotFoundException(`Service externe "${name}" introuvable`);

        return service;
    }

    async findExternalServiceConfigsById(id: number){

        const [configs, total] = await this.configRepository.findAndCount({
            where: { externalServiceId: id }
        });

        if (configs.length === 0) {
           this.logger.error(`No config defined for service ${id}`);
           throw new InternalServerErrorException('Service configuration error');
        }

        return{
            data: configs,
            total: total
        };
    }

    async findExternalServiceConfigsByName(name: string){

        const externalService = await this.findExternalServiceByName(name);
        if (!externalService) throw new NotFoundException(`External Service ${name} not found !`);
        const {data, total} = await this.findExternalServiceConfigsById(externalService.id);
        if (data.length <= 0) throw new InternalServerErrorException(`No configs defined for service ${name}`);
        return {
          data,
          total
        }
    }

    async getConfig(name: string): Promise<string>{
            
        const config = await this.configRepository.findOne({
            where: {name}
        });

        if (!config) throw new NotFoundException(`Paramètre ${name} introuvable en base`);
        return config.value;
    }

    async updateConfig(id: number, configDto: ConfigurationDto): Promise<Configuration>{

        let config = await this.findConfigById(id);
        if (!config) {
          throw new NotFoundException("Configuration introuvable"); 
        } 

        config = await this.generic.transfert(config, configDto);

        return await this.configRepository.save(config);
    }

    // ---------- Services externes ----------

    async findExternalServices(filterConfigurationDto: FilterConfigurationDto): Promise<{ data: ExternalService[], count: number }> {
        const term = filterConfigurationDto.search_term?.trim();
        const [data, count] = await this.externalServiceRepository.findAndCount({
            where: term ? { name: ILike(`%${term}%`) } : {},
            order: { name: 'ASC' },
            take: filterConfigurationDto.limit,
            skip: filterConfigurationDto.offset,
        });
        return { data, count };
    }

    async findExternalServiceById(id: number): Promise<ExternalService> {
        const service = await this.externalServiceRepository.findOne({
            where: { id }
        });

        if (!service) throw new NotFoundException('Service externe introuvable');
        return service;
    }

    // Les lignes supprimées gardent leur nom (contrainte unique en base) : on les compte aussi
    async createExternalService(createExternalServiceDto: CreateExternalServiceDto): Promise<ExternalService> {
        const service = new ExternalService();
        service.name = createExternalServiceDto.name.trim();
        const exists = await this.externalServiceRepository.findOne({
            where: { name: service.name },
            withDeleted: true,
        });
        if (exists) throw new ConflictException(`Le service « ${service.name} » existe déjà`);
        return await this.externalServiceRepository.save(service);
    }

    // ---------- Paramètres d'un service ----------

    async findConfigurations(externalServiceId: number, filterConfigurationDto: FilterConfigurationDto): Promise<{ data: Configuration[], count: number }> {
        await this.findExternalServiceById(externalServiceId);
        const term = filterConfigurationDto.search_term?.trim();
        const [data, count] = await this.configRepository.findAndCount({
            where: term ? { externalServiceId, name: ILike(`%${term}%`) } : { externalServiceId },
            order: { id: 'ASC' },
            take: filterConfigurationDto.limit,
            skip: filterConfigurationDto.offset,
        });
        return { data, count };
    }

    async createConfiguration(createConfigurationDto: CreateConfigurationDto): Promise<Configuration> {
        const service = await this.findExternalServiceById(createConfigurationDto.externalServiceId);
        const config = new Configuration();
        // L'entité a deux colonnes pour le service : external_service_id (@Column) et externalServiceId (relation, NOT NULL)
        config.externalServiceId = service.id;
        config.externalService = service;
        config.name = createConfigurationDto.name.trim();
        config.value = createConfigurationDto.value;
        await this.checkConfigUnique(config.name);
        return await this.configRepository.save(config);
    }

    async updateConfiguration(id: number, updateConfigurationDto: UpdateConfigurationDto): Promise<Configuration> {
        try {
            const config = await this.findConfigById(id) as Configuration;
            if (updateConfigurationDto.name !== undefined) config.name = updateConfigurationDto.name.trim();
            if (updateConfigurationDto.value !== undefined) config.value = updateConfigurationDto.value;
            await this.checkConfigUnique(config.name, id);
            const { externalService: _externalService, ...fields } = config;
            return await this.configRepository.save(fields);
        } catch (error) {
            this.logger.error(error);
            throw error;
        }
    }

    // Paramètre lu par l'application (EbpService, TimezoneService) : suppression interdite
    async removeConfiguration(id: number): Promise<boolean> {
        const config = await this.findConfigById(id) as Configuration;
        if (SYSTEM_CONFIGS.includes(config.name)) {
            throw new ConflictException(`Le paramètre ${config.name} est utilisé par l'application`);
        }
        await this.configRepository.update(id, { is_deleted: true });
        await this.configRepository.softDelete(id);
        return true;
    }

    // Refusé tant que le service a des paramètres (ils seraient orphelins)
    async removeExternalService(id: number): Promise<boolean> {
        const service = await this.findExternalServiceById(id);
        const configs = await this.configRepository.count({ where: { externalServiceId: id } });
        if (configs > 0) {
            throw new ConflictException('Ce service a encore des paramètres');
        }
        service.is_deleted = true;
        await this.externalServiceRepository.save(service);
        await this.externalServiceRepository.softDelete(id);
        return true;
    }

    // getConfig() cherche un paramètre par son seul nom : le nom doit être unique, tous services confondus
    private async checkConfigUnique(name: string, exceptId?: number) {
        const except = exceptId ? { id: Not(exceptId) } : {};
        const exists = await this.configRepository.findOne({
            where: { ...except, name },
        });
        if (exists) throw new ConflictException(`Le paramètre ${name} existe déjà`);
    }
}
