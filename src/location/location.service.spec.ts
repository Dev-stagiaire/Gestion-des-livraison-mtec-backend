import { NotFoundException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { of } from 'rxjs';
import { LocationService } from './location.service';

describe('LocationService', () => {
  let service: LocationService;
  const httpService = { get: jest.fn() };

  beforeEach(async () => {
    Object.assign(process.env, { MTEC_ENDPOINT: 'http://mtec', MTEC_API: 'api', MTEC_KEY: 'key', MTEC_COMMAND: 'cmd' });
    // Réponse M-Tec : comptes et leurs objets
    httpService.get.mockReturnValue(of({ data: [
      { email: 'a@test.mg', objects: [{ name: 'Isuzu NPR', lat: -18.9, lng: 47.5, speed: 40, params: { odometer: 1200 } }] },
      { email: 'b@test.mg', objects: [{ name: 'Canter', lat: -19, lng: 47 }] },
    ] }));

    const module: TestingModule = await Test.createTestingModule({
      providers: [LocationService, { provide: HttpService, useValue: httpService }],
    }).compile();

    service = module.get<LocationService>(LocationService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should find the object by name and extract its fields', async () => {
    await expect(service.getLocation('Canter')).resolves.toEqual({ lat: -19, lng: 47 });
    await expect(service.getOdometer('Isuzu NPR')).resolves.toEqual({ odometer: 1200 });
  });

  it('should throw NotFoundException for an unknown object', async () => {
    await expect(service.getSpeed('Inconnu')).rejects.toBeInstanceOf(NotFoundException);
  });
});
