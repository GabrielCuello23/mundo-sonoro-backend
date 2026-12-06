import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class ProducerEngagementQueryDto {
  @IsOptional()
  @IsUUID()
  visitorId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  handles?: string;
}

export class SetProducerEngagementDto {
  @IsOptional()
  @IsUUID()
  visitorId?: string;

  @IsOptional()
  @IsBoolean()
  following?: boolean;

  @IsOptional()
  @IsBoolean()
  subscribed?: boolean;

  @IsOptional()
  @IsBoolean()
  notificationsEnabled?: boolean;
}
