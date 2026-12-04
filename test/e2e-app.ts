import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DeliveryNoteService } from '../src/delivery-note/delivery-note.service';
import { EbpService } from '../src/ebp/ebp/ebp.service';
import { MailService } from '../src/common/mail/mail.service';
import { ReferentialsService } from '../src/referentials/referentials.service';
import { SYSTEM_REFERENTIALS } from '../src/referentials/referential-codes.const';

/** Mocks shared by the e2e files: the real EBP (SQL Server) and SMTP server are never called. */
export const ebpQuery = jest.fn();
export const sendMail = jest.fn().mockResolvedValue({ accepted: [] });

/**
 * Ids of the system referential values in the test database (created when the application starts):
 * ref(REFERENTIAL.DELIVERY_STATUS, 'PLANNED') → id. Statuses, priorities and types are no longer fixed ids.
 */
export async function loadRefs(app: INestApplication) {
  const referentials = app.get(ReferentialsService);
  const ids = new Map<string, number>();
  for (const referential of SYSTEM_REFERENTIALS) {
    const { data } = await referentials.findValuesByCode(referential.code);
    for (const value of data) ids.set(`${referential.code}:${value.code}`, value.id);
  }
  return (referentialCode: string, valueCode: string): number => {
    const id = ids.get(`${referentialCode}:${valueCode}`);
    if (id === undefined) throw new Error(`Missing referential value ${referentialCode}:${valueCode}`);
    return id;
  };
}

/** The whole application, configured exactly like main.ts, on the test database (see setup-e2e-env.ts). */
export async function createApp(): Promise<INestApplication<App>> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EbpService)
    .useValue({ query: ebpQuery, onModuleDestroy: jest.fn() })
    .overrideProvider(MailService)
    .useValue({ sendMail })
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
  configureApp(app);
  await app.init();
  // The EBP synchronisation cron must never run against the test database.
  app.get(DeliveryNoteService).stopSync();
  return app;
}
