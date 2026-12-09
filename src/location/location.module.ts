import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { LocationService } from './location.service';
import { LocationController } from './location.controller';

@Module({
  // HttpModule : appel du service M-Tec (même délai que l'import des véhicules)
  imports: [HttpModule.register({ timeout: 5000, maxRedirects: 5 })],
  controllers: [LocationController],
  providers: [LocationService],
  // Compteur kilométrique au départ et au retour des missions (MissionService)
  exports: [LocationService],
})
export class LocationModule {}
