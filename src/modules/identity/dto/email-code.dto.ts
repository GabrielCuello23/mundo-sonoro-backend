import { IsBoolean, IsEmail, IsOptional, IsString, Length } from 'class-validator';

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

  @IsOptional()
  @IsBoolean()
  acceptedLegalDocuments?: boolean;
}
