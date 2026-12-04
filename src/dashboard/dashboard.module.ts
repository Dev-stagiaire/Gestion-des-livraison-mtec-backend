import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DashboardService } from './dashboard.service';
import { DashboardController } from './dashboard.controller';
import { TimezoneService } from '../common/timezone.service';
import { Configuration } from '../common/entities/configuration.entity';

@Module({
  imports:[
    TypeOrmModule.forFeature([Configuration])
  ],
  controllers: [DashboardController],
  providers: [DashboardService, TimezoneService],
})
export class DashboardModule {}
