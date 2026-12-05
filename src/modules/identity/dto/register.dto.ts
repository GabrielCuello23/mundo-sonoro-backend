import { UserRole } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(2)
  displayName!: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsOptional()
  @IsIn([UserRole.BUYER, UserRole.PRODUCER])
  role?: UserRole;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  musicPreferences?: string[];

  @IsOptional()
  @IsBoolean()
  surpriseMe?: boolean;

  @IsOptional()
  @IsString()
  @Matches(/^\d{9}$/, { message: 'El código debe tener exactamente 9 dígitos.' })
  subscriptionTicketCode?: string;

  @IsBoolean()
  acceptedLegalDocuments!: boolean;
}
