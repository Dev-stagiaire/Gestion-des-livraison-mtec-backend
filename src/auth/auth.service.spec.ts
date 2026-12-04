import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { UserService } from '../user/user.service';
import { Generic } from '../generic/generic.service';
import { User } from '../user/entities/user.entity';

describe('AuthService', () => {
  let service: AuthService;
  let users: { findByEmail: jest.Mock; findById: jest.Mock };
  let jwt: { signAsync: jest.Mock };
  let user: User;

  beforeAll(async () => {
    user = Object.assign(new User(), {
      id: 34, email: 'rivo@example.com', first_name: 'Rivo', last_name: 'Rakoto', phone: '034',
      password: await bcrypt.hash('secret', 4), otp_token: '123456', is_active: true,
    });
  });

  beforeEach(async () => {
    users = { findByEmail: jest.fn().mockResolvedValue(user), findById: jest.fn().mockResolvedValue(user) };
    jwt = { signAsync: jest.fn().mockResolvedValue('signed.jwt') };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        Generic,
        { provide: UserService, useValue: users },
        { provide: JwtService, useValue: jwt },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  describe('login', () => {
    it('should return a token and the user without password nor OTP', async () => {
      const result = await service.login('rivo@example.com', 'secret');
      expect(jwt.signAsync).toHaveBeenCalledWith({ sub: 34, username: 'Rivo' });
      expect(result.access_token).toBe('signed.jwt');
      expect(result.user).toEqual(expect.objectContaining({ id: 34, email: 'rivo@example.com', first_name: 'Rivo' }));
      expect(result.user).not.toHaveProperty('password');
      expect(result.user).not.toHaveProperty('otp_token');
    });

    it('should throw UnauthorizedException for a wrong password', async () => {
      await expect(service.login('rivo@example.com', 'wrong')).rejects.toBeInstanceOf(UnauthorizedException);
      expect(jwt.signAsync).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException for an unknown email (current behaviour)', async () => {
      users.findByEmail.mockResolvedValue(null);
      await expect(service.login('nobody@example.com', 'secret')).rejects.toBeInstanceOf(NotFoundException);
    });

    // Comportement douteux (rapporté, non corrigé) : 404 pour un email inconnu et 401 pour un mauvais mot de passe
    // permettent de savoir quels emails ont un compte ; on attendrait 401 dans les deux cas
    it.failing('should answer an unknown email like a wrong password (401)', async () => {
      users.findByEmail.mockResolvedValue(null);
      await expect(service.login('nobody@example.com', 'secret')).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('getMe', () => {
    it('should return the connected user without secrets', async () => {
      const me = await service.getMe(34);
      expect(me).toEqual(expect.objectContaining({ id: 34, email: 'rivo@example.com' }));
      expect(me).not.toHaveProperty('password');
    });

    it('should throw NotFoundException when the account no longer exists', async () => {
      users.findById.mockResolvedValue(null);
      await expect(service.getMe(34)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
