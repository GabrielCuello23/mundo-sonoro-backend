import { IsEmail, IsIn, IsOptional } from 'class-validator';

export class JoinLaunchWaitlistDto {
  @IsEmail()
  email!: string;

  @IsIn(['BUYER', 'PRODUCER'])
  role!: 'BUYER' | 'PRODUCER';

  @IsOptional()
  @IsIn(['es', 'en', 'pt', 'it', 'de', 'fr'])
  language?: 'es' | 'en' | 'pt' | 'it' | 'de' | 'fr';
}
