import { Module } from '@nestjs/common';
import { MissionService } from './mission.service';
import { MissionController } from './mission.controller';
import { Generic } from '../generic/generic.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Mission } from './entities/mission.entity';
import { MissionValidation } from './entities/mission-validation.entity';
import { Delivery } from '../delivery/entities/delivery.entity';
import { TimezoneService } from '../common/timezone.service';
import { Configuration } from '../common/entities/configuration.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Mission, MissionValidation, Delivery, Configuration])],
  controllers: [MissionController],
  providers: [MissionService, Generic, TimezoneService],
  exports: [TypeOrmModule]
})
export class MissionModule {}
