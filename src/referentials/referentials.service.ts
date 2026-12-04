import { BadRequestException, ConflictException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, ILike, Not, Repository } from 'typeorm';
import { isSystemReferential, isSystemValue } from './referential-codes.const';
import { CreateReferentialDto } from './dto/create-referential.dto';
import { UpdateReferentialDto } from './dto/update-referential.dto';
import { FilterReferentialDto } from './dto/filter-referential.dto';
import { CreateReferentialValueDto } from './dto/create-referential-value.dto';
import { UpdateReferentialValueDto } from './dto/update-referential-value.dto';
import { Referential } from './entities/referential.entity';
import { ReferentialValues } from './entities/referential-values.entity';
import { AppService } from '../app.service';
import { Generic } from '../generic/generic.service';

@Injectable()
export class ReferentialsService {

  private readonly logger = new Logger(AppService.name);

  constructor(

    @InjectRepository(Referential)
    private readonly referentialRepository: Repository<Referential>,

    @InjectRepository(ReferentialValues)
    private readonly referentialValuesRepository: Repository<ReferentialValues>,

    private readonly generic: Generic,

  ){}

  // ---------- Utilisé par les autres modules (statuts, priorités, types) ----------

  // « REFERENTIAL:VALUE » → id. Les codes système ne peuvent pas changer : le cache reste valable.
  private readonly valueIds = new Map<string, number>();

  /** Id d'une valeur système (ex. DELIVERY_STATUS / PLANNED). 500 si elle manque : redémarrer le serveur la recrée. */
  async getValueId(referentialCode: string, valueCode: string): Promise<number> {
    const key = `${referentialCode}:${valueCode}`;
    const cached = this.valueIds.get(key);
    if (cached !== undefined) return cached;

    const value = await this.referentialValuesRepository.findOne({
      where: { code: valueCode, referential: { code: referentialCode } },
      relations: { referential: true },
    });
    if (!value) {
      throw new InternalServerErrorException(`Valeur de référentiel ${key} introuvable`);
    }
    this.valueIds.set(key, value.id);
    return value.id;
  }

  async getValueIds(referentialCode: string, valueCodes: readonly string[]): Promise<number[]> {
    return await Promise.all(valueCodes.map((code) => this.getValueId(referentialCode, code)));
  }

  /** Valeurs d'un référentiel par son code (listes des statuts, priorités, types), dans l'ordre de création. */
  async findValuesByCode(referentialCode: string): Promise<{ data: ReferentialValues[], count: number }> {
    const data = await this.referentialValuesRepository.find({
      where: { referential: { code: referentialCode } },
      order: { id: 'ASC' },
    });
    return { data, count: data.length };
  }

  /** 400 si id n'est pas une valeur du référentiel (ex. un statut de livraison donné comme statut de véhicule). */
  async assertValue(referentialCode: string, id: number | null | undefined, field: string): Promise<void> {
    if (id === undefined || id === null) return;
    const exists = await this.referentialValuesRepository.exists({
      where: { id, referential: { code: referentialCode } },
    });
    if (!exists) {
      throw new BadRequestException(`${field} doit être une valeur du référentiel ${referentialCode}`);
    }
  }

  // « vehicle type » → VEHICLE_TYPE ; « En attente » → EN_ATTENTE
  toCode(value: string): string {
    return value.trim().toUpperCase().replace(/\s+/g, '_');
  }

  // Recherche sur le nom ou le code (deux clauses OR), combinée au filtre
  private searchWhere<T extends { name: string; code: string }>(search_term: string | undefined, filter: FindOptionsWhere<T>): FindOptionsWhere<T>[] {
    const term = search_term?.trim();
    if (!term) return [filter];
    return [
      { ...filter, name: ILike(`%${term}%`) } as FindOptionsWhere<T>,
      { ...filter, code: ILike(`%${term}%`) } as FindOptionsWhere<T>,
    ];
  }

  // ---------- Référentiels ----------

  async create(createReferentialDto: CreateReferentialDto): Promise<Referential> {
    let referential = new Referential();
    referential = this.generic.transfert(referential, createReferentialDto);
    referential.kind = createReferentialDto.kind;
    referential.code = this.toCode(createReferentialDto.code);
    referential.name = createReferentialDto.name.trim();
    await this.checkReferentialUnique(referential.code, referential.name);
    return await this.referentialRepository.save(referential);
  }

  async findAll(filterReferentialDto: FilterReferentialDto): Promise<{ data: Referential[], count: number }> {
    const filter = (filterReferentialDto.kind ? { kind: filterReferentialDto.kind } : {}) as FindOptionsWhere<Referential>;
    const [data, count] = await this.referentialRepository.findAndCount({
      where: this.searchWhere(filterReferentialDto.search_term, filter),
      order: { name: 'ASC' },
      take: filterReferentialDto.limit,
      skip: filterReferentialDto.offset,
    });
    return { data, count };
  }

  async findById(id: number): Promise<Referential> {
    const referential = await this.referentialRepository.findOne({
      where: { id },
    });

    if (!referential) {
      throw new NotFoundException('Référentiel introuvable');
    }

    return referential;
  }

  async update(id: number, updateReferentialDto: UpdateReferentialDto): Promise<Referential> {
    try {
      let referential = await this.findById(id);
      // Référentiel système : seul son libellé peut changer (le code et la catégorie sont utilisés par l'application)
      if (isSystemReferential(referential.code)) {
        const codeChanged = updateReferentialDto.code !== undefined && this.toCode(updateReferentialDto.code) !== referential.code;
        const kindChanged = updateReferentialDto.kind !== undefined && updateReferentialDto.kind !== referential.kind;
        if (codeChanged || kindChanged) {
          throw new ConflictException(`Le code et la catégorie du référentiel ${referential.code} sont utilisés par l'application`);
        }
      }
      referential = this.generic.transfert(referential, updateReferentialDto);
      if (updateReferentialDto.kind !== undefined) referential.kind = updateReferentialDto.kind;
      if (updateReferentialDto.code !== undefined) referential.code = this.toCode(updateReferentialDto.code);
      if (updateReferentialDto.name !== undefined) referential.name = updateReferentialDto.name.trim();
      await this.checkReferentialUnique(referential.code, referential.name, id);
      return await this.referentialRepository.save(referential);
    } catch (error) {
        this.logger.error(error);
        throw error;
    }
  }

  // Refusé tant que le référentiel a des valeurs (elles seraient orphelines)
  async remove(id: number): Promise<boolean> {
    const referential = await this.findById(id);
    if (isSystemReferential(referential.code)) {
      throw new ConflictException(`Le référentiel ${referential.code} est utilisé par l'application`);
    }
    const values = await this.referentialValuesRepository.count({ where: { referentialId: id } });
    if (values > 0) {
      throw new ConflictException('Ce référentiel a encore des valeurs');
    }
    referential.is_deleted = true;
    await this.referentialRepository.save(referential);
    await this.referentialRepository.softDelete(id);
    return true;
  }

  // Les lignes supprimées gardent leur code et leur nom (contrainte unique en base) : on les compte aussi
  private async checkReferentialUnique(code: string, name: string, exceptId?: number) {
    const except = exceptId ? { id: Not(exceptId) } : {};
    const exists = await this.referentialRepository.findOne({
      where: [{ ...except, code }, { ...except, name }],
      withDeleted: true,
    });
    if (exists) {
      throw new ConflictException(exists.code === code ? `Le code ${code} existe déjà` : `Le nom « ${name} » existe déjà`);
    }
  }

  // ---------- Valeurs d'un référentiel ----------

  async findValues(referentialId: number, filterReferentialDto: FilterReferentialDto): Promise<{ data: ReferentialValues[], count: number }> {
    await this.findById(referentialId);
    const [data, count] = await this.referentialValuesRepository.findAndCount({
      where: this.searchWhere<ReferentialValues>(filterReferentialDto.search_term, { referentialId }),
      order: { id: 'ASC' },
      take: filterReferentialDto.limit,
      skip: filterReferentialDto.offset,
    });
    return { data, count };
  }

  async findValueById(id: number): Promise<ReferentialValues> {
    const value = await this.referentialValuesRepository.findOne({
      where: { id },
      relations: { referential: true },
    });

    if (!value) {
      throw new NotFoundException('Valeur de référentiel introuvable');
    }

    return value;
  }

  async createValue(createReferentialValueDto: CreateReferentialValueDto): Promise<ReferentialValues> {
    await this.findById(createReferentialValueDto.referentialId);
    const value = new ReferentialValues();
    value.referentialId = createReferentialValueDto.referentialId;
    value.name = createReferentialValueDto.name.trim();
    value.code = this.toCode(createReferentialValueDto.code ?? createReferentialValueDto.name);
    await this.checkValueUnique(value.referentialId, value.code, value.name);
    return await this.referentialValuesRepository.save(value);
  }

  async updateValue(id: number, updateReferentialValueDto: UpdateReferentialValueDto): Promise<ReferentialValues> {
    try {
      const value = await this.findValueById(id);
      if (updateReferentialValueDto.code !== undefined) {
        const code = this.toCode(updateReferentialValueDto.code);
        if (code !== value.code && this.isSystem(value)) {
          throw new ConflictException(`Le code ${value.code} est utilisé par l'application`);
        }
        value.code = code;
      }
      if (updateReferentialValueDto.name !== undefined) value.name = updateReferentialValueDto.name.trim();
      await this.checkValueUnique(value.referentialId, value.code, value.name, id);
      const { referential: _referential, ...fields } = value;
      return await this.referentialValuesRepository.save(fields);
    } catch (error) {
        this.logger.error(error);
        throw error;
    }
  }

  async removeValue(id: number): Promise<boolean> {
    const value = await this.findValueById(id);
    if (this.isSystem(value)) {
      throw new ConflictException(`La valeur ${value.code} est utilisée par l'application`);
    }
    await this.referentialValuesRepository.update(id, { is_deleted: true });
    await this.referentialValuesRepository.softDelete(id);
    return true;
  }

  // Valeur créée par l'application (référentiels système) : code figé, suppression interdite
  private isSystem(value: ReferentialValues): boolean {
    return !!value.referential && isSystemValue(value.referential.code, value.code);
  }

  // Code et nom uniques dans un même référentiel
  private async checkValueUnique(referentialId: number, code: string, name: string, exceptId?: number) {
    const except = exceptId ? { id: Not(exceptId) } : {};
    const exists = await this.referentialValuesRepository.findOne({
      where: [{ ...except, referentialId, code }, { ...except, referentialId, name }],
      withDeleted: true,
    });
    if (exists) {
      throw new ConflictException(exists.code === code ? `Le code ${code} existe déjà dans ce référentiel` : `La valeur « ${name} » existe déjà dans ce référentiel`);
    }
  }
}
