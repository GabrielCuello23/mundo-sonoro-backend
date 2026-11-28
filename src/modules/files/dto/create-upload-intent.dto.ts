import { Type } from 'class-transformer';
import { FileAssetKind } from '@prisma/client';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, Max, Min } from 'class-validator';

export class CreateUploadIntentDto {
  @IsString()
  @IsNotEmpty()
  originalName!: string;

  @IsString()
  @IsNotEmpty()
  contentType!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_073_741_824)
  sizeBytes!: number;

  @IsOptional()
  @IsEnum(FileAssetKind)
  kind?: FileAssetKind;
}
