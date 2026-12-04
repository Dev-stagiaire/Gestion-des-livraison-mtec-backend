import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { MailService } from './common/mail/mail.service';
import { Generic } from './generic/generic.service';
import { User } from './user/entities/user.entity';
import { IS_PUBLIC_KEY } from './common/decorators/public.decorator';

describe('AppController', () => {
  let appController: AppController;
  let mail: { sendMail: jest.Mock };

  beforeEach(async () => {
    mail = { sendMail: jest.fn().mockResolvedValue({ accepted: ['a@example.com'] }) };
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        Generic,
        { provide: MailService, useValue: mail },
        { provide: getRepositoryToken(User), useValue: {} },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  it('getHello should return the greeting followed by a 5-digit number', () => {
    expect(appController.getHello()).toMatch(/^Dà jià hao M-TEC!\d{5}$/);
  });

  it('sendMail should delegate to MailService', async () => {
    const dto = { sendTo: 'a@example.com', subject: 'Test', template: 'welcome', context: {} };
    await expect(appController.sendMail(dto)).resolves.toEqual({ accepted: ['a@example.com'] });
    expect(mail.sendMail).toHaveBeenCalledWith(dto);
  });

  // Comportement douteux (rapporté, non corrigé) : POST /send/mail est public, n'importe qui peut envoyer un mail
  it.failing('POST /send/mail should require authentication', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, AppController.prototype.sendMail)).toBeUndefined();
  });
});
