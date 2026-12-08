import { ArgumentsHost, BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';

const buildHost = (user?: { sub: number }) => ({
  switchToHttp: () => ({
    getRequest: () => ({ method: 'POST', originalUrl: '/user/create', user }),
    getResponse: () => ({}),
  }),
  getType: () => 'http',
  getArgs: () => [],
  getArgByIndex: (index: number) => (index === 1 ? {} : undefined), // 1 : réponse HTTP
}) as unknown as ArgumentsHost;

describe('AllExceptionsFilter', () => {
  let httpAdapter: { reply: jest.Mock; isHeadersSent: jest.Mock; end: jest.Mock };
  let filter: AllExceptionsFilter;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    httpAdapter = { reply: jest.fn(), isHeadersSent: jest.fn(() => false), end: jest.fn() };
    filter = new AllExceptionsFilter(httpAdapter as never);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('should log a 4xx as a warning with the route, the user and the validation messages', () => {
    filter.catch(new BadRequestException(['phone must be a string', 'email must be an email']), buildHost({ sub: 7 }));

    expect(warn).toHaveBeenCalledWith('POST /user/create → 400 (utilisateur 7) : phone must be a string ; email must be an email');
    expect(error).not.toHaveBeenCalled();
    // Réponse inchangée (BaseExceptionFilter)
    expect(httpAdapter.reply).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ statusCode: 400 }), 400);
  });

  it('should log a permission refusal for an anonymous request', () => {
    filter.catch(new ForbiddenException('Forbidden resource'), buildHost());

    expect(warn).toHaveBeenCalledWith('POST /user/create → 403 (utilisateur anonyme) : Forbidden resource');
  });

  it('should log an unexpected error as an error with the PostgreSQL detail and the stack, and answer 500', () => {
    const dbError = Object.assign(new Error('duplicate key value violates unique constraint'), {
      detail: 'La clé « (phone)=(0349948512) » existe déjà.',
    });

    filter.catch(dbError, buildHost({ sub: 1 }));

    expect(error).toHaveBeenCalledWith(
      'POST /user/create → 500 (utilisateur 1) : duplicate key value violates unique constraint (La clé « (phone)=(0349948512) » existe déjà.)',
      dbError.stack,
    );
    expect(httpAdapter.reply).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ statusCode: 500 }), 500);
  });
});
