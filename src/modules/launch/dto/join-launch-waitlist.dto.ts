import { IsEmail, IsIn } from 'class-validator';

export class JoinLaunchWaitlistDto {
  @IsEmail()
  email!: string;

  @IsIn(['BUYER', 'PRODUCER'])
  role!: 'BUYER' | 'PRODUCER';
}
