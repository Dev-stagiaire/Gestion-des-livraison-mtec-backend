import { HttpException, MessageEvent } from '@nestjs/common';
import { Subscription } from 'rxjs';
import { Scope } from '../auth/access/scope.types';
import {
  EventsService,
  HEARTBEAT_MS,
  MAX_CONNECTIONS_PER_USER,
} from './events.service';
import { InternalEvent } from './events.types';

const buildEvent = (overrides: Partial<InternalEvent> = {}): InternalEvent => ({
  type: 'delivery.arrived',
  missionId: 7,
  deliveryId: 70,
  occurredAt: '2026-12-10T08:00:00.000Z',
  driverId: 12,
  customerIds: [5],
  ...overrides,
});

describe('EventsService', () => {
  let service: EventsService;
  let subscriptions: Subscription[];

  // Messages reçus par un flux ouvert avec ce scope
  const listen = (scope: Scope, userId = 1) => {
    const received: MessageEvent[] = [];
    subscriptions.push(
      service
        .streamFor(userId, scope)
        .subscribe((message) => received.push(message)),
    );
    return received;
  };

  beforeEach(() => {
    service = new EventsService();
    subscriptions = [];
  });

  afterEach(() => {
    subscriptions.forEach((subscription) => subscription.unsubscribe());
    jest.useRealTimers();
  });

  it('should send every event to the "all" scope (responsable, admin)', () => {
    const received = listen({ type: 'all' });

    service.emit(buildEvent({ driverId: 12 }));
    service.emit(buildEvent({ driverId: 99, customerIds: [8] }));

    expect(received).toHaveLength(2);
  });

  it('should send a driver only the events of his missions', () => {
    const received = listen({ type: 'driver', driverId: 12 });

    service.emit(buildEvent({ driverId: 99, deliveryId: 1 }));
    service.emit(buildEvent({ driverId: 12, deliveryId: 2 }));

    expect(
      received.map((message) => (message.data as InternalEvent).deliveryId),
    ).toEqual([2]);
  });

  it('should send a customer only the events of his deliveries, including a mission shared with other customers', () => {
    const received = listen({ type: 'customer', customerId: 5 });

    service.emit(buildEvent({ customerIds: [8], deliveryId: 1 }));
    service.emit(buildEvent({ customerIds: [5], deliveryId: 2 }));
    service.emit(
      buildEvent({
        type: 'mission.validated',
        deliveryId: undefined,
        customerIds: [8, 5],
      }),
    );
    service.emit(
      buildEvent({
        type: 'mission.validated',
        deliveryId: undefined,
        customerIds: [],
      }),
    );

    expect(
      received.map((message) => (message.data as InternalEvent).type),
    ).toEqual(['delivery.arrived', 'mission.validated']);
  });

  it('should never send driverId nor customerIds to the client', () => {
    const received = listen({ type: 'all' });

    service.emit(buildEvent({ incidentId: 3, type: 'incident.created' }));

    expect(received[0].data).toEqual({
      type: 'incident.created',
      missionId: 7,
      deliveryId: 70,
      incidentId: 3,
      occurredAt: '2026-12-10T08:00:00.000Z',
    });
    expect(received[0].data).not.toHaveProperty('driverId');
    expect(received[0].data).not.toHaveProperty('customerIds');
  });

  it('should send a ping every 25 s', () => {
    jest.useFakeTimers();
    const received = listen({ type: 'all' });

    jest.advanceTimersByTime(HEARTBEAT_MS * 2);

    expect(received).toEqual([
      { type: 'ping', data: {} },
      { type: 'ping', data: {} },
    ]);
  });

  it('should refuse a connection over the limit per user (429), and free it when a stream is closed', () => {
    for (let index = 0; index < MAX_CONNECTIONS_PER_USER; index++)
      listen({ type: 'all' }, 34);

    expect(() => service.streamFor(34, { type: 'all' })).toThrow(HttpException);
    expect(() => service.streamFor(35, { type: 'all' })).not.toThrow(); // autre utilisateur : non concerné

    subscriptions[0].unsubscribe();
    expect(() => service.streamFor(34, { type: 'all' })).not.toThrow();
  });

  it('should release the bus subscription when the client disconnects', () => {
    const bus = (service as unknown as { bus: { observed: boolean } }).bus;
    listen({ type: 'all' });
    expect(bus.observed).toBe(true);

    subscriptions.forEach((subscription) => subscription.unsubscribe());

    expect(bus.observed).toBe(false);
  });
});
