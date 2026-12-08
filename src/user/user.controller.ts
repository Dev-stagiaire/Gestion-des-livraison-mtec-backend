import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards, ParseIntPipe, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { UserService } from './user.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { User } from './entities/user.entity';
import { AuthGuard } from '../auth/guards/auth.guard';
import { Public } from '../common/decorators/public.decorator';
import { AuthorizedRoles } from '../common/decorators/roles.decorator';
import { RequiredPermission } from '../common/decorators/required.permission.decorator';
import { ChangeEmailDto } from './dto/change-email.dto';
import { ChangePasswordUserDto } from './dto/change-password-user.dto';
import { PaginationDto } from '../common/dto/pagination.dto';
import { ValidateUserDto } from './dto/validate-user.dto';
import { FilterUserDto } from './dto/filter-user.dto';
import { CreateMailDto } from '../common/mail/dto/create-mail.dto';
import { MailService } from '../common/mail/mail.service';
import { QueryDto } from '../common/dto/query.dto';
import { ActiveUserAccountDto } from './dto/active-user-account.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';

// Adresse de ce backend telle que l'appelant l'a jointe : le lien du mail pointe vers les routes GET de confirmation
// (le port 3000 écrit en dur ne correspondait pas au backend, 3001 par défaut)
const backendUrl = (request: Request) => `${request.protocol}://${request.get('host')}`;

@Controller('/user')
export class UserController {
  constructor(private readonly userService: UserService,
    private mailService: MailService,
  ) {}

  @Public()
  @Post("/create")
  async create(@Body() createUserDto: CreateUserDto) {
    return await this.userService.create(createUserDto);
  }

  @AuthorizedRoles("ADMIN")
  @Post("/validate/:id")
  async validateUser(@Param('id', ParseIntPipe) id: number, @Body() validateUserDto: ValidateUserDto) {
    return await this.userService.validateUser(id, validateUserDto);
  }

  @RequiredPermission("READ_USER")
  @Get("/find/all")
  async findAll(@Query() filterUserDto: FilterUserDto) {
    return await this.userService.filterUsers(filterUserDto);

  }

  @RequiredPermission("READ_USER")
  @Get('/find/:id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return await this.userService.findById(+id);
  }

  @RequiredPermission("READ_USER")
  @Get('/find')
  async findByEmail(@Query('email') email: string) {
    return await this.userService.findByEmail(email);
  }

  @RequiredPermission("UPDATE_USER")
  @Patch('/update/:id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() updateUserDto: UpdateUserDto) {
    return await this.userService.update(id, updateUserDto);
  }

  @AuthorizedRoles("ADMIN")
  @Delete('/delete/:id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return await this.userService.remove(+id);
  }

  @RequiredPermission("UPDATE_USER")
  @Patch('/change/email/sendLink/:id')
  async changeEmailLink(@Param('id', ParseIntPipe) id: number, @Body() changeEmailDto: ChangeEmailDto, @Req() request: Request){
      const url = `${backendUrl(request)}/user/change/email/${id}?token=`;
      return await this.userService.SendVerificationLink(id, changeEmailDto.new_email, "change_mail", url,  changeEmailDto.new_email);
  }

  @Public()
  @Get('/change/email/:id')
  async changeMail(@Param('id', ParseIntPipe) id: number,@Query('token') token: string){
    return await this.userService.changeMail(id, token);
  }

  // Mot de passe du compte connecté (id du jeton, sans permission) : lien de confirmation envoyé à son adresse e-mail
  @Patch('/change/password/sendLink')
  async changePasswordLink(@CurrentUser() user: { sub: number }, @Body() changePasswordUserDto: ChangePasswordUserDto, @Req() request: Request){
      const url = `${backendUrl(request)}/user/change/password/${user.sub}?token=`;
      return await this.userService.SendVerificationLink(user.sub, changePasswordUserDto.new_password, "change_password", url);
  }

  @Public()
  @Get('/change/password/:id')
  async changePassword(@Param('id', ParseIntPipe) id: number,@Query('token') token: string){
      return await this.userService.changePassword(id, token);
  }

  @Public()
  @Post("/activate/account")
  async activateAccount(@Query('token') token: string, @Body() activeUserAccountDto: ActiveUserAccountDto){
      return await this.userService.activateUserAccount(token, activeUserAccountDto);
  }

  @Public()
  @Get("/resend/token/:id")
  async resendToken(@Param('id', ParseIntPipe) id: number){
      return await this.userService.resendToken(id, "Activate_account");
  }


}

