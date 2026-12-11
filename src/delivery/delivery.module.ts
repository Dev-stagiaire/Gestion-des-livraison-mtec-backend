import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { Route } from '../mission/entities/route.entity';
import { DeliveryService } from './delivery.service';
import { EventsModule } from '../events/events.module';
import { MissionMailModule } from '../common/mail/mission-mail.module';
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
import { AuthModule } from '../auth/auth.module';
import { IncidentAttachement } from '../incident/entities/incident-attachement.entity';

@Module({
  imports:[
    TypeOrmModule.forFeature([Delivery, Configuration, Mission, Driver, Customer, DeliveryNote, Route, IncidentAttachement]),
    // HttpModule : itinéraire le plus court (service routing, ROUTING_URL)
    HttpModule.register({ timeout: 5000 }),
    // ScopeService : visibilité des livraisons selon le profil du compte connecté
    AuthModule,
    // EventsService : événements temps réel (arrivée, clôture)
    EventsModule,
    // Mails de suivi (clôture de livraison) et notifications
    MissionMailModule,
  ],
  controllers: [DeliveryController],
  providers: [DeliveryService, TimezoneService],
  exports: [TypeOrmModule]
})
export class DeliveryModule {}
