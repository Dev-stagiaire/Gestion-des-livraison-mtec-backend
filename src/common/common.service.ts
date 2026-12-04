import { Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Configuration } from './entities/configuration.entity';
import { Repository } from 'typeorm';
import { ConfigurationDto } from './dto/configurationDto.dto';
import { Generic } from '../generic/generic.service';
import { ExternalService } from './entities/ExternalService.entity';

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
}
