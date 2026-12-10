import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../user/entities/user.entity';
import { Scope } from './scope.types';

@Injectable()
export class ScopeService {

  constructor(
      @InjectRepository(User)
      private readonly userRepository: Repository<User>,
  ){}

  /**
   * Visibilité du compte connecté. userId vient TOUJOURS du jeton (@CurrentUser().sub), jamais du body ni de l'URL.
   * 403 si le compte n'existe pas, s'il est inactif (tous profils : refus total),
   * s'il est à la fois chauffeur et client (un compte est soit client, soit chauffeur : aucun choix silencieux),
   * ou s'il a le rôle CLIENT sans fiche client liée.
   */
  async getScope(userId: number): Promise<Scope> {

      const user = await this.userRepository.findOne({
          where: { id: userId },
          relations: { driver: true, customer: true },
      });
      if (!user) throw new ForbiddenException();

      if (!user.is_active) {
          throw new ForbiddenException('Compte inactif');
      }

      if (user.driver && user.customer) {
          throw new ForbiddenException('Profil ambigu');
      }
      if (user.driver) return { type: 'driver', driverId: user.driver.id };
      if (user.customer) return { type: 'customer', customerId: user.customer.id };
      // Rôle CLIENT sans fiche client liée : pas de repli sur « all » (il verrait toutes les données)
      if (user.role?.name === 'CLIENT') throw new ForbiddenException('Fiche client manquante');
      return { type: 'all' };
  }
}
