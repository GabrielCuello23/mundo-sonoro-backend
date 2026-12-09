import { IsEmail, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';
export class ResetPasswordDto {
  @IsEmail() email!: string;
  @IsString() @Length(6, 6) @Matches(/^\d{6}$/) code!: string;
  @IsString() @MinLength(8) @MaxLength(72) newPassword!: string;
}
