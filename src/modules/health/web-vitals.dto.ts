import { IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

const metrics = ['CLS', 'FCP', 'FID', 'INP', 'LCP', 'TTFB'] as const;
const ratings = ['good', 'needs-improvement', 'poor'] as const;
const routes = [
  'home',
  'catalog',
  'storefront',
  'beat',
  'kit',
  'checkout',
  'account',
  'other',
] as const;

export class WebVitalsDto {
  @IsIn(metrics)
  name!: (typeof metrics)[number];

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(300_000)
  value!: number;

  @IsIn(ratings)
  rating!: (typeof ratings)[number];

  @IsIn(routes)
  route!: (typeof routes)[number];

  @IsOptional()
  @IsString()
  @MaxLength(32)
  navigationType?: string;
}
