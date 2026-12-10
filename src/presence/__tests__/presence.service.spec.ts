import { PresenceService } from '../presence.service';
import { InMemoryPresenceStore } from '../presence.store';

describe('PresenceService', () => {
  let service: PresenceService;

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-10T08:00:00.000Z') });
    service = new PresenceService(new InMemoryPresenceStore());
  });

  afterEach(() => jest.useRealTimers());

  it('should return offline and lastSeenAt null for a driver never seen', async () => {
    expect(await service.getStatus(12)).toEqual({
      driverId: '12',
      online: false,
      lastSeenAt: null,
    });
  });

  it('should keep the driver online until his last socket is closed', async () => {
    await service.connect(12, 'a');
    await service.connect(12, 'b');

    expect(await service.disconnect(12, 'a')).toBeNull();
    expect((await service.getStatus(12)).online).toBe(true);

    jest.setSystemTime(new Date('2026-12-10T08:05:00.000Z'));
    expect(await service.disconnect(12, 'b')).toEqual({
      driverId: '12',
      online: false,
      lastSeenAt: '2026-12-10T08:05:00.000Z',
    });
  });

  it('should update lastSeenAt on heartbeat without changing online', async () => {
    await service.connect(12, 'a');
    jest.setSystemTime(new Date('2026-12-10T08:01:00.000Z'));

    await service.heartbeat(12);

    expect(await service.getStatus(12)).toEqual({
      driverId: '12',
      online: true,
      lastSeenAt: '2026-12-10T08:01:00.000Z',
    });
  });

  it('should not create a status on heartbeat of an unknown driver', async () => {
    await service.heartbeat(99);
    expect((await service.getStatus(99)).lastSeenAt).toBeNull();
  });
});
