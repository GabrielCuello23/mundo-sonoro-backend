import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ProducerProspectStatus, UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  ListProducerProspectsDto,
  UpdateProducerProspectStatusDto,
} from './dto/producer-prospects.dto';
import { ProducerProspectsService } from './producer-prospects.service';

@Controller('admin/youtube-producers')
@Roles(UserRole.SUPERADMIN)
export class ProducerProspectsController {
  constructor(private readonly prospects: ProducerProspectsService) {}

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
