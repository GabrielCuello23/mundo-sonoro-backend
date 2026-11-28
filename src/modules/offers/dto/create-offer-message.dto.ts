import { IsString, MaxLength, MinLength } from 'class-validator';

export class CreateOfferMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  message!: string;
}
