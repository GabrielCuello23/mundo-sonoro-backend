import { ProducerActivityModule } from '@prisma/client';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RecordProducerActivityDto {
  @IsEnum(ProducerActivityModule)
  module!: ProducerActivityModule;

  @IsString()
  @MinLength(8)
  @MaxLength(64)
  sessionId!: string;
}

export class ProducerActivityRangeDto {
  @IsDateString()
  @MaxLength(10)
  from!: string;

  @IsDateString()
  @MaxLength(10)
  to!: string;

  @IsOptional()
  @IsIn(['all', 'six-month-pro'])
  cohort: 'all' | 'six-month-pro' = 'all';
}
