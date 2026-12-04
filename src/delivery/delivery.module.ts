import { Module } from '@nestjs/common';
import { DeliveryService } from './delivery.service';
import { DeliveryController } from './delivery.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Delivery } from './entities/delivery.entity';
import { Generic } from '../generic/generic.service';
import { TimezoneService } from '../common/timezone.service';
import { Configuration } from '../common/entities/configuration.entity';
import { Mission } from '../mission/entities/mission.entity';
import { Driver } from '../drivers/entities/driver.entity';
import { Customer } from '../customer/entities/customer.entity';
import { DeliveryNote } from '../delivery-note/entities/delivery-note.entity';

@Module({
  imports:[
    TypeOrmModule.forFeature([Delivery, Configuration, Mission, Driver, Customer, DeliveryNote])
  ],
  controllers: [DeliveryController],
  providers: [DeliveryService, TimezoneService],
  exports: [TypeOrmModule]
})
export class DeliveryModule {}
