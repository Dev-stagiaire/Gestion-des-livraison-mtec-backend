import { Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { AxiosError } from 'axios';
import { catchError, firstValueFrom } from 'rxjs';
import { extractFields } from '../common/utils/extract-fields';

// Réponse M-Tec : comptes clients et leurs objets (véhicules)
type MtecAccount = { email?: string; objects?: Record<string, unknown>[] };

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

  /** Appel M-Tec (même requête que VehicleService.getDataByExternalService) : liste des comptes et de leurs objets. */
  async getDataLocation(): Promise<MtecAccount[]> {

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

      const item = (Array.isArray(data) ? data : [])
          .flatMap((account) => (Array.isArray(account?.objects) ? account.objects : []))
          .find((object) => object?.name === objectName.trim());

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
