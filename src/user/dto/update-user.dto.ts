import { PartialType } from '@nestjs/mapped-types';
import { CreateUserDto } from './create-user.dto';
import { IsBoolean, IsEmail, IsNumber, IsOptional, IsString, IsStrongPassword, MinLength } from 'class-validator';

export class UpdateUserDto extends PartialType(CreateUserDto) {

            @IsString()
            first_name?: string;
    
            @IsOptional()
            @IsString()
            last_name?: string;

            @IsOptional()
            @IsString()
            avatar_url?: string

            @IsOptional()
            @IsString()
            phone?: string;

            @IsOptional()
            @IsNumber()
            role_id?: number;

            // Facultatif : les pages Utilisateurs et Profil ne l'envoient pas (sans @IsOptional : 400 à chaque modification)
            @IsOptional()
            @IsString()
            otp_token?: string

            @IsBoolean()
            is_active?: boolean;
}
