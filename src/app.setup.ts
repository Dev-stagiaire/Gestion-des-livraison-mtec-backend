import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { HttpAdapterHost } from '@nestjs/core';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

/**
 * Global application configuration, shared by main.ts and the e2e tests.
 * Must be called BEFORE app.init() / app.listen(): pipes registered after routes
 * are built are silently ignored.
 */
export function configureApp(app: INestApplication): INestApplication {
  app.enableCors();
  // Express default is 100 kB: too small for a CSV import of up to 1000 rows.
  (app as NestExpressApplication).useBodyParser('json', { limit: '2mb' });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
    }),
  );
  // Journal de toutes les erreurs (route, statut, message, utilisateur) : common/filters/all-exceptions.filter.ts
  app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost).httpAdapter));
  return app;
}
