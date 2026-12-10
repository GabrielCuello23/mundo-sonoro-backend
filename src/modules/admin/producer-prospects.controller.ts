import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ProducerProspectStatus, UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  ListProducerProspectsDto,
  DiscoverYoutubeBeatsDto,
  UpdateProducerProspectStatusDto,
} from './dto/producer-prospects.dto';
import { ProducerProspectsService } from './producer-prospects.service';
import { YoutubeBeatDiscoveryService } from './youtube-beat-discovery.service';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';

@Controller('admin/youtube-producers')
@Roles(UserRole.SUPERADMIN)
export class ProducerProspectsController {
  constructor(
    private readonly prospects: ProducerProspectsService,
    private readonly discovery: YoutubeBeatDiscoveryService,
  ) {}

  @Get('searches')
  searches() {
    return this.discovery.history();
  }

  @Post('searches')
  @HttpCode(202)
  discover(@Body() body: DiscoverYoutubeBeatsDto, @Req() request: AuthenticatedRequest) {
    return this.discovery.start(body, request.user!.id);
  }

  @Get()
  list(@Query() query: ListProducerProspectsDto) {
    return this.prospects.list(query);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateProducerProspectStatusDto,
  ) {
    if (body.status === ProducerProspectStatus.NO_RESPONSE) {
      return this.prospects.updateStatus(id, ProducerProspectStatus.PENDING_REVIEW);
    }
    return this.prospects.updateStatus(id, body.status);
  }
}
