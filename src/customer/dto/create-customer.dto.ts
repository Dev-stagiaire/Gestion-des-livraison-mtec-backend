import { Type } from "class-transformer";
import { IsEmail, IsInt, IsLatitude, IsLongitude, IsOptional, IsString } from "class-validator";

export class CreateCustomerDto {

        @IsOptional()
        @Type(() => Number)
        @IsInt()
        userId?: number;

        @IsString()
        name: string;

        @IsOptional()
        @IsString()
        civility?: string;

        @IsOptional()
        @IsString()
        company: string;

        @IsString()
        country: string;

        @IsString()
        city: string;

        @IsString()
        postCode: string;

        @IsString()
        address: string;

        @IsString()
        phone: string;
        
        @IsEmail()
        email: string;

        // @Type: CSV values arrive as strings ("-18.91") and must be stored as numbers.
        @Type(() => Number)
        @IsLatitude()
        latitude: number;

        @Type(() => Number)
        @IsLongitude()
        longitude: number;
}

