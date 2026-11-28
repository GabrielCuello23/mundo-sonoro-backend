import { PartialType } from '@nestjs/mapped-types';
import { CreateBundleDto } from './create-bundle.dto';
import { IsBoolean, IsOptional } from 'class-validator';

export class UpdateBundleDto extends PartialType(CreateBundleDto) {
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
