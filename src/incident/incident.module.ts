import { Module } from '@nestjs/common';
import { IncidentService } from './incident.service';
import { IncidentController } from './incident.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Incident } from './entities/incident.entity';
import { Generic } from '../generic/generic.service';
import { IncidentAttachement } from './entities/incident-attachement.entity';
import { Delivery } from '../delivery/entities/delivery.entity';
import { Configuration } from '../common/entities/configuration.entity';
import { TimezoneService } from '../common/timezone.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Incident, IncidentAttachement, Delivery, Configuration])
  ],
  controllers: [IncidentController],
  providers: [IncidentService, TimezoneService],
})
export class IncidentModule {}
