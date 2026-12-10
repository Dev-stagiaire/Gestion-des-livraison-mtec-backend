import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Mission } from '../mission/entities/mission.entity';
import { MissionValidation } from '../mission/entities/mission-validation.entity';
import { MissionValidationController } from './mission-validation.controller';
import { MissionValidationService } from './mission-validation.service';

// Entités de la ressource mission (aucune entité propre)
@Module({
  imports: [TypeOrmModule.forFeature([Mission, MissionValidation])],
  controllers: [MissionValidationController],
  providers: [MissionValidationService],
})
export class MissionValidationModule {}
