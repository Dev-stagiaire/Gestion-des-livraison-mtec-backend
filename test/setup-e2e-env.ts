// Runs before every e2e test file, BEFORE AppModule is imported (AppModule reads process.env at import time).
// Redirects TypeORM to the dedicated test database and refuses to run against the development database.
import * as dotenv from 'dotenv';
import { resolve } from 'path';

dotenv.config({ path: resolve(__dirname, '../.env'), quiet: true });

const testDatabase = process.env.DATABASE_TEST;
const devDatabase = process.env.DATABASE || 'glivraison'; // same fallback as app.module.ts

if (!testDatabase) {
  throw new Error('E2E aborted: DATABASE_TEST is not set in .env (dedicated PostgreSQL test database).');
}
if (testDatabase === devDatabase) {
  throw new Error(`E2E aborted: DATABASE_TEST must differ from the development database "${devDatabase}".`);
}

process.env.DATABASE = testDatabase;
