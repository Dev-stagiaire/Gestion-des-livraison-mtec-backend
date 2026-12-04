import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ReferentialsService } from './referentials.service';
import { ReferentialsController } from './referentials.controller';
import { Referential } from './entities/referential.entity';
import { ReferentialValues } from './entities/referential-values.entity';
import { Generic } from '../generic/generic.service';
import { ReferentialBootstrapService } from './referential-bootstrap.service';

// Global : statuts, priorités et types de tous les modules viennent des référentiels
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Referential, ReferentialValues])],
  controllers: [ReferentialsController],
  providers: [ReferentialsService, Generic, ReferentialBootstrapService],
  exports: [TypeOrmModule, ReferentialsService],
})
export class ReferentialsModule {}
