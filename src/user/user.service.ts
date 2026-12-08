import { BadRequestException, ConflictException, Injectable, InternalServerErrorException, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ValidateUserDto } from './dto/validate-user.dto';
import { Brackets, FindOptionsRelations, FindOptionsWhere, Not, Repository } from 'typeorm';
import { User } from './entities/user.entity';
import { Role } from '../role/entities/role.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { MailService } from '../common/mail/mail.service';
import { ResetTokens } from '../reset_tokens/entities/reset-tokens.entity';
import { Generic } from '../generic/generic.service';
import { RoleService } from '../role/role.service';
import { SentMessageInfo } from 'nodemailer';
import { MatchOtpResponse } from '../common/interfaces/match-otp-response.interface';
import { PaginationDto } from '../common/dto/pagination.dto';
import { FilterUserDto } from './dto/filter-user.dto';
import { CreateMailDto } from '../common/mail/dto/create-mail.dto';
import { QueryDto } from '../common/dto/query.dto';
import { UserResponseDto } from '../auth/dto/user-response.dto';
import { ActiveUserAccountDto } from './dto/active-user-account.dto';
import { off } from 'process';
import { Customer } from '../customer/entities/customer.entity';
import { Driver } from '../drivers/entities/driver.entity';

@Injectable()
export class UserService {

  constructor(

    @InjectRepository(User)
    private userRepository: Repository<User>,

    @InjectRepository(Role)
    private roleRepository: Repository<Role>,

    @InjectRepository(ResetTokens)
    private resetTokensRepository: Repository<ResetTokens>,

    @InjectRepository(Customer)
    private customerRepository: Repository<Customer>,

    @InjectRepository(Driver)
    private driverRepository: Repository<Driver>,

    private readonly mailService: MailService,

    private readonly generic: Generic,

    private readonly roleService: RoleService,

  ){};

  async create(createUserDto: CreateUserDto): Promise<SentMessageInfo>{

      try {

          const user_exist = await this.userRepository.findOne({
              where: { email: createUserDto.email}
          });
          if (user_exist) {
            throw new ConflictException('Email already exists');
          }

          // Téléphone unique (users.phone) : 409 plutôt qu'une erreur 500 de PostgreSQL (23505)
          if (createUserDto.phone && await this.userRepository.existsBy({ phone: createUserDto.phone })) {
            throw new ConflictException('Phone already exists');
          }

          if (createUserDto.customerId && createUserDto.driverId) {
            throw new BadRequestException("Un compte ne peut être rattaché qu'à un client ou à un chauffeur");
          }

          // Client ou chauffeur à rattacher : vérifié avant toute écriture (aucun compte créé si le rattachement échoue)
          let customer: Customer | null = null;
          if (createUserDto.customerId) {
              customer = await this.customerRepository.findOne({
                  where: { id: createUserDto.customerId }
              });
              if (!customer) {
                throw new NotFoundException("Client introuvable");
              }
              if (customer.userId) {
                throw new ConflictException("Ce client a déjà un compte utilisateur");
              }
          }

          let driver: Driver | null = null;
          if (createUserDto.driverId) {
              driver = await this.driverRepository.findOne({
                  where: { id: createUserDto.driverId }
              });
              if (!driver) {
                throw new NotFoundException("Chauffeur introuvable");
              }
              if (driver.userId) {
                throw new ConflictException("Ce chauffeur a déjà un compte utilisateur");
              }
          }

          let user = new User();
          user = this.generic.transfert(user, createUserDto);
          user.password = await this.generic.hasher(process.env.JWT_SECRET || "testkjasldfhbsclawhejfgjsbclawhfjkbedc");
          if (createUserDto.role_id) {
              const role = await this.roleService.findById(createUserDto.role_id);
              user.role = role;
          }
          user.is_active = false;

          // Compte et rattachement enregistrés ensemble : pas de compte orphelin si le rattachement échoue
          const user_saved = await this.userRepository.manager.transaction(async (manager) => {
              const saved = await manager.save(user);
              if (customer) {
                  customer.userId = saved.id;
                  await manager.save(customer);
              }
              if (driver) {
                  driver.userId = saved.id;
                  await manager.save(driver);
              }
              return saved;
          });
          const url = process.env.BASE_URL + `/activate-user-account?token=`

          return this.SendVerificationLink(user_saved.id, "item", "Activate_account", url,  user_saved.email);
        
      } catch (error) {
          Logger.error(error);
          throw error;
      }
  }

  async resendToken(id: number, raison: string){
    const user = await this.findById(id);
    if (!user) {
      throw new ConflictException('User not found');
    }
    const url = process.env.BASE_URL + `/activate-user-account?token=`;
    // Attendu : une erreur d'envoi remonte au client (et au journal) au lieu d'être perdue
    return await this.SendVerificationLink(id, "", raison, url, user.email);
  }

  async validateUser(user_id: number,validateUserDto: ValidateUserDto): Promise<SentMessageInfo>{

      const role = await this.roleService.findById(validateUserDto.role_id);
      const user = await this.findById(user_id);
      const subject = "Compte validé";
      const template = "validation-user";
      const context= {
        username: user?.first_name,   
      }
      if (role && user) {
            user.is_active= true;
            user.role= role ?? null;
            const createMailDto = new CreateMailDto();
            createMailDto.sendTo = user.email;
            createMailDto.subject = subject;
            createMailDto.template = template;
            createMailDto.context = context;
            this.userRepository.save(user);
            return this.mailService.sendMail(createMailDto);
      }
      else{
        throw new NotFoundException();
      }
  }

  async findByEmail(email: string): Promise<User | null>{
    
    return await this.userRepository.findOne({
        where: {email: email},
    });
  }

  async findById(id: number): Promise<User | null>{
    try {
      return await this.userRepository.findOne({
        where: {id: id},
        relations: {role:{}}
      });
      
    } catch (error) {
      throw new NotFoundException("Utilisateur introuvable");
    }
  }

  async filterUsers(filterUserDto: FilterUserDto){

      const searchTerm = filterUserDto.searchTerm;
      const roleId = filterUserDto.roleId;
      const isActive = filterUserDto.isActive;
      const hasProfile = filterUserDto.hasProfile;
      const limit = filterUserDto.limit;
      const offset = filterUserDto.offset

      // Alias "u" partout (les conditions utilisaient "m", qui n'existe pas : erreur SQL)
      const baseQuery = this.userRepository
          .createQueryBuilder('u')
          .leftJoinAndSelect('u.role', 'r');

      if (searchTerm?.trim()) {
          // % et _ saisis par l'utilisateur sont cherchés tels quels
          const escapedTerm = searchTerm.trim().replace(/[\\%_]/g, '\\$&');
          baseQuery.andWhere(
              new Brackets((query) => {
                  query.where('u.first_name ILIKE :searchTerm')
                    .orWhere('u.last_name ILIKE :searchTerm')
                    .orWhere('u.email ILIKE :searchTerm')

              }),

              { searchTerm: `%${escapedTerm}%` }
          );
      }

      if (roleId) {
          baseQuery.andWhere('r.id = :roleId', {roleId});
      }

      // isActive peut valoir false : on teste undefined, pas la valeur
      if (isActive !== undefined) {
          baseQuery.andWhere('u.is_active = :isActive', {isActive})
      }

      // Fiche chauffeur (drivers.user_id) ou client (customers.user_id) non supprimée
      const profile = 'EXISTS (SELECT 1 FROM drivers dr WHERE dr.user_id = u.id AND dr.deleted_at IS NULL) OR EXISTS (SELECT 1 FROM customers cu WHERE cu.user_id = u.id AND cu.deleted_at IS NULL)';
      if (hasProfile === true) {
          baseQuery.andWhere(`(${profile})`);
      }
      if (hasProfile === false) {
          baseQuery.andWhere(`NOT (${profile})`);
      }

      const [data, total] = await baseQuery
                              .orderBy('u.id', 'ASC')
                              .take(limit)
                              .skip(offset)
                              .getManyAndCount();

      return{
        // Le hash du mot de passe et l'OTP ne sortent jamais de l'API
        data: data.map(({ password, otp_token, ...user }) => user),
        total: total,
        limit,
        offset
      }

  }

  findOne(id: number) {
    return `This action returns a #${id} user`;
  }

  async update(id: number, updateUserDto: UpdateUserDto): Promise<User> {
      let user: User | null = await this.findById(id);
      if (!user) {
          throw new NotFoundException("Utilisateur introuvable");
      }

      // E-mail et téléphone uniques : 409 s'ils appartiennent à un autre compte
      if (updateUserDto.email && await this.userRepository.existsBy({ email: updateUserDto.email, id: Not(id) })) {
          throw new ConflictException('Email already exists');
      }
      if (updateUserDto.phone && await this.userRepository.existsBy({ phone: updateUserDto.phone, id: Not(id) })) {
          throw new ConflictException('Phone already exists');
      }

      user = this.generic.transfert(user, updateUserDto);
      if (updateUserDto.role_id) {
          const role = await this.roleService.findById(updateUserDto.role_id);
          user.role = role;
      }
      return await this.userRepository.save(user); 
  }

  async remove(id: number) {

      const user = await this.findById(id);
      if (!user) {
        return false;
      }
      user.is_deleted= true;
      return await this.userRepository.save(user);
  }

  async findUserResetTokens(user: User, raison: string): Promise<ResetTokens | null>{

    return await this.resetTokensRepository.findOne({
        where: {
          user: { id: user.id},
          context: raison 
        },
        relations: {
          user: true
        }
    })
    
  }

   async findUserResetTokensByToken(token: string, raison: string): Promise<ResetTokens | null>{

    return await this.resetTokensRepository.findOne({
        where: {
          hash_token: token,
          context: raison 
        },
        relations: {
          user: true
        }
    })
    
  }

  async SendVerificationLink(id: number,item: string, raison: string, url: string, send_to?: string): Promise<SentMessageInfo>{
    
      let user: User | null = await this.findById(id);
      if (!user) {
          throw new NotFoundException("Utilisateur introuvable");
      }
      if(!send_to){
        send_to = user.email;
      }

      const otp = this.generic.generateOtp();
      const reset_tokens =  new ResetTokens();
      reset_tokens.created_at = new Date();
      reset_tokens.user = user;
      reset_tokens.expired_at = new Date(Date.now() + 300 * 1000);
      reset_tokens.hash_token = await this.generic.hasher(otp);
      reset_tokens.context= raison;
      reset_tokens.item= item;

      const last_reset_tokens = await this.findUserResetTokens(user, raison);
      if (!last_reset_tokens) {
        const saved_token = this.resetTokensRepository.save(reset_tokens); 
        if (!saved_token) {
          throw new InternalServerErrorException("Erreur lors de l'enregistrement");;
        }
        else{
          url = url + encodeURIComponent((await saved_token).hash_token);
        }
      }
      else{
        // Nouveau jeton si l'ancien a expiré ou porte une autre valeur (nouveau mot de passe / nouvel e-mail saisi) :
        // l'ancien lien appliquerait sinon la première valeur demandée
        if (last_reset_tokens.expired_at.getTime() < Date.now() || (item && last_reset_tokens.item !== item)) {
            await this.resetTokensRepository.manager.transaction(async (manager) => {
                await manager.save(reset_tokens);
                await manager.delete(this.resetTokensRepository.target, last_reset_tokens.id);
            })
            url = url + encodeURIComponent(reset_tokens.hash_token);
            Logger.log("Token created");
        }
        else{
            // Jeton précédent encore valide (renvoi du lien) : réutilisé, sinon le lien partait sans token
            url = url + encodeURIComponent(last_reset_tokens.hash_token);
        }
      }
     
      let subject = "";
      let template = "";
      let context= {};
      
      switch(raison){
        case "change_mail":
          subject = "Confirmation du changement d'adresse e-mail";
          template = "confirmation-email";     
          context= {
              username: user.first_name,
              confirmation_url: url,
          };
        break;
        case "change_password":
          subject = "Réinitialisation du mot de passe";
          template = "reset-password";
          context= {
              username: user.first_name,
              reset_url: url,
          };
        break;
        case "Activate_account":
          template = "activate-user";
          subject = "Activez votre compte";
          context = {
              username: user.first_name,
              activationUrl: url,
          }
        break;

        default:
          throw new BadRequestException("Unknown raison !");
      }

      
      const createMailDto = new CreateMailDto();
      createMailDto.sendTo = send_to;
      createMailDto.subject = subject;
      createMailDto.template = template;
      createMailDto.context = context;
      console.dir(createMailDto, { depth: null });

      return this.mailService.sendMail(createMailDto);
      
      
  }


  async macthOtp(otp_token: string, raison: string): Promise<MatchOtpResponse>{

      // Token absent : la recherche sans hash_token renverrait n'importe quel jeton de ce contexte
      if (!otp_token) {
          throw new NotFoundException("Token not found");
      }

      const user_tokens = await this.findUserResetTokensByToken(otp_token, raison);
      if (!user_tokens) {
          throw new NotFoundException("Aucun token");
      }

      if ( otp_token === user_tokens?.hash_token && user_tokens?.expired_at) {
          
        const isExpired = user_tokens?.expired_at.getTime() > Date.now();

        if (isExpired) {
            return {
                user_tokens_id: user_tokens.id,
                valid: true,
                item: user_tokens.item,
            }; 
        }
        else{
            throw new BadRequestException("Token expired");
        }
      }
      else{
           return {
                user_tokens_id: null,
                valid: false,
                item: user_tokens.item,
            }; 
      }
  }

  async changePassword(id: number, otp_token: string){

      let user: User | null = await this.findById(id);
      if (!user) {
          throw new NotFoundException("Utilisateur introuvable");
      }

      const otp_value = await this.macthOtp(otp_token, "change_password");

      if (otp_value.valid) {

          await this.resetTokensRepository.manager.transaction(async (manager) => {
              user.password = await this.generic.hasher(otp_value.item);
              user.password_changed_at = new Date();
              await manager.save(user);
              await manager.delete(this.resetTokensRepository.target, otp_value.user_tokens_id);
          })
            
      }else{
          throw new NotFoundException("Token not found");
      }
  }

  async changeMail(id: number, otp_token: string){

    let user: User | null = await this.findById(id);
    if (!user) {
        throw new NotFoundException("Utilisateur introuvable");
    }

    const otp_value = await this.macthOtp(otp_token, "change_mail");
    if (otp_value.valid) {

        const user_exist = await this.userRepository.findOne({
            where: { email: otp_value.item}
        });

        if (user_exist) {
            throw new ConflictException("Un utilisateur possède déjà cette adresse e-mail.") 
        }

        await this.resetTokensRepository.manager.transaction(async (manager) => {
            user.email = otp_value.item;
            await manager.save(user);
            await manager.delete(this.resetTokensRepository.target, otp_value.user_tokens_id);
        })
    }
    else{
        throw new NotFoundException("Token not found");
    }
  }

  async activateUserAccount(token: string, activateUserAccoutDto: ActiveUserAccountDto): Promise<boolean>{
      
      const otp_value = await this.macthOtp(token, "Activate_account");
      if (otp_value.valid) {

        let user_exist = new User();
        if (otp_value.user_tokens_id) {
          const reset_token = await this.resetTokensRepository.findOne({ where: { id: otp_value.user_tokens_id} })
          if (reset_token && reset_token.user) {
              user_exist = reset_token.user;
          }
          else{
              throw new NotFoundException("User' reset_token not found");
          }
        }
        else{
            throw new NotFoundException("Reset tokens not found");
        }
              

          await this.resetTokensRepository.manager.transaction(async (manager) => {
            console.dir(user_exist)
              if (user_exist.id) {
                  if (activateUserAccoutDto.password1 === activateUserAccoutDto.password2) {
                      user_exist.password = await this.generic.hasher(activateUserAccoutDto.password1);
                      user_exist.is_active= true;
                      await manager.save(user_exist);
                      await manager.delete(this.resetTokensRepository.target, otp_value.user_tokens_id);
                  }
                  else{
                    throw new BadRequestException("Passwords not match");
                  }
              }
              else{
                throw new NotFoundException("User not found !");
              }
          })
          return true;
      }
      else{
          throw new NotFoundException("Token not found");
      }
  }


}
