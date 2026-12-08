import { DataSource, DataSourceOptions } from 'typeorm';
import { SeederOptions } from 'typeorm-extension';

const options: DataSourceOptions & SeederOptions = ({
  type: 'postgres',
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  username: process.env.DB_USERNAME || 'postgres',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DATABASE || 'glivraison',
  // Toutes les entités (src/ en ts-node, dist/ une fois buildé) : une liste à la main casse dès qu'une relation
  // pointe vers une entité absente (ex. User#driver). Pas de synchronize : le schéma n'est pas modifié.
  entities: [__dirname + '/../**/*.entity.{ts,js}'],
  seeds: [
    'src/database/seeds/*.seed.ts',
  ],
});

export const AppDataSource = new DataSource(options);