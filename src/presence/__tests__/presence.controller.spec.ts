import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { UserService } from '../../user/user.service';
import { PresenceController } from '../presence.controller';
import { PresenceService } from '../presence.service';
import { InMemoryPresenceStore } from '../presence.store';

describe('PresenceController', () => {
  let service: PresenceService;
  let controller: PresenceController;

  beforeEach(() => {
    service = new PresenceService(new InMemoryPresenceStore());
    controller = new PresenceController(service);
  });

  it('should return the status of the driver', async () => {
    await service.connect(12, 's1');
    expect(await controller.getDriver(12)).toEqual(
      expect.objectContaining({ driverId: '12', online: true }),
    );
    expect(await controller.getDriver(99)).toEqual({
      driverId: '99',
      online: false,
      lastSeenAt: null,
    });
  });

  // RolesGuard global (existant) : false → 403 Forbidden renvoyé par Nest
  it.each([
    ['RESPONSABLE', true],
    ['ADMIN', true],
    ['DRIVER', false],
    ['PLANIFICATEUR', false],
  ])('should give the role %s access: %s', async (role, allowed) => {
    const users = {
      findById: jest.fn().mockResolvedValue({ id: 1, role: { name: role } }),
    };
    const guard = new RolesGuard(
      new Reflector(),
      users as unknown as UserService,
    );
    const context = {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- référence lue par le Reflector, jamais appelée
      getHandler: () => PresenceController.prototype.getDriver,
      getClass: () => PresenceController,
      switchToHttp: () => ({ getRequest: () => ({ user: { sub: 1 } }) }),
    } as unknown as ExecutionContext;

    expect(await guard.canActivate(context)).toBe(allowed);
  });
});
