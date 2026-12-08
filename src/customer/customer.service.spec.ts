import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Brackets } from 'typeorm';
import { CustomerService, EBP_CUSTOMERS_SQL, EbpCustomerRow } from './customer.service';
import { EbpService } from '../ebp/ebp/ebp.service';
import { Customer } from './entities/customer.entity';
import { Generic } from '../generic/generic.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { FilterCustomerDto } from './dto/filter-customer.dto';

const buildCustomer = (overrides: Partial<Customer> = {}): Customer =>
  Object.assign(new Customer(), {
    id: 1,
    userId: null,
    name: 'Rakoto',
    civility: 'M.',
    company: null,
    country: 'Madagascar',
    city: 'Antananarivo',
    postCode: '101',
    address: 'Lot II A 12',
    phone: '0340000000',
    email: 'rakoto@example.com',
    latitude: -18.8792,
    longitude: 47.5079,
    ...overrides,
  });

const buildCreateDto = (overrides: Partial<CreateCustomerDto> = {}): CreateCustomerDto =>
  Object.assign(new CreateCustomerDto(), {
    name: 'Rakoto',
    country: 'Madagascar',
    city: 'Antananarivo',
    postCode: '101',
    address: 'Lot II A 12',
    phone: '0340000000',
    email: 'rakoto@example.com',
    latitude: -18.8792,
    longitude: 47.5079,
    ...overrides,
  });

const buildQueryBuilder = (result: [Customer[], number] = [[], 0]) => {
  const qb: Record<string, jest.Mock> = {};
  for (const method of ['where', 'andWhere', 'orWhere', 'take', 'skip']) {
    qb[method] = jest.fn().mockReturnValue(qb);
  }
  qb.getManyAndCount = jest.fn().mockResolvedValue(result);
  return qb;
};

describe('CustomerService', () => {
  let service: CustomerService;
  let repository: {
    save: jest.Mock;
    findAndCount: jest.Mock;
    findOneBy: jest.Mock;
    findOne: jest.Mock;
    findOneByOrFail: jest.Mock;
    delete: jest.Mock;
    softDelete: jest.Mock;
    upsert: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let ebp: { query: jest.Mock };

  beforeEach(async () => {
    repository = {
      save: jest.fn(),
      findAndCount: jest.fn(),
      findOneBy: jest.fn(),
      findOne: jest.fn(),
      findOneByOrFail: jest.fn(),
      delete: jest.fn(),
      softDelete: jest.fn(),
      upsert: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    ebp = { query: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CustomerService,
        // Generic.transfert is a pure in-memory copy: the real implementation is used
        // so that update() is tested on the values it really produces.
        Generic,
        { provide: getRepositoryToken(Customer), useValue: repository },
        { provide: EbpService, useValue: ebp },
      ],
    }).compile();

    service = module.get(CustomerService);
  });

  describe('create', () => {
    it('should save the dto and return the saved customer', async () => {
      const dto = buildCreateDto();
      const saved = buildCustomer({ id: 42 });
      repository.save.mockResolvedValue(saved);

      await expect(service.create(dto)).resolves.toBe(saved);
      expect(repository.save).toHaveBeenCalledWith(dto);
    });

    it('should propagate a repository error', async () => {
      repository.save.mockRejectedValue(new Error('not-null violation'));

      await expect(service.create(buildCreateDto())).rejects.toThrow('not-null violation');
    });

    it('should throw ConflictException and not save when a customer with the same email already exists', async () => {
      const existing = buildCustomer({ id: 7 });
      repository.findOneBy.mockResolvedValue(existing);

      await expect(service.create(buildCreateDto({ email: existing.email }))).rejects.toThrow(
        new ConflictException(`A customer with email ${existing.email} already exists`),
      );
      expect(repository.findOneBy).toHaveBeenCalledWith({ email: existing.email });
      expect(repository.save).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    it('should return the customers and their count', async () => {
      const customers = [buildCustomer({ id: 1 }), buildCustomer({ id: 2 })];
      repository.findAndCount.mockResolvedValue([customers, 2]);

      await expect(service.findAll()).resolves.toEqual([customers, 2]);
    });

    it('should return an empty list and 0 when there is no customer', async () => {
      repository.findAndCount.mockResolvedValue([[], 0]);

      await expect(service.findAll()).resolves.toEqual([[], 0]);
    });
  });

  describe('filterCustomers', () => {
    const filter = (overrides: Partial<FilterCustomerDto> = {}): FilterCustomerDto =>
      Object.assign(new FilterCustomerDto(), { limit: 10, offset: 0, ...overrides });

    it('should paginate with limit and offset and return data, total, limit and offset', async () => {
      const customers = [buildCustomer()];
      const qb = buildQueryBuilder([customers, 35]);
      repository.createQueryBuilder.mockReturnValue(qb);

      const result = await service.filterCustomers(filter({ limit: 10, offset: 20 }));

      expect(repository.createQueryBuilder).toHaveBeenCalledWith('c');
      expect(qb.take).toHaveBeenCalledWith(10);
      expect(qb.skip).toHaveBeenCalledWith(20);
      expect(result).toEqual({ data: customers, total: 35, limit: 10, offset: 20 });
    });

    it('should not add any condition when no filter is given', async () => {
      const qb = buildQueryBuilder();
      repository.createQueryBuilder.mockReturnValue(qb);

      await service.filterCustomers(filter());

      expect(qb.where).not.toHaveBeenCalled();
      expect(qb.andWhere).not.toHaveBeenCalled();
    });

    it('should ignore an empty searchTerm', async () => {
      const qb = buildQueryBuilder();
      repository.createQueryBuilder.mockReturnValue(qb);

      await service.filterCustomers(filter({ searchTerm: '' }));

      expect(qb.where).not.toHaveBeenCalled();
    });

    it('should search the term case-insensitively in name, phone, email and address', async () => {
      const qb = buildQueryBuilder();
      repository.createQueryBuilder.mockReturnValue(qb);

      await service.filterCustomers(filter({ searchTerm: 'rako' }));

      expect(qb.where).toHaveBeenCalledTimes(1);
      const [brackets, params] = qb.where.mock.calls[0];
      expect(brackets).toBeInstanceOf(Brackets);
      expect(params).toEqual({ searchTerm: '%rako%' });

      const inner = buildQueryBuilder();
      (brackets as Brackets).whereFactory(inner as any);
      const conditions = [...inner.andWhere.mock.calls, ...inner.orWhere.mock.calls].map((c) => c[0]);
      expect(conditions).toEqual([
        'c.name ILIKE :searchTerm',
        'c.phone ILIKE :searchTerm',
        'c.email ILIKE :searchTerm',
        'c.address ILIKE :searchTerm',
      ]);
    });

    it('should filter on the exact city', async () => {
      const qb = buildQueryBuilder();
      repository.createQueryBuilder.mockReturnValue(qb);

      await service.filterCustomers(filter({ city: 'Toamasina' }));

      expect(qb.andWhere).toHaveBeenCalledWith(expect.stringMatching(/city = :city/), { city: 'Toamasina' });
    });

    // An unaliased 'postCode' is folded by PostgreSQL to the non-existent column "postcode":
    // the condition must target the aliased property c.postCode.
    it('should filter on the post code through the aliased entity property', async () => {
      const qb = buildQueryBuilder();
      repository.createQueryBuilder.mockReturnValue(qb);

      await service.filterCustomers(filter({ postCode: '101' }));

      expect(qb.andWhere).toHaveBeenCalledWith(expect.stringMatching(/^c\.postCode = :postCode$/), {
        postCode: '101',
      });
    });

    it.each([
      [false, 'c.userId IS NULL'],
      [true, 'c.userId IS NOT NULL'],
    ])('should filter on hasUser = %s', async (hasUser, condition) => {
      const qb = buildQueryBuilder();
      repository.createQueryBuilder.mockReturnValue(qb);

      await service.filterCustomers(filter({ hasUser }));

      expect(qb.andWhere).toHaveBeenCalledWith(condition);
    });

    it('should combine searchTerm, city and postCode filters', async () => {
      const qb = buildQueryBuilder();
      repository.createQueryBuilder.mockReturnValue(qb);

      await service.filterCustomers(filter({ searchTerm: 'a', city: 'Toamasina', postCode: '501' }));

      expect(qb.where).toHaveBeenCalledTimes(1);
      expect(qb.andWhere).toHaveBeenCalledTimes(2);
    });

    it('should escape ILIKE wildcards contained in the searchTerm', async () => {
      const qb = buildQueryBuilder();
      repository.createQueryBuilder.mockReturnValue(qb);

      await service.filterCustomers(filter({ searchTerm: '100%_' }));

      expect(qb.where.mock.calls[0][1]).toEqual({ searchTerm: '%100\\%\\_%' });
    });

    it('should escape a backslash contained in the searchTerm', async () => {
      const qb = buildQueryBuilder();
      repository.createQueryBuilder.mockReturnValue(qb);

      await service.filterCustomers(filter({ searchTerm: 'a\\b' }));

      expect(qb.where.mock.calls[0][1]).toEqual({ searchTerm: '%a\\\\b%' });
    });

    it('should return an empty page with the total when offset is beyond the last customer', async () => {
      const qb = buildQueryBuilder([[], 3]);
      repository.createQueryBuilder.mockReturnValue(qb);

      await expect(service.filterCustomers(filter({ limit: 10, offset: 50 }))).resolves.toEqual({
        data: [],
        total: 3,
        limit: 10,
        offset: 50,
      });
    });
  });

  describe('findOne', () => {
    it('should return the customer when it exists', async () => {
      const customer = buildCustomer({ id: 5 });
      repository.findOneBy.mockResolvedValue(customer);

      await expect(service.findOne(5)).resolves.toBe(customer);
      expect(repository.findOneBy).toHaveBeenCalledWith({ id: 5 });
    });

    it('should throw NotFoundException with the id in the message when the customer does not exist', async () => {
      repository.findOneBy.mockResolvedValue(null);

      await expect(service.findOne(99)).rejects.toThrow(new NotFoundException('Customer 99 not found'));
    });

    it('should throw NotFoundException for id 0', async () => {
      repository.findOneBy.mockResolvedValue(null);

      await expect(service.findOne(0)).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    it('should apply the dto fields to the customer and return the saved customer', async () => {
      repository.findOneBy.mockResolvedValue(buildCustomer({ id: 3 }));
      repository.save.mockImplementation(async (c: Customer) => c);

      const result = await service.update(3, { city: 'Mahajanga', phone: '0330000000' });

      expect(result).toMatchObject({ id: 3, city: 'Mahajanga', phone: '0330000000', name: 'Rakoto' });
      expect(repository.save).toHaveBeenCalledWith(expect.objectContaining({ id: 3, city: 'Mahajanga' }));
    });

    it('should save the customer unchanged when the dto is empty', async () => {
      const original = buildCustomer({ id: 3 });
      repository.findOneBy.mockResolvedValue(buildCustomer({ id: 3 }));
      repository.save.mockImplementation(async (c: Customer) => c);

      await expect(service.update(3, {})).resolves.toEqual(original);
    });

    it('should set a nullable field to null when the dto sends null', async () => {
      repository.findOneBy.mockResolvedValue(buildCustomer({ id: 3, company: 'M-Tec' }));
      repository.save.mockImplementation(async (c: Customer) => c);

      const result = await service.update(3, { company: null as unknown as string });

      expect(result.company).toBeNull();
    });

    it('should ignore dto keys that are not properties of the loaded customer', async () => {
      repository.findOneBy.mockResolvedValue(buildCustomer({ id: 3 }));
      repository.save.mockImplementation(async (c: Customer) => c);

      const result = await service.update(3, { unknownField: 'x' } as any);

      expect(result).not.toHaveProperty('unknownField');
    });

    it('should throw ConflictException and not save when the new email belongs to another customer', async () => {
      const other = buildCustomer({ id: 9, email: 'taken@example.com' });
      repository.findOneBy.mockImplementation(async (where: Partial<Customer>) =>
        where.id === 3 ? buildCustomer({ id: 3 }) : where.email === other.email ? other : null,
      );

      await expect(service.update(3, { email: other.email })).rejects.toThrow(
        new ConflictException(`A customer with email ${other.email} already exists`),
      );
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('should accept a new email that no other customer uses', async () => {
      repository.findOneBy.mockImplementation(async (where: Partial<Customer>) =>
        where.id === 3 ? buildCustomer({ id: 3 }) : null,
      );
      repository.save.mockImplementation(async (c: Customer) => c);

      await expect(service.update(3, { email: 'new@example.com' })).resolves.toMatchObject({
        email: 'new@example.com',
      });
    });

    it('should not look for a duplicate when the email is unchanged', async () => {
      const customer = buildCustomer({ id: 3 });
      repository.findOneBy.mockResolvedValue(customer);
      repository.save.mockImplementation(async (c: Customer) => c);

      await service.update(3, { email: customer.email, city: 'Mahajanga' });

      expect(repository.findOneBy).toHaveBeenCalledTimes(1);
      expect(repository.findOneBy).toHaveBeenCalledWith({ id: 3 });
    });

    it('should throw NotFoundException and not save when the customer does not exist', async () => {
      repository.findOneBy.mockResolvedValue(null);

      await expect(service.update(99, { city: 'Mahajanga' })).rejects.toThrow(
        new NotFoundException('Customer 99 not found'),
      );
      expect(repository.save).not.toHaveBeenCalled();
    });
  });

  describe('importFromEbp', () => {
    const ebpRow = (overrides: Partial<EbpCustomerRow> = {}): EbpCustomerRow => ({
      ebpId: 'CL0001',
      name: 'Société Rasoa',
      civility: 'Mme',
      address: 'Lot IVG 45',
      postCode: '101',
      city: 'Antananarivo',
      country: 'MG',
      phone: '0341111111',
      cellPhone: '0322222222',
      email: 'contact@rasoa.mg',
      latitude: -18.91,
      longitude: 47.52,
      ebpUpdatedAt: new Date('2026-12-02T21:59:59.000Z'),
      ...overrides,
    });

    const mockLastImport = (max: Date | string | null) => {
      const qb = {
        withDeleted: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ max }),
      };
      repository.createQueryBuilder.mockReturnValue(qb);
      return qb;
    };

    it('should upsert the EBP customers on ebpId and return the imported count', async () => {
      mockLastImport(null);
      ebp.query.mockResolvedValue([ebpRow(), ebpRow({ ebpId: 'CL0002', name: 'Rakoto' })]);

      await expect(service.importFromEbp()).resolves.toEqual({ imported: 2, skipped: [] });

      const [customers, options] = repository.upsert.mock.calls[0];
      expect(options).toEqual({ conflictPaths: ['ebpId'] });
      expect(customers).toHaveLength(2);
      expect(customers[0]).toEqual({
        ebpId: 'CL0001',
        ebpUpdatedAt: new Date('2026-12-02T21:59:59.000Z'),
        name: 'Société Rasoa',
        civility: 'Mme',
        address: 'Lot IVG 45',
        postCode: '101',
        city: 'Antananarivo',
        country: 'MG',
        phone: '0341111111',
        email: 'contact@rasoa.mg',
        latitude: -18.91,
        longitude: 47.52,
      });
    });

    it('should never overwrite userId or company set in the application', async () => {
      mockLastImport(null);
      ebp.query.mockResolvedValue([ebpRow()]);

      await service.importFromEbp();

      const [[customer]] = repository.upsert.mock.calls[0];
      expect(customer).not.toHaveProperty('userId');
      expect(customer).not.toHaveProperty('company');
    });

    it('should import everything since epoch on the first import', async () => {
      const qb = mockLastImport(null);
      ebp.query.mockResolvedValue([]);

      await service.importFromEbp();

      expect(qb.withDeleted).toHaveBeenCalled();
      expect(ebp.query).toHaveBeenCalledWith(EBP_CUSTOMERS_SQL, [new Date(0)]);
    });

    it('should only ask EBP for customers modified since the last imported modification date', async () => {
      // Late-evening date (22:59:59 UTC is 01:59:59 in Antananarivo) to check the date is passed unchanged.
      mockLastImport('2026-12-02T22:59:59.000Z');
      ebp.query.mockResolvedValue([]);

      await service.importFromEbp();

      expect(ebp.query).toHaveBeenCalledWith(EBP_CUSTOMERS_SQL, [new Date('2026-12-02T22:59:59.000Z')]);
    });

    it('should return 0 imported and not call upsert when EBP has nothing new', async () => {
      mockLastImport(null);
      ebp.query.mockResolvedValue([]);

      await expect(service.importFromEbp()).resolves.toEqual({ imported: 0, skipped: [] });
      expect(repository.upsert).not.toHaveBeenCalled();
    });

    it('should skip and report customers without a name or an EBP id', async () => {
      mockLastImport(null);
      ebp.query.mockResolvedValue([
        ebpRow({ ebpId: 'NO-NAME', name: '   ' }),
        ebpRow({ ebpId: '' }),
        ebpRow({ ebpId: 'OK' }),
      ]);

      const result = await service.importFromEbp();

      expect(result).toEqual({
        imported: 1,
        skipped: [
          { ebpId: 'NO-NAME', reason: 'missing name' },
          { ebpId: '', reason: 'missing EBP id' },
        ],
      });
      expect(repository.upsert.mock.calls[0][0].map((c: Customer) => c.ebpId)).toEqual(['OK']);
    });

    it('should import customers without GPS coordinates with null coordinates', async () => {
      mockLastImport(null);
      ebp.query.mockResolvedValue([
        ebpRow({ ebpId: 'NO-LAT', latitude: null }),
        ebpRow({ ebpId: 'NO-LNG', longitude: null }),
      ]);

      await expect(service.importFromEbp()).resolves.toEqual({ imported: 2, skipped: [] });
      expect(repository.upsert.mock.calls[0][0]).toEqual([
        expect.objectContaining({ ebpId: 'NO-LAT', latitude: null, longitude: null }),
        expect.objectContaining({ ebpId: 'NO-LNG', latitude: null, longitude: null }),
      ]);
    });

    it('should import coordinates equal to 0', async () => {
      mockLastImport(null);
      ebp.query.mockResolvedValue([ebpRow({ latitude: 0, longitude: 0 })]);

      await expect(service.importFromEbp()).resolves.toMatchObject({ imported: 1 });
    });

    it('should trim texts, replace null texts by empty strings and fall back to the cell phone', async () => {
      mockLastImport(null);
      ebp.query.mockResolvedValue([
        ebpRow({ ebpId: ' CL0003 ', name: ' Rabe ', phone: null, cellPhone: ' 0329999999 ', email: null, civility: null }),
      ]);

      await service.importFromEbp();

      expect(repository.upsert.mock.calls[0][0][0]).toMatchObject({
        ebpId: 'CL0003',
        name: 'Rabe',
        phone: '0329999999',
        email: '',
        civility: undefined,
      });
    });

    it('should throw ServiceUnavailableException and write nothing when EBP fails', async () => {
      mockLastImport(null);
      ebp.query.mockRejectedValue(new Error('Paramètre EBP_HOST introuvable en base'));
      jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);

      await expect(service.importFromEbp()).rejects.toThrow(
        new ServiceUnavailableException('EBP is unreachable or not configured'),
      );
      expect(repository.upsert).not.toHaveBeenCalled();
    });
  });

  describe('importFromCsv', () => {
    // Ligne lue par importCsv (common/utils/import-csv.ts) : valeurs en texte, cellules vides déjà retirées
    const csvRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
      civility: 'M.',
      name: 'Rakoto',
      phone: '0340000000',
      email: 'rakoto@example.com',
      address: 'Lot II A 12',
      postCode: '101',
      city: 'Antananarivo',
      country: 'MG',
      latitude: '-18.8792',
      longitude: '47.5079',
      ...overrides,
    });

    beforeEach(() => {
      repository.findOneBy.mockResolvedValue(null);
      repository.save.mockImplementation(async (c: Customer) => ({ ...c, id: c.id ?? 100 }));
    });

    it('should create the rows without id and convert the coordinates to numbers', async () => {
      await expect(service.importFromCsv([csvRow()])).resolves.toEqual({ added: 1, updated: 0, errors: [] });

      const saved = repository.save.mock.calls[0][0];
      expect(saved).toMatchObject({ name: 'Rakoto', email: 'rakoto@example.com', latitude: -18.8792, longitude: 47.5079 });
      expect(typeof saved.latitude).toBe('number');
    });

    // Cellules latitude / longitude vides : retirées par importCsv, le client est créé sans GPS
    it('should accept a row without GPS coordinates', async () => {
      const { latitude: _latitude, longitude: _longitude, ...row } = csvRow();

      await expect(service.importFromCsv([row])).resolves.toEqual({ added: 1, updated: 0, errors: [] });
    });

    it('should still reject an invalid latitude', async () => {
      const result = await service.importFromCsv([csvRow({ latitude: '200' })]);

      expect(result.added).toBe(0);
      expect(result.errors).toHaveLength(1);
    });

    it('should drop unknown columns', async () => {
      await service.importFromCsv([csvRow({ recipientName: 'Lova', importId: '3' })]);

      const saved = repository.save.mock.calls[0][0];
      expect(saved).not.toHaveProperty('recipientName');
      expect(saved).not.toHaveProperty('importId');
    });

    it('should update the customer when the row has an id', async () => {
      repository.findOneBy.mockImplementation(async (where: Partial<Customer>) =>
        where.id === 7 ? buildCustomer({ id: 7 }) : null,
      );

      await expect(service.importFromCsv([csvRow({ id: '7', city: 'Mahajanga' })])).resolves.toEqual({
        added: 0,
        updated: 1,
        errors: [],
      });
      expect(repository.save.mock.calls[0][0]).toMatchObject({ id: 7, city: 'Mahajanga' });
    });

    // Cellule vide : colonne absente de la ligne (retirée par importCsv)
    it('should keep the existing value of a field left empty in an update row', async () => {
      repository.findOneBy.mockImplementation(async (where: Partial<Customer>) =>
        where.id === 7 ? buildCustomer({ id: 7, company: 'M-Tec' }) : null,
      );

      await service.importFromCsv([csvRow({ id: '7' })]);

      expect(repository.save.mock.calls[0][0]).toMatchObject({ id: 7, company: 'M-Tec' });
    });

    it('should report the CSV line (header = line 1) and the messages of an invalid row', async () => {
      // Nom vide : colonne absente de la ligne
      const { name, ...withoutName } = csvRow({ email: 'not-an-email', latitude: '95' });
      const result = await service.importFromCsv([csvRow(), withoutName]);

      expect(result.added).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].line).toBe(3);
      expect(result.errors[0].messages).toEqual(
        expect.arrayContaining([
          'email must be an email',
          'latitude must be a latitude string or number',
          'name must be a string',
        ]),
      );
    });

    it('should report a row whose id does not exist without stopping the import', async () => {
      const result = await service.importFromCsv([csvRow({ id: '999' }), csvRow({ email: 'other@example.com' })]);

      expect(result).toEqual({
        added: 1,
        updated: 0,
        errors: [{ line: 2, messages: ['Customer 999 not found'] }],
      });
    });

    it('should report a row whose email already belongs to a customer', async () => {
      repository.findOneBy.mockImplementation(async (where: Partial<Customer>) =>
        where.email === 'taken@example.com' ? buildCustomer({ id: 3, email: 'taken@example.com' }) : null,
      );

      const result = await service.importFromCsv([csvRow({ email: 'taken@example.com' })]);

      expect(result).toEqual({
        added: 0,
        updated: 0,
        errors: [{ line: 2, messages: ['A customer with email taken@example.com already exists'] }],
      });
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('should reject an id that is not a positive integer', async () => {
      const result = await service.importFromCsv([csvRow({ id: '0' }), csvRow({ id: 'abc' })]);

      expect(result.errors.map((e) => e.line)).toEqual([2, 3]);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('should rethrow an unexpected error instead of reporting it as a bad line', async () => {
      repository.save.mockRejectedValue(new Error('connection lost'));

      await expect(service.importFromCsv([csvRow()])).rejects.toThrow('connection lost');
    });
  });

  describe('remove', () => {
    it('should throw NotFoundException and delete nothing when the customer does not exist', async () => {
      repository.findOneBy.mockResolvedValue(null);

      await expect(service.remove(99)).rejects.toThrow(new NotFoundException('Customer 99 not found'));
      expect(repository.softDelete).not.toHaveBeenCalled();
      expect(repository.delete).not.toHaveBeenCalled();
    });

    it('should soft delete the customer when it exists', async () => {
      repository.findOneBy.mockResolvedValue(buildCustomer({ id: 4 }));
      repository.softDelete.mockResolvedValue({ affected: 1 });

      await expect(service.remove(4)).resolves.toBeUndefined();
      expect(repository.softDelete).toHaveBeenCalledWith(4);
      expect(repository.delete).not.toHaveBeenCalled();
    });
  });
});
