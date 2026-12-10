import { IsEmail, IsString, Length, Matches } from 'class-validator';

export class QuickAdminLoginDto {
  @IsEmail() email!: string;
  @IsString() @Length(6, 6) @Matches(/^[A-Z0-9]{6}$/) pin!: string;
}
