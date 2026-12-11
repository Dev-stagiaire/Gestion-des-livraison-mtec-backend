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
import { AuthModule } from '../auth/auth.module';
import { EventsModule } from '../events/events.module';
import { MissionMailModule } from '../common/mail/mission-mail.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Incident, IncidentAttachement, Delivery, Configuration]),
    // ScopeService : visibilité des incidents selon le profil du compte connecté
    AuthModule,
    // EventsService : événements temps réel (incident créé, photo ajoutée)
    EventsModule,
    // Mails de suivi (incident signalé) et notifications
    MissionMailModule,
  ],
  controllers: [IncidentController],
  providers: [IncidentService, TimezoneService],
})
export class IncidentModule {}
