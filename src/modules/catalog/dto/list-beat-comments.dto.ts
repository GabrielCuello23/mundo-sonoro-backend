import { PublicPageQueryDto } from '../../../common/dto/public-page-query.dto';
import { IsOptional, IsUUID } from 'class-validator';

export class ListBeatCommentsDto extends PublicPageQueryDto {
  @IsOptional() @IsUUID() parentId?: string;
  @IsOptional()
  @IsUUID()
  visitorId?: string;
}
