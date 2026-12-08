import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In, Like } from 'typeorm';
import { User } from '../src/user/entities/user.entity';
import { Vehicle } from '../src/vehicle/entities/vehicule.entity';
import { createApp } from './e2e-app';

// POST /vehicle/import/csv : fichier lu par importCsv (common/utils/import-csv.ts), lignes enregistrées par create / update
describe('POST /vehicle/import/csv (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let tag: string;
  let user: User;
  let token: string;

  // Fichier CSV (séparateur « ; ») : colonnes = toutes les clés des lignes
  const toCsv = (rows: Record<string, string>[]) => {
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    return [columns.join(';'), ...rows.map((row) => columns.map((column) => row[column] ?? '').join(';'))].join('\r\n');
  };
  const importCsv = (rows: Record<string, string>[], fileName = 'vehicles.csv') =>
    request(app.getHttpServer()).post('/vehicle/import/csv').set({ Authorization: `Bearer ${token}` })
      .attach('file', Buffer.from(toCsv(rows)), fileName);

  beforeAll(async () => {
    app = await createApp();
    db = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    tag = randomUUID().replace(/-/g, '').slice(0, 10);
    user = await db.getRepository(User).save({ first_name: 'Ops', email: `ops.${tag}@example.test`, phone: `ops-${tag}`, password: 'x', is_active: true });
    token = await app.get(JwtService).signAsync({ sub: user.id });
  });

  afterEach(async () => {
    await db.getRepository(Vehicle).delete({ name: Like(`%${tag}%`) });
    await db.getRepository(User).delete(user.id);
  });

  it('should create new vehicles, update by id or plate number, and report invalid rows with their line', async () => {
    const byId = await db.getRepository(Vehicle).save({ name: `Ancien ${tag}`, plate_number: `ID-${tag}` });
    const byPlate = await db.getRepository(Vehicle).save({ name: `Plaque ${tag}`, plate_number: `PL-${tag}` });

    const res = await importCsv([
      { name: `Nouveau ${tag}`, plate_number: `NEW-${tag}`, payload_capacity: '1200' },
      { id: String(byId.id), name: `Renommé ${tag}` },
      { name: `Plaque ${tag}`, plate_number: `PL-${tag}`, cargo_volume: '12.5' },
      { name: `Invalide ${tag}`, payload_capacity: '-1' },
    ]).expect(201);

    expect(res.body.added).toBe(1);
    expect(res.body.updated).toBe(2);
    expect(res.body.errors.map((e: { line: number }) => e.line)).toEqual([5]);
    await expect(db.getRepository(Vehicle).findOneBy({ plate_number: `NEW-${tag}` })).resolves.toMatchObject({ payload_capacity: 1200 });
    // Champs absents de la ligne : conservés
    await expect(db.getRepository(Vehicle).findOneBy({ id: byId.id })).resolves.toMatchObject({ name: `Renommé ${tag}`, plate_number: `ID-${tag}` });
    await expect(db.getRepository(Vehicle).findOneBy({ id: byPlate.id })).resolves.toMatchObject({ cargo_volume: 12.5 });
    await expect(db.getRepository(Vehicle).countBy({ name: In([`Invalide ${tag}`]) })).resolves.toBe(0);
  });

  it('should read a file saved by Excel (UTF-8 BOM before the header)', async () => {
    const csv = String.fromCharCode(0xfeff) + toCsv([{ name: `Excel ${tag}` }]);

    const res = await request(app.getHttpServer()).post('/vehicle/import/csv').set({ Authorization: `Bearer ${token}` })
      .attach('file', Buffer.from(csv), 'vehicles.csv').expect(201);

    expect(res.body).toEqual({ added: 1, updated: 0, errors: [] });
  });

  it('should return 400 when the file is missing, is not a .csv, or the name column is missing', async () => {
    await request(app.getHttpServer()).post('/vehicle/import/csv').set({ Authorization: `Bearer ${token}` }).expect(400);
    await importCsv([{ name: `X ${tag}` }], 'vehicles.txt').expect(400);
    const res = await importCsv([{ plate_number: `P-${tag}` }]).expect(400);
    expect(res.body.message).toBe('Missing columns: name');
  });
});
