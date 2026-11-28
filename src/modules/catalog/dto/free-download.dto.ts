import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class FreeDownloadDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsEmail()
  @MaxLength(320)
  email!: string;
}
