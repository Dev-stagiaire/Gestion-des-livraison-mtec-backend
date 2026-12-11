import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MailService } from './mail.service';
import { MissionMailService } from './mission-mail.service';
import { TimezoneService } from '../timezone.service';
import { Configuration } from '../entities/configuration.entity';
import { Notification } from '../entities/notification';
import { Mission } from '../../mission/entities/mission.entity';
import { MissionValidation } from '../../mission/entities/mission-validation.entity';
import { Delivery } from '../../delivery/entities/delivery.entity';
import { Incident } from '../../incident/entities/incident.entity';
import { User } from '../../user/entities/user.entity';

// Mails de suivi des missions et notifications (MissionService, DeliveryService, IncidentService)
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Notification,
      Mission,
      MissionValidation,
      Delivery,
      Incident,
      User,
      Configuration,
    ]),
  ],
  providers: [MissionMailService, MailService, TimezoneService],
  exports: [MissionMailService],
})
export class MissionMailModule {}
