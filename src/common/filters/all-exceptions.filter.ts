import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Request } from 'express';

/**
 * Journal de toutes les erreurs de l'API (enregistré dans app.setup.ts) : route, statut, message, utilisateur.
 * - 4xx (validation, 403 permission, 404, 409…) : warn, avec le message renvoyé au client ;
 * - 5xx et erreurs inattendues (ex. contrainte PostgreSQL) : error, avec la pile.
 * La réponse au client ne change pas (BaseExceptionFilter). Le corps de la requête n'est jamais journalisé (mots de passe).
 */
@Catch()
export class AllExceptionsFilter extends BaseExceptionFilter {

  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {

      const request = host.switchToHttp().getRequest<Request & { user?: { sub?: number } }>();
      const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
      const route = `${request.method} ${request.originalUrl}`;
      const userId = request.user?.sub ?? 'anonyme';

      if (status >= 500) {
          this.logger.error(`${route} → ${status} (utilisateur ${userId}) : ${this.messageOf(exception)}`, (exception as Error)?.stack);
      } else {
          this.logger.warn(`${route} → ${status} (utilisateur ${userId}) : ${this.messageOf(exception)}`);
      }

      super.catch(exception, host);
  }

  // Message renvoyé au client (tableau des erreurs de validation compris), sinon message de l'erreur
  private messageOf(exception: unknown): string {
      if (exception instanceof HttpException) {
          const response = exception.getResponse();
          const message = typeof response === 'string' ? response : (response as { message?: unknown }).message;
          return Array.isArray(message) ? message.join(' ; ') : String(message ?? exception.message);
      }
      // Erreur PostgreSQL (QueryFailedError) : detail précise la contrainte, ex. « La clé (phone)=(…) existe déjà »
      const detail = (exception as { detail?: string })?.detail;
      const message = exception instanceof Error ? exception.message : String(exception);
      return detail ? `${message} (${detail})` : message;
  }
}
