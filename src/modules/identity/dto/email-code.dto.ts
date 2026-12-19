import {
  IsBoolean,
  IsEmail,
  IsISO31661Alpha2,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';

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

  @IsOptional()
  @IsISO31661Alpha2()
  countryCode?: string;
}
