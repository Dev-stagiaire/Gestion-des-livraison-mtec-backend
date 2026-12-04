import { InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CommonService } from './common.service';
import { Configuration } from './entities/configuration.entity';
import { ExternalService } from './entities/ExternalService.entity';
import { Generic } from '../generic/generic.service';

const config = (overrides: Partial<Configuration> = {}) =>
  Object.assign(new Configuration(), { id: 1, name: 'APP_TIMEZONE', value: 'Indian/Antananarivo', externalServiceId: 2, ...overrides });

describe('CommonService', () => {
  let service: CommonService;
  let configs: { findOne: jest.Mock; findAndCount: jest.Mock; save: jest.Mock };
  let services: { findOne: jest.Mock };

  beforeEach(async () => {
    configs = {
      findOne: jest.fn().mockResolvedValue(null),
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
      save: jest.fn(async (c: Configuration) => c),
    };
    services = { findOne: jest.fn().mockResolvedValue(null) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CommonService,
        Generic,
        { provide: Logger, useValue: { error: jest.fn(), log: jest.fn() } },
        { provide: getRepositoryToken(Configuration), useValue: configs },
        { provide: getRepositoryToken(ExternalService), useValue: services },
      ],
    }).compile();
    service = module.get(CommonService);
  });

  it('getConfig should return the value of the parameter', async () => {
    configs.findOne.mockResolvedValue(config());
    await expect(service.getConfig('APP_TIMEZONE')).resolves.toBe('Indian/Antananarivo');
  });

  it('getConfig should throw NotFoundException for a missing parameter', async () => {
    await expect(service.getConfig('EBP_HOST')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('findExternalServiceConfigsById should return the parameters of the service', async () => {
    configs.findAndCount.mockResolvedValue([[config({ name: 'MTEC_API' })], 1]);
    await expect(service.findExternalServiceConfigsById(2)).resolves.toEqual({ data: [expect.objectContaining({ name: 'MTEC_API' })], total: 1 });
    expect(configs.findAndCount).toHaveBeenCalledWith({ where: { externalServiceId: 2 } });
  });

  it('findExternalServiceConfigsById should throw InternalServerErrorException without parameter', async () => {
    await expect(service.findExternalServiceConfigsById(2)).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('findExternalServiceConfigsByName should look the service up by name', async () => {
    services.findOne.mockResolvedValue(Object.assign(new ExternalService(), { id: 2, name: 'EBP' }));
    configs.findAndCount.mockResolvedValue([[config()], 1]);
    await expect(service.findExternalServiceConfigsByName('EBP')).resolves.toEqual(expect.objectContaining({ total: 1 }));
  });

  it('findExternalServiceByName should throw NotFoundException for an unknown service', async () => {
    await expect(service.findExternalServiceByName('NOPE')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('updateConfig should save the new value', async () => {
    configs.findOne.mockResolvedValue(config());
    await service.updateConfig(1, { value: 'Europe/Paris' } as never);
    expect(configs.save).toHaveBeenCalledWith(expect.objectContaining({ id: 1, value: 'Europe/Paris' }));
  });

  it('updateConfig should throw NotFoundException for an unknown parameter', async () => {
    await expect(service.updateConfig(9, { value: 'x' } as never)).rejects.toBeInstanceOf(NotFoundException);
  });
});
