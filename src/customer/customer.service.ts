import { ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { Brackets, Repository } from 'typeorm';
import { Customer } from './entities/customer.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { FilterCustomerDto } from './dto/filter-customer.dto';
import { Generic } from '../generic/generic.service';
import { EbpService } from '../ebp/ebp/ebp.service';
import { ImportCustomerRowDto } from './dto/import-customers-csv.dto';
import { CsvImportResult, saveCsvRows } from '../common/utils/import-csv';

/** Customer row as returned by EBP_CUSTOMERS_SQL. */
export interface EbpCustomerRow {
  ebpId: string;
  name: string | null;
  civility: string | null;
  address: string | null;
  postCode: string | null;
  city: string | null;
  country: string | null;
  phone: string | null;
  cellPhone: string | null;
  email: string | null;
  latitude: number | null;
  longitude: number | null;
  ebpUpdatedAt: Date;
}

export interface CustomerImportResult {
  imported: number;
  skipped: { ebpId: string; reason: string }[];
}

/**
 * EBP Gestion Commerciale customers modified since @0. The delivery address and contact are used,
 * since that is where the goods go. TO CHECK against the real EBP database: column names follow the
 * standard EBP schema (Customer.Id is the customer code also used by SaleDocument.CustomerId).
 */
export const EBP_CUSTOMERS_SQL = `SELECT
    c.Id AS ebpId,
    c.Name AS name,
    c.MainDeliveryContact_Civility AS civility,
    c.MainDeliveryAddress_Address1 AS address,
    c.MainDeliveryAddress_ZipCode AS postCode,
    c.MainDeliveryAddress_City AS city,
    c.MainDeliveryAddress_CountryIsoCode AS country,
    c.MainDeliveryContact_Phone AS phone,
    c.MainDeliveryContact_CellPhone AS cellPhone,
    c.MainDeliveryContact_Email AS email,
    c.MainDeliveryAddress_Latitude AS latitude,
    c.MainDeliveryAddress_Longitude AS longitude,
    c.sysModifiedDate AS ebpUpdatedAt
  FROM Customer c
  WHERE c.sysModifiedDate >= @0
  ORDER BY c.sysModifiedDate ASC`;

@Injectable()
export class CustomerService {

  private readonly logger = new Logger(CustomerService.name);

  constructor(

    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,

    private readonly generic: Generic,

    private readonly ebpService: EbpService,
  ){}

  /**
   * Imports the customers created or modified in EBP since the last import (upsert on ebpId).
   * Customers without a name or GPS coordinates cannot be delivered: they are skipped and reported.
   * Only the EBP-owned fields are written: userId and company set in the application are kept.
   */
  async importFromEbp(): Promise<CustomerImportResult> {
    const last = await this.customerRepository
      .createQueryBuilder('c')
      .withDeleted()
      .select('MAX(c.ebpUpdatedAt)', 'max')
      .getRawOne<{ max: Date | string | null }>();
    const since = last?.max ? new Date(last.max) : new Date(0);

    let rows: EbpCustomerRow[];
    try {
      rows = await this.ebpService.query<EbpCustomerRow>(EBP_CUSTOMERS_SQL, [since]);
    } catch (error) {
      this.logger.error('EBP customer import failed', (error as Error).stack);
      throw new ServiceUnavailableException('EBP is unreachable or not configured');
    }

    const skipped: CustomerImportResult['skipped'] = [];
    const customers: Partial<Customer>[] = [];
    const text = (value: string | null | undefined) => (value ?? '').trim();

    for (const row of rows) {
      const ebpId = text(row.ebpId);
      if (!ebpId) {
        skipped.push({ ebpId: '', reason: 'missing EBP id' });
        continue;
      }
      if (!text(row.name)) {
        skipped.push({ ebpId, reason: 'missing name' });
        continue;
      }
      // Client sans GPS importé quand même : coordonnées à null (une seule des deux ne sert à rien)
      const hasGps = Number.isFinite(row.latitude) && Number.isFinite(row.longitude);
      customers.push({
        ebpId,
        ebpUpdatedAt: row.ebpUpdatedAt,
        name: text(row.name),
        civility: text(row.civility) || undefined,
        address: text(row.address),
        postCode: text(row.postCode),
        city: text(row.city),
        country: text(row.country),
        phone: text(row.phone) || text(row.cellPhone),
        email: text(row.email),
        latitude: hasGps ? row.latitude : null,
        longitude: hasGps ? row.longitude : null,
      });
    }

    if (customers.length) {
      await this.customerRepository.upsert(customers, { conflictPaths: ['ebpId'] });
    }

    this.logger.log(`${customers.length} EBP customers imported, ${skipped.length} skipped`);
    return { imported: customers.length, skipped };
  }

  async create(createCustomerDto: CreateCustomerDto) {
    await this.assertEmailAvailable(createCustomerDto.email);
    return await this.customerRepository.save(createCustomerDto);
  }

  async findAll(){
    return this.customerRepository.findAndCount();
  }

  async filterCustomers(filterCustomerDto: FilterCustomerDto) {

      const searchTerm = filterCustomerDto.searchTerm;
      const city = filterCustomerDto.city;
      const postCode = filterCustomerDto.postCode;
      const limit = filterCustomerDto.limit;
      const offset = filterCustomerDto.offset;

      const baseQuery = this.customerRepository.createQueryBuilder('c');

      if (searchTerm) {
          // % and _ typed by the user must be searched literally, not used as ILIKE wildcards.
          const escapedTerm = searchTerm.replace(/[\\%_]/g, '\\$&');
          baseQuery.where(
              new Brackets((query) => {
                query.andWhere('c.name ILIKE :searchTerm')
                      .orWhere('c.phone ILIKE :searchTerm')
                      .orWhere('c.email ILIKE :searchTerm')
                      .orWhere('c.address ILIKE :searchTerm')
              }),
              { searchTerm: `%${escapedTerm}%`}
          )
      }

      if (city) {
        baseQuery.andWhere('c.city = :city', {city});
      }

      if (postCode) {
        baseQuery.andWhere('c.postCode = :postCode', {postCode})
      }

      if (filterCustomerDto.hasUser === true) {
        baseQuery.andWhere('c.userId IS NOT NULL');
      }
      if (filterCustomerDto.hasUser === false) {
        baseQuery.andWhere('c.userId IS NULL');
      }

      const [customers, total] = await baseQuery.take(limit)
                                            .skip(offset)
                                            .getManyAndCount();

      return{
        data: customers,
        total: total,
        limit,
        offset
      }
  }

  async findOne(id: number) {
    const customer = await this.customerRepository.findOneBy({ id });

    if (!customer) {
      throw new NotFoundException(`Customer ${id} not found`);
    }

    return customer;
  }

  async update(id: number, updateCustomerDto: UpdateCustomerDto) {
    let customer = await this.findOne(id);
    if (updateCustomerDto.email !== undefined && updateCustomerDto.email !== customer.email) {
      await this.assertEmailAvailable(updateCustomerDto.email);
    }
    customer = this.generic.transfert(customer, updateCustomerDto);
    return await this.customerRepository.save(customer);
  }

  /**
   * Imports CSV rows: a row with an id updates that customer, a row without id creates one.
   * Each row is validated like the creation DTO; invalid rows, unknown ids and duplicate emails
   * are reported with their line number and do not stop the other rows.
   */
  // rows : lignes du fichier lues par importCsv (common/utils/import-csv.ts), enregistrées par saveCsvRows
  async importFromCsv(rows: object[]): Promise<CsvImportResult> {
    return await saveCsvRows(rows, ImportCustomerRowDto, async ({ id, ...data }) => {
      if (id !== undefined) {
        await this.update(id, data);
        return 'updated';
      }
      await this.create(data);
      return 'added';
    });
  }

  /** Soft delete: deliveries keep their reference to the customer. */
  async remove(id: number): Promise<void> {
    await this.findOne(id);
    await this.customerRepository.softDelete(id);
  }

  private async assertEmailAvailable(email: string): Promise<void> {
    const existing = await this.customerRepository.findOneBy({ email });
    if (existing) {
      throw new ConflictException(`A customer with email ${email} already exists`);
    }
  }
}
