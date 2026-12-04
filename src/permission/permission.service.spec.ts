import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { PermissionService } from './permission.service';
import { Permission } from './entities/permission.entity';
import { Generic } from '../generic/generic.service';

describe('PermissionService', () => {
  let service: PermissionService;
  let permissions: { save: jest.Mock; findOne: jest.Mock; findAndCount: jest.Mock };

  beforeEach(async () => {
    permissions = {
      save: jest.fn(async (p: Permission) => ({ ...p, id: p.id ?? 1 })),
      findOne: jest.fn().mockResolvedValue(null),
      findAndCount: jest.fn().mockResolvedValue([[Object.assign(new Permission(), { id: 1, name: 'CREATE_USER' })], 1]),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [PermissionService, Generic, { provide: getRepositoryToken(Permission), useValue: permissions }],
    }).compile();
    service = module.get(PermissionService);
  });

  it('create should save the permission name', async () => {
    await service.create({ name: 'CREATE_DELIVERY' });
    expect(permissions.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'CREATE_DELIVERY' }));
  });

  it('findAll should page with the roles', async () => {
    const result = await service.findAll({ limit: 10, offset: 0 } as never);
    expect(permissions.findAndCount).toHaveBeenCalledWith({ relations: { roles: true }, take: 10, skip: 0 });
    expect(result).toEqual({ data: [expect.objectContaining({ name: 'CREATE_USER' })], count: 1 });
  });

  it('findById should throw NotFoundException', async () => {
    await expect(service.findById(99)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('update should change the name', async () => {
    permissions.findOne.mockResolvedValue(Object.assign(new Permission(), { id: 1, name: 'OLD' }));
    await service.update(1, { name: 'NEW' });
    expect(permissions.save).toHaveBeenCalledWith(expect.objectContaining({ id: 1, name: 'NEW' }));
  });

  it('remove should mark the permission deleted', async () => {
    permissions.findOne.mockResolvedValue(Object.assign(new Permission(), { id: 1, name: 'OLD' }));
    await expect(service.remove(1)).resolves.toBe(true);
    expect(permissions.save).toHaveBeenCalledWith(expect.objectContaining({ is_deleted: true }));
  });

  it('remove should throw NotFoundException for an unknown permission', async () => {
    await expect(service.remove(99)).rejects.toBeInstanceOf(NotFoundException);
  });
});
