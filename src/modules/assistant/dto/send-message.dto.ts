import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class SendAssistantMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  message!: string;

  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(12)
  language?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  pagePath?: string;
}
