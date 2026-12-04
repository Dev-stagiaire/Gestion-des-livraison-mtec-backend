import { Injectable, Logger } from '@nestjs/common';
import { IANAZone } from 'luxon';
import { Repository } from 'typeorm';
import { Configuration } from './entities/configuration.entity';
import { InjectRepository } from '@nestjs/typeorm';

const DEFAULT_TIMEZONE = 'Indian/Antananarivo';
const TTL_MS = 5 * 60 * 1000; // relire la base au plus toutes les 5 minutes

@Injectable()
export class TimezoneService {

  private readonly logger = new Logger(TimezoneService.name);
  private cached: { value: string; expiresAt: number } | null = null;

  constructor(
    @InjectRepository(Configuration)
    private readonly configRepository: Repository<Configuration>
) {}

  async getTimezone(): Promise<string> {
    if (this.cached && this.cached.expiresAt > Date.now()) return this.cached.value;

    const config = await this.configRepository.findOne({ where: { name: 'APP_TIMEZONE' } });
    let tz = config?.value ?? DEFAULT_TIMEZONE;

    if (!IANAZone.isValidZone(tz)) {
      this.logger.error(`Fuseau invalide en base : "${tz}", repli sur ${DEFAULT_TIMEZONE}`);
      tz = DEFAULT_TIMEZONE;
    }

    this.cached = { value: tz, expiresAt: Date.now() + TTL_MS };
    return tz;
  }

  invalidateCache() {
    this.cached = null; 
  }
}