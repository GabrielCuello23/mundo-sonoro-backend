import { IsInt, Max, Min } from 'class-validator';

export class GrantFreeAccessDto {
  @IsInt()
  @Min(1)
  @Max(120)
  months!: number;
}
