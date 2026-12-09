import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

class SavedSearchDto {
  @IsUUID() id!: string;
  @IsString() @MaxLength(120) label!: string;
  @IsString() @MaxLength(120) query!: string;
  @IsString() @MaxLength(80) genre!: string;
  @IsDateString() createdAt!: string;
}
export class SavedSearchesDto {
  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => SavedSearchDto)
  searches!: SavedSearchDto[];
}
