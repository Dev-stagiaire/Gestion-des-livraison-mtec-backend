import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';
import { Notification } from '../common/entities/notification';
import { User } from '../user/entities/user.entity';
import { Delivery } from '../delivery/entities/delivery.entity';
import { AuthModule } from '../auth/auth.module';

@Module({
  // AuthModule : ScopeService (visibilité des livraisons)
  imports: [
    TypeOrmModule.forFeature([Notification, User, Delivery]),
    AuthModule,
  ],
  controllers: [NotificationController],
  providers: [NotificationService],
})
export class NotificationModule {}
