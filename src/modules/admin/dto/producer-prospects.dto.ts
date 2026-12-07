import { ProducerProspectStatus } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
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
