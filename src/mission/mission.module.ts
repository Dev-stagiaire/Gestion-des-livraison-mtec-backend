import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { Route } from './entities/route.entity';
import { MissionService } from './mission.service';
import { MissionController } from './mission.controller';
import { Generic } from '../generic/generic.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Mission } from './entities/mission.entity';
import { MissionValidation } from './entities/mission-validation.entity';
import { Delivery } from '../delivery/entities/delivery.entity';
import { TimezoneService } from '../common/timezone.service';
import { Configuration } from '../common/entities/configuration.entity';
import { AuthModule } from '../auth/auth.module';
import { DeliveryService } from '../delivery/delivery.service';
import { EventsModule } from '../events/events.module';
import { Driver } from '../drivers/entities/driver.entity';
import { Customer } from '../customer/entities/customer.entity';
import { DeliveryNote } from '../delivery-note/entities/delivery-note.entity';
import { ScopeService } from '../auth/access/scope.service';
import { MissionMailModule } from '../common/mail/mission-mail.module';
import { ReferentialsService } from '../referentials/referentials.service';
import { IncidentAttachement } from '../incident/entities/incident-attachement.entity';
import { User } from '../user/entities/user.entity';
import { LocationModule } from '../location/location.module';

@Module({
  // Driver, Customer, DeliveryNote : dépôts de DeliveryService (livraisons créées avec la mission)
  // AuthModule : ScopeService (visibilité des missions selon le profil du compte connecté)
  // HttpModule, Route : itinéraires calculés par DeliveryService.create (service routing)
  imports: [TypeOrmModule.forFeature([User, Mission, MissionValidation, Delivery, Configuration, Driver, Customer, DeliveryNote, Route, IncidentAttachement]),
  // EventsModule : EventsService, requis par DeliveryService (déclaré aussi dans ce module)
  AuthModule, HttpModule.register({ timeout: 5000 }), LocationModule, EventsModule, MissionMailModule],
  controllers: [MissionController],
  providers: [MissionService, Generic, TimezoneService, DeliveryService, ScopeService, ReferentialsService, DeliveryService],
  exports: [TypeOrmModule]
})
export class MissionModule {}
