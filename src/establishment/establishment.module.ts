import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EstablishmentService } from './establishment.service';
import { EstablishmentController } from './establishment.controller';
import { Establishment } from './entities/establishment.entity';
import { Generic } from '../generic/generic.service';

@Module({
  imports: [TypeOrmModule.forFeature([Establishment])],
  controllers: [EstablishmentController],
  providers: [EstablishmentService, Generic],
  exports: [TypeOrmModule]
})
export class EstablishmentModule {}
