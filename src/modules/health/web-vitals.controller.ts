import { Body, Controller, Logger, Post } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { WebVitalsDto } from './web-vitals.dto';

@Controller('metrics')
export class WebVitalsController {
  private readonly logger = new Logger(WebVitalsController.name);

  @Public({ session: false })
  @Post('web-vitals')
  report(@Body() metric: WebVitalsDto): { accepted: true } {
    this.logger.log(
      JSON.stringify({
        event: 'web_vital',
        name: metric.name,
        value: metric.value,
        rating: metric.rating,
        route: metric.route,
        navigationType: metric.navigationType,
      }),
    );
    return { accepted: true };
  }
}
