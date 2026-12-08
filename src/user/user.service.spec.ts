import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { UserService } from './user.service';
import { User } from './entities/user.entity';
import { Role } from '../role/entities/role.entity';
import { ResetTokens } from '../reset_tokens/entities/reset-tokens.entity';
import { Customer } from '../customer/entities/customer.entity';
import { Driver } from '../drivers/entities/driver.entity';
import { MailService } from '../common/mail/mail.service';
import { Generic } from '../generic/generic.service';
import { RoleService } from '../role/role.service';
import { CreateUserDto } from './dto/create-user.dto';

describe('UserService', () => {
  let service: UserService;
  let userRepository: { findOne: jest.Mock; existsBy: jest.Mock; manager: { transaction: jest.Mock } };
  let customerRepository: { findOne: jest.Mock };
  let driverRepository: { findOne: jest.Mock };
  let manager: { save: jest.Mock };
  let sendVerificationLink: jest.SpyInstance;
  let module_: TestingModule;

  const dto = (overrides: Partial<CreateUserDto> = {}): CreateUserDto =>
    Object.assign(new CreateUserDto(), {
      first_name: 'Lova',
      email: 'lova@example.com',
      phone: '0340000000',
      ...overrides,
    });

  beforeEach(async () => {
    // Saves inside the transaction: a new user gets id 50, the other entities keep theirs.
    manager = { save: jest.fn(async (entity: { id?: number }) => Object.assign(entity, { id: entity.id ?? 50 })) };
    userRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      existsBy: jest.fn().mockResolvedValue(false),
      manager: { transaction: jest.fn(async (work: (m: typeof manager) => unknown) => work(manager)) },
    };
    customerRepository = { findOne: jest.fn().mockResolvedValue(null) };
    driverRepository = { findOne: jest.fn().mockResolvedValue(null) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        { provide: getRepositoryToken(User), useValue: userRepository },
        { provide: getRepositoryToken(Role), useValue: {} },
        { provide: getRepositoryToken(ResetTokens), useValue: {} },
        { provide: getRepositoryToken(Customer), useValue: customerRepository },
        { provide: getRepositoryToken(Driver), useValue: driverRepository },
        { provide: MailService, useValue: { sendMail: jest.fn() } },
        { provide: Generic, useValue: { transfert: new Generic().transfert, hasher: jest.fn().mockResolvedValue('hash'), generateOtp: jest.fn().mockReturnValue('123456') } },
        { provide: RoleService, useValue: { findById: jest.fn() } },
      ],
    }).compile();

    module_ = module;
    service = module.get(UserService);
    sendVerificationLink = jest.spyOn(service, 'SendVerificationLink').mockResolvedValue('mail sent');
    jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
  });

  describe('create', () => {
    it('should create an inactive account and send the activation link', async () => {
      await expect(service.create(dto())).resolves.toBe('mail sent');

      const savedUser = manager.save.mock.calls[0][0] as User;
      expect(savedUser).toBeInstanceOf(User);
      expect(savedUser.is_active).toBe(false);
      expect(manager.save).toHaveBeenCalledTimes(1);
      expect(sendVerificationLink).toHaveBeenCalledWith(50, 'item', 'Activate_account', expect.any(String), 'lova@example.com');
    });

    it('should link the new account to the customer in the same transaction', async () => {
      const customer = Object.assign(new Customer(), { id: 7, userId: null });
      customerRepository.findOne.mockResolvedValue(customer);

      await service.create(dto({ customerId: 7 }));

      expect(customerRepository.findOne).toHaveBeenCalledWith({ where: { id: 7 } });
      expect(userRepository.manager.transaction).toHaveBeenCalledTimes(1);
      expect(manager.save).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 7, userId: 50 }));
    });

    it('should link the new account to the driver in the same transaction', async () => {
      const driver = Object.assign(new Driver(), { id: 3, userId: null });
      driverRepository.findOne.mockResolvedValue(driver);

      await service.create(dto({ driverId: 3 }));

      expect(manager.save).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 3, userId: 50 }));
    });

    it('should throw ConflictException and create nothing when the email already exists', async () => {
      userRepository.findOne.mockResolvedValue(Object.assign(new User(), { id: 1 }));

      await expect(service.create(dto())).rejects.toThrow(new ConflictException('Email already exists'));
      expect(userRepository.manager.transaction).not.toHaveBeenCalled();
    });

    it('should throw ConflictException and create nothing when the phone already exists', async () => {
      userRepository.existsBy.mockResolvedValue(true);

      await expect(service.create(dto())).rejects.toThrow(new ConflictException('Phone already exists'));
      expect(userRepository.manager.transaction).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when both a customer and a driver are given', async () => {
      await expect(service.create(dto({ customerId: 7, driverId: 3 }))).rejects.toThrow(BadRequestException);
      expect(userRepository.manager.transaction).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException and create nothing when the customer does not exist', async () => {
      await expect(service.create(dto({ customerId: 99 }))).rejects.toThrow(new NotFoundException('Client introuvable'));
      expect(userRepository.manager.transaction).not.toHaveBeenCalled();
      expect(sendVerificationLink).not.toHaveBeenCalled();
    });

    it('should throw ConflictException and create nothing when the customer already has an account', async () => {
      customerRepository.findOne.mockResolvedValue(Object.assign(new Customer(), { id: 7, userId: 12 }));

      await expect(service.create(dto({ customerId: 7 }))).rejects.toThrow(
        new ConflictException('Ce client a déjà un compte utilisateur'),
      );
      expect(userRepository.manager.transaction).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when the driver does not exist', async () => {
      await expect(service.create(dto({ driverId: 99 }))).rejects.toThrow(new NotFoundException('Chauffeur introuvable'));
      expect(userRepository.manager.transaction).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when the driver already has an account', async () => {
      driverRepository.findOne.mockResolvedValue(Object.assign(new Driver(), { id: 3, userId: 12 }));

      await expect(service.create(dto({ driverId: 3 }))).rejects.toThrow(
        new ConflictException('Ce chauffeur a déjà un compte utilisateur'),
      );
      expect(userRepository.manager.transaction).not.toHaveBeenCalled();
    });

    it('should not send the activation link when the transaction fails', async () => {
      customerRepository.findOne.mockResolvedValue(Object.assign(new Customer(), { id: 7, userId: null }));
      userRepository.manager.transaction.mockRejectedValue(new Error('deadlock'));

      await expect(service.create(dto({ customerId: 7 }))).rejects.toThrow('deadlock');
      expect(sendVerificationLink).not.toHaveBeenCalled();
    });
  });

  describe('SendVerificationLink (change_password)', () => {
    let resetTokens: { save: jest.Mock; manager: { transaction: jest.Mock } };
    let tokenManager: { save: jest.Mock; delete: jest.Mock };
    let mail: { sendMail: jest.Mock };
    const previous = (item: string) => ({ id: 3, item, hash_token: 'old-hash', expired_at: new Date(Date.now() + 60000) });

    beforeEach(() => {
      sendVerificationLink.mockRestore();
      tokenManager = { save: jest.fn(), delete: jest.fn() };
      resetTokens = Object.assign(module_.get(getRepositoryToken(ResetTokens)), {
        save: jest.fn(),
        target: ResetTokens,
        manager: { transaction: jest.fn(async (work: (m: typeof tokenManager) => unknown) => work(tokenManager)) },
      });
      mail = module_.get(MailService);
      jest.spyOn(service, 'findById').mockResolvedValue(Object.assign(new User(), { id: 8, first_name: 'Lova', email: 'lova@example.com' }));
      jest.spyOn(console, 'dir').mockImplementation(() => undefined);
    });

    it('should replace a still valid token that carries another password', async () => {
      jest.spyOn(service, 'findUserResetTokens').mockResolvedValue(previous('ancien-mdp') as never);
      await service.SendVerificationLink(8, 'nouveau-mdp', 'change_password', 'http://api/user/change/password/8?token=');
      expect(tokenManager.save).toHaveBeenCalledWith(expect.objectContaining({ item: 'nouveau-mdp', context: 'change_password' }));
      expect(tokenManager.delete).toHaveBeenCalledWith(ResetTokens, 3);
      expect(mail.sendMail).toHaveBeenCalledWith(expect.objectContaining({
        template: 'reset-password',
        context: expect.objectContaining({ reset_url: 'http://api/user/change/password/8?token=hash' }),
      }));
    });

    it('should resend the same link when the password asked is unchanged', async () => {
      jest.spyOn(service, 'findUserResetTokens').mockResolvedValue(previous('nouveau-mdp') as never);
      await service.SendVerificationLink(8, 'nouveau-mdp', 'change_password', 'http://api/?token=');
      expect(tokenManager.save).not.toHaveBeenCalled();
      expect(mail.sendMail).toHaveBeenCalledWith(expect.objectContaining({ context: expect.objectContaining({ reset_url: 'http://api/?token=old-hash' }) }));
    });
  });
});
