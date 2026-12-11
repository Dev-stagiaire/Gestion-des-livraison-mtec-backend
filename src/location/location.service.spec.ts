import { InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { AxiosError } from 'axios';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';
import { LocationService } from './location.service';

describe('LocationService', () => {
  let service: LocationService;
  const httpService = { get: jest.fn() };

  beforeEach(async () => {
    httpService.get.mockReset();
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

  it('should convert the M-Tec strings to numbers and keep only the useful fields', async () => {
    httpService.get.mockReturnValue(of({ data: [{ objects: [
      { name: 'Canter', lat: '-19.5', lng: '47.25', speed: '42', angle: '180', dt_tracker: '2026-12-10 08:15:00', loc_valid: '0', params: { iccid: 'x' } },
      { name: 'Sans GPS', lat: '', lng: '47' },
    ] }] }));

    const positions = await service.getPositions(['Canter ', 'Sans GPS', 'Inconnu']);

    expect([...positions.entries()]).toEqual([
      ['Canter', { lat: -19.5, lng: 47.25, speed: 42, angle: 180, trackedAt: '2026-12-10T08:15:00.000Z', locValid: false }],
    ]);
  });

  it('should call M-Tec once per period for all the vehicles and users, and retry after a failure', async () => {
    await service.getLocation('Canter');
    await Promise.all([service.getPositions(['Canter']), service.getSpeed('Isuzu NPR')]);
    expect(httpService.get).toHaveBeenCalledTimes(1);

    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 20_001);
    await service.getLocation('Canter');
    expect(httpService.get).toHaveBeenCalledTimes(2);
    jest.restoreAllMocks();
  });

  it('should not keep a failed M-Tec call', async () => {
    httpService.get.mockReturnValueOnce(throwError(() => new AxiosError('down')));
    await expect(service.getLocation('Canter')).rejects.toBeInstanceOf(InternalServerErrorException);
    await expect(service.getLocation('Canter')).resolves.toEqual({ lat: -19, lng: 47 });
  });

  it('should throw NotFoundException for an unknown object', async () => {
    await expect(service.getSpeed('Inconnu')).rejects.toBeInstanceOf(NotFoundException);
  });
});
