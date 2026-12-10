import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

// EventsService exporté : les modules qui émettent l'IMPORTENT (EventsModule), sans le redéclarer dans leurs
// providers, pour partager la même instance (le bus en mémoire).
@Module({
  imports: [AuthModule], // ScopeService
  controllers: [EventsController],
  providers: [EventsService],
  exports: [EventsService],
})
export class EventsModule {}
