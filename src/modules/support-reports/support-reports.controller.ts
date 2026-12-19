import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { CreateBugReportDto } from './dto/create-bug-report.dto';
import { UpdateBugReportDto } from './dto/update-bug-report.dto';
import { SupportReportsService } from './support-reports.service';

@Controller('support/reports')
export class SupportReportsController {
  constructor(private readonly reports: SupportReportsService) {}

  @Post()
  @Roles(UserRole.BUYER, UserRole.PRODUCER)
  create(@Req() request: AuthenticatedRequest, @Body() body: CreateBugReportDto) {
    return this.reports.create(request.user!.id, body);
  }

  @Get('mine')
  @Roles(UserRole.BUYER, UserRole.PRODUCER)
  mine(@Req() request: AuthenticatedRequest) {
    return this.reports.mine(request.user!.id);
  }
}

@Controller('admin/bug-reports')
@Roles(UserRole.SUPERADMIN)
export class AdminBugReportsController {
  constructor(private readonly reports: SupportReportsService) {}

  @Get()
  list(
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.reports.list(status, page, pageSize);
  }

  @Patch(':id')
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() request: AuthenticatedRequest,
    @Body() body: UpdateBugReportDto,
  ) {
    return this.reports.update(id, request.user!.id, body);
  }
}
