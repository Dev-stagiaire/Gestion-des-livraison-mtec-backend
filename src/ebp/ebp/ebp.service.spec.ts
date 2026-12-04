import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EbpService } from './ebp.service';
import { CommonService } from '../../common/common.service';

// Connexion EBP (SQL Server) : jamais ouverte dans les tests ; seule la lecture des paramètres est vérifiée.
describe('EbpService', () => {
  let service: EbpService;
  let common: { getConfig: jest.Mock };

  beforeEach(async () => {
    common = { getConfig: jest.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [EbpService, { provide: CommonService, useValue: common }],
    }).compile();
    service = module.get(EbpService);
  });

  it('should read the five EBP parameters and fail without connecting when one is missing', async () => {
    common.getConfig.mockImplementation(async (name: string) => {
      if (name === 'EBP_PASSWORD') throw new NotFoundException(`Paramètre ${name} introuvable en base`);
      return 'value';
    });
    await expect(service.query('SELECT 1', [])).rejects.toBeInstanceOf(NotFoundException);
    expect(common.getConfig.mock.calls.map(([name]) => name))
      .toEqual(['EBP_HOST', 'EBP_PORT', 'EBP_USERNAME', 'EBP_PASSWORD', 'EBP_DATABASE']);
  });

  it('onModuleDestroy should do nothing when no connection was opened', async () => {
    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });
});
