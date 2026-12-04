import { Logger, Module } from '@nestjs/common';
import { CustomerService } from './customer.service';
import { CustomerController } from './customer.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Customer } from './entities/customer.entity';
import { Generic } from '../generic/generic.service';
import { EbpService } from '../ebp/ebp/ebp.service';
import { CommonService } from '../common/common.service';
import { Configuration } from '../common/entities/configuration.entity';
import { ExternalService } from '../common/entities/ExternalService.entity';

@Module({
  imports: [ TypeOrmModule.forFeature([Customer, Configuration, ExternalService])],
  controllers: [CustomerController],
  // EbpService reads its connection settings (EBP_HOST, EBP_PORT...) from the configuration table via CommonService.
  providers: [CustomerService, Generic, EbpService, CommonService, Logger],
  exports: [TypeOrmModule]
})
export class CustomerModule {}
