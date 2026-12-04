import { Injectable, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ensureSystemReferentials, migrateLegacyReferentialColumns } from './referential-bootstrap';

/**
 * Au démarrage, avant que le serveur réponde : référentiels système présents, puis anciennes colonnes
 * recopiées dans les nouvelles (une seule fois, voir migrateLegacyReferentialColumns).
 */
@Injectable()
export class ReferentialBootstrapService implements OnModuleInit {

  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit() {
    await ensureSystemReferentials(this.dataSource);
    await migrateLegacyReferentialColumns(this.dataSource);
  }
}
