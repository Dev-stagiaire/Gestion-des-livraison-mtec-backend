import { Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { AxiosError } from 'axios';
import { catchError, firstValueFrom } from 'rxjs';
import { extractFields } from '../common/utils/extract-fields';

// Réponse M-Tec : comptes clients et leurs objets (véhicules)
type MtecAccount = { email?: string; objects?: Record<string, unknown>[] };

// Réponse M-Tec gardée en mémoire : un appel renvoie toute la flotte, partagé entre utilisateurs et routes
const MTEC_CACHE_MS = 20_000;

/** Position d'un véhicule, champs utiles seulement (pas les params du boîtier) ; nombres convertis, null si illisibles. */
export interface VehiclePosition {
  lat: number;
  lng: number;
  speed: number | null;
  angle: number | null;
  trackedAt: string | null; // dt_tracker en ISO (UTC)
  locValid: boolean; // loc_valid différent de "0" (absent : considéré valide)
}

const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

// shortcut: dt_tracker « AAAA-MM-JJ HH:mm:ss » lu en UTC (usage des serveurs GPS), format non vérifié sur une vraie réponse M-Tec ; à confirmer avec un exemple réel
const toIsoDate = (value: unknown): string | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(value.trim())) return null;
  return new Date(`${value.trim().replace(' ', 'T')}Z`).toISOString();
};

/**
 * Données temps réel d'un objet (véhicule) du service M-Tec : position, vitesse, moteur, carburant, compteurs.
 * Connexion M-Tec lue dans .env (MTEC_ENDPOINT, MTEC_API, MTEC_KEY, MTEC_COMMAND).
 */
@Injectable()
export class LocationService {

  constructor(
    private readonly httpService: HttpService,
  ) {}

  private logger = new Logger(LocationService.name);

  // shortcut: cache en mémoire d'une seule instance du serveur ; plusieurs instances : cache partagé (Redis)
  private snapshot?: { at: number; data: Promise<MtecAccount[]> };

  /**
   * Comptes M-Tec et leurs objets, gardés MTEC_CACHE_MS : au plus un appel M-Tec par période, quels que soient
   * le nombre d'utilisateurs et de véhicules ; deux demandes simultanées partagent le même appel. Un échec n'est pas gardé.
   */
  async getDataLocation(): Promise<MtecAccount[]> {
      if (this.snapshot && Date.now() - this.snapshot.at < MTEC_CACHE_MS) return this.snapshot.data;
      const data = this.fetchDataLocation();
      const snapshot = { at: Date.now(), data };
      this.snapshot = snapshot;
      data.catch(() => {
        if (this.snapshot === snapshot) this.snapshot = undefined;
      });
      return data;
  }

  /** Positions des objets M-Tec nommés names (un seul appel M-Tec) ; un nom absent de M-Tec ou sans coordonnées n'a pas de position. */
  async getPositions(names: string[]): Promise<Map<string, VehiclePosition>> {
      const wanted = new Set(names.map((name) => name.trim()));
      const positions = new Map<string, VehiclePosition>();
      for (const object of this.objectsOf(await this.getDataLocation())) {
        const name = typeof object?.name === 'string' ? object.name.trim() : '';
        const lat = toNumber(object.lat);
        const lng = toNumber(object.lng);
        if (!wanted.has(name) || positions.has(name) || lat === null || lng === null) continue;
        positions.set(name, {
          lat,
          lng,
          speed: toNumber(object.speed),
          angle: toNumber(object.angle),
          trackedAt: toIsoDate(object.dt_tracker),
          locValid: object.loc_valid !== '0' && object.loc_valid !== 0,
        });
      }
      return positions;
  }

  private objectsOf(data: MtecAccount[]): Record<string, unknown>[] {
      return (Array.isArray(data) ? data : []).flatMap((account) => (Array.isArray(account?.objects) ? account.objects : []));
  }

  /** Appel M-Tec (même requête que VehicleService.getDataByExternalService) : liste des comptes et de leurs objets. */
  private async fetchDataLocation(): Promise<MtecAccount[]> {

      const mtecParameters = ['MTEC_ENDPOINT', 'MTEC_API', 'MTEC_KEY', 'MTEC_COMMAND'];

      const missing = mtecParameters.filter((name) => !process.env[name]);

      if (missing.length) {
        this.logger.error(`Variables manquantes dans .env : ${missing.join(', ')}`);
        throw new InternalServerErrorException('Service configuration error');
      }

      const response = await firstValueFrom<{ data: MtecAccount[] }>(
          this.httpService.get(process.env.MTEC_ENDPOINT as string,
            {
              params: {
                api: process.env.MTEC_API,
                key: process.env.MTEC_KEY,
                cmd: process.env.MTEC_COMMAND,
              },
            }
          ).pipe(
            catchError((error: AxiosError) => {
              this.logger.error(error.message);
              throw new InternalServerErrorException('External service error');
            })
          )
      );

      return response.data;
  }

  /** Objet M-Tec dont le nom est objectName, cherché dans les objets de tous les comptes ; 404 s'il n'existe pas. */
  async parseData(objectName: string): Promise<Record<string, unknown>> {

      const data = await this.getDataLocation();

      const item = this.objectsOf(data).find((object) => object?.name === objectName.trim());

      if (!item) {
          throw new NotFoundException(`Object ${objectName} not found`);
      }

      return item;
  }

  async getLocation(objectName: string) {
      return extractFields(await this.parseData(objectName), ['lat', 'lng']);
  }

  async getSpeed(objectName: string) {
      return extractFields(await this.parseData(objectName), ['speed']);
  }

  async getEngineStatus(objectName: string) {
      return extractFields(await this.parseData(objectName), ['acc']);
  }

  async getFuel(objectName: string) {
      return extractFields(await this.parseData(objectName), ['accv']);
  }

  async getOdometer(objectName: string) {
      return extractFields(await this.parseData(objectName), ['odometer']);
  }

  async getEngineHours(objectName: string) {
      return extractFields(await this.parseData(objectName), ['engine_hours']);
  }
}
