import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { get, IncomingMessage, Server } from 'http';
import { AddressInfo } from 'net';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { EventsService } from '../src/events/events.service';
import { User } from '../src/user/entities/user.entity';
import { createApp } from './e2e-app';

// Flux SSE GET /events sur un vrai port : le flux ne se termine jamais, supertest ne peut pas le lire
describe('Events stream (e2e)', () => {
  let app: INestApplication<App>;
  let events: EventsService;
  let port: number;
  let token: string;

  const bus = () => (events as unknown as { bus: { observed: boolean } }).bus;

  const waitFor = async (condition: () => boolean) => {
    for (let attempt = 0; attempt < 100 && !condition(); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    return condition();
  };

  // Ouvre le flux : réponse (en-têtes reçus) et fermeture côté client (déconnexion)
  const open = (bearer: string) =>
    new Promise<{ response: IncomingMessage; close: () => void }>(
      (resolve, reject) => {
        const req = get(
          {
            port,
            path: '/events',
            headers: { Authorization: `Bearer ${bearer}` },
          },
          (response) => {
            req.on('error', () => undefined); // la déconnexion volontaire n'est pas une erreur du test
            resolve({ response, close: () => req.destroy() });
          },
        );
        req.on('error', reject);
      },
    );

  beforeAll(async () => {
    app = await createApp();
    await app.listen(0);
    port = ((app.getHttpServer() as unknown as Server).address() as AddressInfo)
      .port;
    events = app.get(EventsService);

    // Compte actif ni chauffeur ni client : scope « all »
    const id = randomUUID().slice(0, 12);
    const user = await app
      .get(DataSource)
      .getRepository(User)
      .save({
        first_name: 'Sse',
        email: `sse.${id}@example.test`,
        phone: `sse-${id}`,
        password: 'x',
        is_active: true,
      });
    token = await app.get(JwtService).signAsync({ sub: user.id });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('should return 401 without token', async () => {
    await request(app.getHttpServer()).get('/events').expect(401);
  });

  it('should stream the events without internal fields, then free the subscription on disconnect', async () => {
    const { response, close } = await open(token);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.headers['x-accel-buffering']).toBe('no');
    expect(await waitFor(() => bus().observed)).toBe(true);

    const firstMessage = new Promise<string>((resolve) => {
      let buffer = '';
      response.on('data', (chunk: Buffer) => {
        buffer += chunk.toString();
        if (buffer.includes('\n\n')) resolve(buffer);
      });
    });
    events.emit({
      type: 'delivery.closed',
      missionId: 7,
      deliveryId: 70,
      occurredAt: '2026-12-10T08:00:00.000Z',
      driverId: 12,
      customerIds: [5],
    });

    const data: unknown = JSON.parse(
      /^data: (.*)$/m.exec(await firstMessage)![1],
    );
    expect(data).toEqual({
      type: 'delivery.closed',
      missionId: 7,
      deliveryId: 70,
      occurredAt: '2026-12-10T08:00:00.000Z',
    });

    close();
    expect(await waitFor(() => !bus().observed)).toBe(true);
  });
});
