import { MailerService } from '@nestjs-modules/mailer';
import { Test, TestingModule } from '@nestjs/testing';
import { MailService } from './mail.service';

describe('MailService', () => {
  let service: MailService;
  let mailer: { sendMail: jest.Mock };

  beforeEach(async () => {
    mailer = { sendMail: jest.fn().mockResolvedValue({ messageId: '1' }) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [MailService, { provide: MailerService, useValue: mailer }],
    }).compile();
    service = module.get(MailService);
    jest.spyOn(console, 'dir').mockImplementation(() => undefined);
  });

  it('should send the template with its context', async () => {
    await service.sendMail({ sendTo: 'a@example.com', subject: 'Bienvenue', template: 'welcome', context: { name: 'Rivo' } });
    expect(mailer.sendMail).toHaveBeenCalledWith({
      to: 'a@example.com', subject: 'Bienvenue', template: 'welcome', context: { context: { name: 'Rivo' } },
    });
  });

  it('should parse a context sent as JSON text', async () => {
    await service.sendMail({ sendTo: 'a@example.com', subject: 's', template: 't', context: '{"name":"Rivo"}' as never });
    expect(mailer.sendMail).toHaveBeenCalledWith(expect.objectContaining({ context: { context: { name: 'Rivo' } } }));
  });

  it('should reject an invalid JSON context without sending', async () => {
    await expect(service.sendMail({ sendTo: 'a@example.com', subject: 's', template: 't', context: '{bad' as never }))
      .rejects.toBeInstanceOf(SyntaxError);
    expect(mailer.sendMail).not.toHaveBeenCalled();
  });

  it('should propagate the mailer errors', async () => {
    mailer.sendMail.mockRejectedValue(new Error('SMTP down'));
    await expect(service.sendMail({ sendTo: 'a@example.com', subject: 's', template: 't', context: {} })).rejects.toThrow('SMTP down');
  });
});
