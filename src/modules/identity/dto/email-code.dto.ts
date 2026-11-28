import { IsEmail, IsString, Length } from 'class-validator';

export class EmailCodeRequestDto {
  @IsEmail()
  email!: string;
}

export class EmailCodeVerifyDto {
  @IsEmail()
  email!: string;

  @IsString()
  @Length(6, 6)
  code!: string;
}
