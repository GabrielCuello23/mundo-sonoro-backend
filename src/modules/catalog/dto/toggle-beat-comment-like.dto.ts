import { IsOptional, IsUUID } from 'class-validator';

export class ToggleBeatCommentLikeDto {
  @IsOptional()
  @IsUUID()
  visitorId?: string;
}
