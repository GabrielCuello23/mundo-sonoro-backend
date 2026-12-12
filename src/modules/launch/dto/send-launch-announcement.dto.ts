import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class SendLaunchAnnouncementDto {
  @IsIn(['PRELAUNCH', 'LAUNCH'])
  kind!: 'PRELAUNCH' | 'LAUNCH';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;
}
