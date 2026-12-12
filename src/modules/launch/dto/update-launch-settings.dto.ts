import { IsDateString } from 'class-validator';

export class UpdateLaunchSettingsDto {
  @IsDateString()
  launchAt!: string;
}
