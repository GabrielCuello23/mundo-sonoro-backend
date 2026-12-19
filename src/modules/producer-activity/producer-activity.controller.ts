import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { ProducerActivityRangeDto, RecordProducerActivityDto } from './producer-activity.dto';
import { ProducerActivityService } from './producer-activity.service';

@Controller('producer-activity')
export class ProducerActivityController {
  constructor(private readonly activity: ProducerActivityService) {}

  @Post()
  @Roles(UserRole.PRODUCER)
  record(@Req() request: AuthenticatedRequest, @Body() dto: RecordProducerActivityDto) {
    return this.activity.record(request.user!.id, dto);
  }

  @Get('overview')
  @Roles(UserRole.SUPERADMIN)
  overview(@Query() query: ProducerActivityRangeDto) {
    return this.activity.overview(query.from, query.to, query.cohort);
  }

  @Get('producers/:id')
  @Roles(UserRole.SUPERADMIN)
  producer(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.activity.producerDetail(id);
  }
}
