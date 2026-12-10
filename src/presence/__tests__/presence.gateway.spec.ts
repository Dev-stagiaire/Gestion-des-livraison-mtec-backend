import { JwtService } from '@nestjs/jwt';
import { Repository } from 'typeorm';
import { User } from '../../user/entities/user.entity';
import {
  MANAGERS_ROOM,
  PresenceGateway,
  PresenceServer,
  PresenceSocket,
} from '../presence.gateway';
import { PresenceService } from '../presence.service';
import { InMemoryPresenceStore } from '../presence.store';

type Listener = () => void;

// Socket simulée : jeton du handshake, rooms rejointes, écouteurs (heartbeat)
const buildSocket = (id: string, token?: string) => {
  const listeners = new Map<string, Listener>();
  const socket = {
    id,
    connected: true,
    handshake: { auth: token === undefined ? {} : { token } },
    data: {} as { driverId?: number },
    rooms: new Set<string>(),
    join: jest.fn(function (this: { rooms: Set<string> }, room: string) {
      this.rooms.add(room);
    }),
    disconnect: jest.fn(),
    on: jest.fn((event: string, listener: Listener) =>
      listeners.set(event, listener),
    ),
    trigger: (event: string) => listeners.get(event)?.(),
  };
  return socket;
};
const asSocket = (socket: ReturnType<typeof buildSocket>) =>
  socket as unknown as PresenceSocket;

const users: Record<string, Partial<User>> = {
  driver: {
    id: 34,
    is_active: true,
    role: { name: 'DRIVER' } as User['role'],
    driver: { id: 12 } as User['driver'],
  },
  driver2: {
    id: 35,
    is_active: true,
    role: { name: 'DRIVER' } as User['role'],
    driver: { id: 13 } as User['driver'],
  },
  manager: {
    id: 40,
    is_active: true,
    role: { name: 'RESPONSABLE' } as User['role'],
    driver: null,
  },
  client: {
    id: 41,
    is_active: true,
    role: { name: 'CLIENT' } as User['role'],
    driver: null,
  },
};

describe('PresenceGateway', () => {
  let gateway: PresenceGateway;
  let service: PresenceService;
  let emit: jest.Mock;
  let to: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-10T08:00:00.000Z') });
    // Jeton simulé : son texte est la clé de l'utilisateur ; « bad » : signature invalide
    const jwt = {
      verifyAsync: jest.fn((token: string) =>
        users[token]
          ? Promise.resolve({ sub: users[token].id, iat: 1 })
          : Promise.reject(new Error('invalid signature')),
      ),
    };
    const userRepository = {
      findOne: jest.fn(({ where }: { where: { id: number } }) =>
        Promise.resolve(
          Object.values(users).find((user) => user.id === where.id) ?? null,
        ),
      ),
    };
    service = new PresenceService(new InMemoryPresenceStore());
    gateway = new PresenceGateway(
      jwt as unknown as JwtService,
      service,
      userRepository as unknown as Repository<User>,
    );
    emit = jest.fn();
    to = jest.fn(() => ({ emit }));
    gateway.server = { to } as unknown as PresenceServer;
  });

  afterEach(() => jest.useRealTimers());

  it('should set a valid driver online and send presence:update to the managers only', async () => {
    const socket = buildSocket('s1', 'driver');
    await gateway.handleConnection(asSocket(socket));

    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(await service.getStatus(12)).toEqual({
      driverId: '12',
      online: true,
      lastSeenAt: '2026-12-10T08:00:00.000Z',
    });
    expect(to).toHaveBeenCalledWith(MANAGERS_ROOM);
    expect(emit).toHaveBeenCalledWith('presence:update', {
      driverId: '12',
      online: true,
      lastSeenAt: '2026-12-10T08:00:00.000Z',
    });
  });

  it.each([
    ['an invalid token', 'bad'],
    ['no token', undefined],
  ])(
    'should disconnect a socket with %s and change no status',
    async (_, token) => {
      const socket = buildSocket('s1', token);
      await gateway.handleConnection(asSocket(socket));

      expect(socket.disconnect).toHaveBeenCalledWith(true);
      expect(emit).not.toHaveBeenCalled();
      expect((await service.getStatus(12)).lastSeenAt).toBeNull();
    },
  );

  it('should refuse a role that is neither driver nor manager', async () => {
    const socket = buildSocket('s1', 'client');
    await gateway.handleConnection(asSocket(socket));
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(socket.join).not.toHaveBeenCalled();
  });

  it('should put a manager in the managers room, and never a driver', async () => {
    const manager = buildSocket('m1', 'manager');
    const driver = buildSocket('d1', 'driver2');
    await gateway.handleConnection(asSocket(manager));
    await gateway.handleConnection(asSocket(driver));

    expect(manager.rooms.has(MANAGERS_ROOM)).toBe(true);
    expect(driver.rooms.size).toBe(0);
    // Toutes les diffusions passent par la room des responsables : un chauffeur ne reçoit pas les statuts des autres
    expect(to.mock.calls.every(([room]) => room === MANAGERS_ROOM)).toBe(true);
  });

  it('should keep the driver online while one of his two sockets is open, then set him offline with lastSeenAt', async () => {
    const first = buildSocket('s1', 'driver');
    const second = buildSocket('s2', 'driver');
    await gateway.handleConnection(asSocket(first));
    await gateway.handleConnection(asSocket(second));
    emit.mockClear();

    await gateway.handleDisconnect(asSocket(first));
    expect((await service.getStatus(12)).online).toBe(true);
    expect(emit).not.toHaveBeenCalled();

    jest.setSystemTime(new Date('2026-12-10T08:10:00.000Z'));
    await gateway.handleDisconnect(asSocket(second));
    const offline = {
      driverId: '12',
      online: false,
      lastSeenAt: '2026-12-10T08:10:00.000Z',
    };
    expect(await service.getStatus(12)).toEqual(offline);
    expect(emit).toHaveBeenCalledWith('presence:update', offline);
  });

  it('should update lastSeenAt on heartbeat without emitting', async () => {
    const socket = buildSocket('s1', 'driver');
    await gateway.handleConnection(asSocket(socket));
    emit.mockClear();

    jest.setSystemTime(new Date('2026-12-10T08:02:00.000Z'));
    socket.trigger('presence:heartbeat');
    await Promise.resolve();

    expect((await service.getStatus(12)).lastSeenAt).toBe(
      '2026-12-10T08:02:00.000Z',
    );
    expect(emit).not.toHaveBeenCalled();
  });

  it('should not count a socket closed during the token check', async () => {
    const socket = buildSocket('s1', 'driver');
    socket.connected = false;
    await gateway.handleConnection(asSocket(socket));
    expect((await service.getStatus(12)).online).toBe(false);
  });
});
