import { IsOptional, IsUUID } from 'class-validator';

export class ToggleBeatLikeDto {
  @IsOptional()
  @IsUUID()
  visitorId?: string;
}
