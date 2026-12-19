import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export const bugReportChannels = ['WHATSAPP', 'TELEGRAM', 'INSTAGRAM'] as const;

export class CreateBugReportDto {
  @IsString()
  @MinLength(15)
  @MaxLength(3000)
  message!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @IsIn(bugReportChannels, { each: true })
  channels!: (typeof bugReportChannels)[number][];

  @IsIn(['es', 'en', 'pt', 'it', 'de', 'fr'])
  language!: 'es' | 'en' | 'pt' | 'it' | 'de' | 'fr';

  @IsOptional()
  @IsString()
  @MaxLength(300)
  pagePath?: string;
}
