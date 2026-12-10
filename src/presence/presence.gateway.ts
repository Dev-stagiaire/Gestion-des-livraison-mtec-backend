import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Repository } from 'typeorm';
import { User } from '../user/entities/user.entity';
import { PresenceStatusDto } from './dto/presence-status.dto';
import { MANAGER_ROLES, PresenceService } from './presence.service';

interface ClientToServerEvents {
  'presence:heartbeat': () => void;
}
interface ServerToClientEvents {
  'presence:update': (status: PresenceStatusDto) => void;
}
interface SocketData {
  driverId?: number;
}
export type PresenceServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<string, never>,
  SocketData
>;
export type PresenceSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<string, never>,
  SocketData
>;

export const MANAGERS_ROOM = 'managers';

// WS_CORS_ORIGIN : origines autorisées séparées par des virgules ; vide ou « * » : toutes (comme enableCors() de l'API).
// Lu à chaque connexion (et non au chargement du fichier, avant la lecture du .env). Sans en-tête Origin : mobile, accepté.
const corsOrigin = (
  origin: string | undefined,
  callback: (error: Error | null, allow?: boolean) => void,
) => {
  const allowed = (process.env.WS_CORS_ORIGIN ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  callback(
    null,
    !origin ||
      allowed.length === 0 ||
      allowed.includes('*') ||
      allowed.includes(origin),
  );
};

type Account = { kind: 'driver'; driverId: number } | { kind: 'manager' };

/**
 * Présence des chauffeurs (Socket.IO, même port que l'API, chemin /socket.io).
 * Chauffeur : sa socket le met en ligne. Responsable : rejoint la room « managers », seule destinataire de presence:update.
 * Le jeton est vérifié ici : les guards HTTP globaux ne s'appliquent pas à la connexion d'une socket.
 */
@WebSocketGateway({
  cors: { origin: corsOrigin },
  pingInterval: 15000,
  pingTimeout: 10000,
})
export class PresenceGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: PresenceServer;

  constructor(
    private readonly jwtService: JwtService,
    private readonly presenceService: PresenceService,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  async handleConnection(client: PresenceSocket) {
    const account = await this.authenticate(client);
    if (!account) {
      client.disconnect(true);
      return;
    }
    // Socket fermée pendant la vérification : handleDisconnect est déjà passé, ne pas la compter
    if (!client.connected) return;

    if (account.kind === 'manager') {
      await client.join(MANAGERS_ROOM);
      return;
    }

    const { driverId } = account;
    client.data.driverId = driverId;
    // Heartbeat : lastSeenAt mis à jour, sans diffusion. Écouté ici (et non par @SubscribeMessage) : seules les
    // sockets de chauffeur l'ont, et les guards HTTP globaux ne s'y appliquent pas.
    client.on(
      'presence:heartbeat',
      () => void this.presenceService.heartbeat(driverId),
    );
    this.broadcast(await this.presenceService.connect(driverId, client.id));
  }

  async handleDisconnect(client: PresenceSocket) {
    const { driverId } = client.data;
    if (driverId === undefined) return;
    const status = await this.presenceService.disconnect(driverId, client.id);
    if (status) this.broadcast(status);
  }

  private broadcast(status: PresenceStatusDto) {
    this.server.to(MANAGERS_ROOM).emit('presence:update', status);
  }

  /** Mêmes contrôles que l'AuthGuard HTTP (jeton valide, émis après le dernier changement de mot de passe) + compte actif. */
  private async authenticate(client: PresenceSocket): Promise<Account | null> {
    const token: unknown = (
      client.handshake.auth as Record<string, unknown> | undefined
    )?.token;
    if (typeof token !== 'string' || !token) return null;
    try {
      const payload = await this.jwtService.verifyAsync<{
        sub: number;
        iat: number;
      }>(token);
      const user = await this.userRepository.findOne({
        where: { id: payload.sub },
        relations: { driver: true },
      });
      if (!user?.is_active) return null;
      if (
        user.password_changed_at &&
        user.password_changed_at.getTime() > payload.iat * 1000
      )
        return null;

      const role = user.role?.name;
      if (role === 'DRIVER' && user.driver)
        return { kind: 'driver', driverId: user.driver.id };
      if (MANAGER_ROLES.includes(role)) return { kind: 'manager' };
      return null;
    } catch {
      return null;
    }
  }
}
