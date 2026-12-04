import { Logger, Module } from '@nestjs/common';
import { CommonService } from './common.service';
import { CommonController } from './common.controller';
import { Generic } from '../generic/generic.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Configuration } from './entities/configuration.entity';
import { ExternalService } from './entities/ExternalService.entity';
import { Customer } from '../customer/entities/customer.entity';
import { LocationsController } from './utils/locations/locations.controller';
import { LocationsService } from './utils/locations/locations.service';

@Module({
  imports: [TypeOrmModule.forFeature([Configuration, ExternalService, Customer])],
  providers: [CommonService, Generic, Logger, LocationsService],
  controllers: [CommonController, LocationsController]
})
export class CommonModule {}
