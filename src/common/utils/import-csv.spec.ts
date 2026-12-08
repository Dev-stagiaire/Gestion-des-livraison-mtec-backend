import { BadRequestException, ConflictException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';
import { importCsv, saveCsvRows } from './import-csv';

class Item {
  id?: number;
  name: string;
  city?: string;
}

class ItemRowDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  id?: number;

  @IsString() @IsNotEmpty()
  name: string;

  @IsOptional() @IsString()
  city?: string;
}

const file = (content: string, originalname = 'items.csv') =>
  ({ originalname, buffer: Buffer.from(content) }) as Express.Multer.File;

describe('importCsv', () => {
  it('should read a « ; » file into entity instances, trimming headers and cells and dropping empty cells', () => {
    const rows = importCsv(file(' name ; city \r\n  Rakoto  ;  Tana \r\nRabe;\r\n'), ['name'], Item);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toBeInstanceOf(Item);
    expect(rows[0]).toEqual(Object.assign(new Item(), { name: 'Rakoto', city: 'Tana' }));
    // Cellule vide : non fournie (pas de chaîne vide)
    expect(rows[1].city).toBeUndefined();
  });

  it('should read a « , » file with quoted fields and an Excel BOM, and ignore blank lines', () => {
    const content = String.fromCharCode(0xfeff) + 'name,city\n"Rakoto, fils","Tana ""centre"""\n\n';

    expect(importCsv(file(content), ['name'], Item)).toEqual([
      Object.assign(new Item(), { name: 'Rakoto, fils', city: 'Tana "centre"' }),
    ]);
  });

  it('should check the required columns case-insensitively', () => {
    expect(importCsv(file('NAME\nRakoto'), ['name'], Item)).toEqual([Object.assign(new Item(), { NAME: 'Rakoto' })]);
    expect(() => importCsv(file('city\nTana'), ['name', 'city'], Item)).toThrow(new BadRequestException('Missing columns: name'));
  });

  it.each([
    ['the file is missing', undefined, 'file is required'],
    ['the file is not a .csv', file('name\nRakoto', 'items.txt'), 'The file must be a .csv file'],
    ['the file has no data row', file('name\n'), 'The CSV file is empty'],
  ])('should return 400 when %s', (_label, input, message) => {
    expect(() => importCsv(input, ['name'], Item)).toThrow(new BadRequestException(message));
  });

  it('should refuse more rows than maxRows', () => {
    expect(() => importCsv(file('name\nA\nB\nC'), ['name'], Item, 2)).toThrow(new BadRequestException('The CSV file has more than 2 rows'));
  });
});

describe('saveCsvRows', () => {
  it('should save each valid row with converted types and count added / updated rows', async () => {
    const save = jest.fn(async (row: ItemRowDto) => (row.id ? 'updated' as const : 'added' as const));

    const result = await saveCsvRows([{ name: 'Rakoto' }, { id: '7', name: 'Rabe', unknown: 'x' }], ItemRowDto, save);

    expect(result).toEqual({ added: 1, updated: 1, errors: [] });
    // Colonnes inconnues retirées, champs absents non transmis (une mise à jour n'efface rien)
    expect(save).toHaveBeenNthCalledWith(1, { name: 'Rakoto' });
    expect(save).toHaveBeenNthCalledWith(2, { id: 7, name: 'Rabe' });
  });

  it('should report invalid rows and 404 / 409 / 400 errors with their line (header = line 1), without stopping', async () => {
    const save = jest.fn(async (row: ItemRowDto) => {
      if (row.name === 'Inconnu') throw new NotFoundException('Item 9 not found');
      if (row.name === 'Doublon') throw new ConflictException('Item already exists');
      if (row.name === 'Refusé') throw new BadRequestException('city is not allowed');
      return 'added' as const;
    });

    const result = await saveCsvRows(
      [{ name: 'Rakoto' }, { id: 'abc' }, { name: 'Inconnu' }, { name: 'Doublon' }, { name: 'Refusé' }],
      ItemRowDto,
      save,
    );

    expect(result.added).toBe(1);
    expect(result.errors.map((error) => error.line)).toEqual([3, 4, 5, 6]);
    expect(result.errors[0].messages).toEqual(expect.arrayContaining(['id must be an integer number', 'name should not be empty']));
    expect(result.errors.slice(1).map((error) => error.messages)).toEqual([['Item 9 not found'], ['Item already exists'], ['city is not allowed']]);
  });

  it('should stop on an unexpected error', async () => {
    const save = jest.fn(async () => { throw new InternalServerErrorException('database down'); });

    await expect(saveCsvRows([{ name: 'Rakoto' }], ItemRowDto, save)).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});
