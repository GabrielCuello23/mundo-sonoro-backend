import { IsOptional, IsUUID } from 'class-validator';

export class ListBeatCommentsDto {
  @IsOptional()
  @IsUUID()
  visitorId?: string;
}
