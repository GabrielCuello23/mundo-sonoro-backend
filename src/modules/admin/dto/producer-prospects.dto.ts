import { ProducerProspectStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

export class ListProducerProspectsDto extends ListQueryDto {
  @IsOptional()
  @IsEnum(ProducerProspectStatus)
  type?: ProducerProspectStatus;

  @IsOptional()
  @IsEnum(ProducerProspectStatus)
  status?: ProducerProspectStatus;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsIn(['RECENT', 'MOST_PUBLISHED'])
  sortBy?: 'RECENT' | 'MOST_PUBLISHED';

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === '' ? undefined : Number(value)))
  @IsIn([7, 30, 90, 365])
  periodDays?: number;

  @IsOptional()
  @IsIn(['ANY', 'EMAIL', 'SOCIALS', 'BOTH'])
  contact?: 'ANY' | 'EMAIL' | 'SOCIALS' | 'BOTH';
}

export class UpdateProducerProspectStatusDto {
  @IsIn([
    ProducerProspectStatus.PENDING_REVIEW,
    ProducerProspectStatus.REVIEWING,
    ProducerProspectStatus.NO_CONTACT_DATA,
    ProducerProspectStatus.IN_NEGOTIATION,
    ProducerProspectStatus.REJECTED,
  ])
  status!: ProducerProspectStatus;
}

export class DiscoverYoutubeBeatsDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  beatType!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  dateFrom!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  dateTo!: string;

  @IsInt()
  @Min(1)
  @Max(50)
  maxResults: number = 25;
}
