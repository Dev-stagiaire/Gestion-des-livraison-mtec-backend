import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RoleService } from './role.service';
import { Role } from './entities/role.entity';
import { PermissionService } from '../permission/permission.service';
import { Permission } from '../permission/entities/permission.entity';
import { Generic } from '../generic/generic.service';

const permission = (id: number) => Object.assign(new Permission(), { id, name: `P${id}` });

describe('RoleService', () => {
  let service: RoleService;
  let roles: { save: jest.Mock; findOne: jest.Mock; findAndCount: jest.Mock };
  let permissions: { findById: jest.Mock };

  beforeEach(async () => {
    roles = {
      save: jest.fn(async (r: Role) => ({ ...r, id: r.id ?? 2 })),
      findOne: jest.fn().mockResolvedValue(null),
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
    };
    permissions = {
      findById: jest.fn(async (id: number) => {
        if (id === 99) throw new NotFoundException('Permission not found');
        return permission(id);
      }),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RoleService,
        Generic,
        { provide: PermissionService, useValue: permissions },
        { provide: getRepositoryToken(Role), useValue: roles },
      ],
    }).compile();
    service = module.get(RoleService);
  });

  it('create should save the role with its permissions', async () => {
    await service.create({ name: 'Planificateur', permission_ids: [1, 2] });
    expect(roles.save).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Planificateur', permissions: [expect.objectContaining({ id: 1 }), expect.objectContaining({ id: 2 })],
    }));
  });

  it('create should fail with NotFoundException for an unknown permission', async () => {
    await expect(service.create({ name: 'X', permission_ids: [1, 99] })).rejects.toBeInstanceOf(NotFoundException);
    expect(roles.save).not.toHaveBeenCalled();
  });

  it('findById should throw NotFoundException', async () => {
    await expect(service.findById(5)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('findByName should throw NotFoundException (never returns null)', async () => {
    await expect(service.findByName('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('update should replace the name and the permissions', async () => {
    roles.findOne.mockResolvedValue(Object.assign(new Role(), { id: 2, name: 'Old', permissions: [permission(1)] }));
    await service.update(2, { name: 'New', permission_ids: [3] });
    expect(roles.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'New', permissions: [expect.objectContaining({ id: 3 })] }));
  });

  it('remove should mark the role deleted', async () => {
    roles.findOne.mockResolvedValue(Object.assign(new Role(), { id: 2, name: 'Old', permissions: [] }));
    await expect(service.remove(2)).resolves.toBe(true);
    expect(roles.save).toHaveBeenCalledWith(expect.objectContaining({ is_deleted: true }));
  });
});
