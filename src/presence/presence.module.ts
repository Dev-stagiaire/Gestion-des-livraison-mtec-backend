import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../user/entities/user.entity';
import { PresenceController } from './presence.controller';
import { PresenceGateway } from './presence.gateway';
import { PresenceService } from './presence.service';
import { InMemoryPresenceStore, PRESENCE_STORE } from './presence.store';

// JwtService : JwtModule global (AuthModule)
@Module({
  imports: [TypeOrmModule.forFeature([User])],
  controllers: [PresenceController],
  providers: [
    PresenceService,
    PresenceGateway,
    { provide: PRESENCE_STORE, useClass: InMemoryPresenceStore },
  ],
})
export class PresenceModule {}
