import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HeadOfficeService } from './head-office.service';
import { HeadOfficeController } from './head-office.controller';
import { HeadOffice } from './entities/head-office.entity';
import { Generic } from '../generic/generic.service';

@Module({
  imports: [TypeOrmModule.forFeature([HeadOffice])],
  controllers: [HeadOfficeController],
  providers: [HeadOfficeService, Generic],
  exports: [TypeOrmModule]
})
export class HeadOfficeModule {}
