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
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { CatalogService } from '../catalog/catalog.service';
import {
  CreateAfterSalesCaseDto,
  ListAfterSalesCasesDto,
  UpdateAfterSalesCaseDto,
} from './dto/after-sales.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminService } from './admin.service';
import {
  AdjustRewardPointsDto,
  AdminListQueryDto,
  BusinessOverviewQueryDto,
  RewardTransactionsQueryDto,
  ReviewBeatDto,
} from './dto/admin-list-query.dto';

@Controller('admin')
@Roles(UserRole.SUPERADMIN)
export class SuperadminController {
  constructor(
    private readonly admin: AdminService,
    private readonly catalog: CatalogService,
  ) {}

  @Get('business/overview')
  businessOverview(@Query() query: BusinessOverviewQueryDto) {
    return this.admin.getBusinessOverview(query.from, query.to);
  }

  @Get('after-sales/cases')
  afterSalesCases(@Query() query: ListAfterSalesCasesDto) {
    return this.admin.listAfterSalesCases(query);
  }

  @Post('after-sales/cases')
  createAfterSalesCase(@Req() request: AuthenticatedRequest, @Body() dto: CreateAfterSalesCaseDto) {
    return this.admin.createAfterSalesCase(request.user!.id, dto);
  }

  @Patch('after-sales/cases/:caseId')
  updateAfterSalesCase(
    @Param('caseId', new ParseUUIDPipe()) caseId: string,
    @Body() dto: UpdateAfterSalesCaseDto,
  ) {
    return this.admin.updateAfterSalesCase(caseId, dto);
  }

  @Get('rewards')
  rewards(@Query() query: RewardTransactionsQueryDto) {
    return this.admin.listRewardTransactions(query);
  }

  @Get('rewards/analytics')
  rewardAnalytics(@Query() query: RewardTransactionsQueryDto) {
    return this.admin.getRewardAnalytics(query.from, query.to);
  }

  @Post('rewards/:producerId/adjustment')
  adjustRewardPoints(
    @Req() request: AuthenticatedRequest,
    @Param('producerId', new ParseUUIDPipe()) producerId: string,
    @Body() dto: AdjustRewardPointsDto,
  ) {
    return this.admin.adjustRewardPoints(request.user!.id, producerId, dto.pointsDelta, dto.reason);
  }

  @Get('moderation/beats')
  moderationQueue(@Query() query: AdminListQueryDto) {
    return this.catalog.listModerationQueue(query.page, query.pageSize, query.q);
  }

  @Post('moderation/beats/:beatId/decision')
  decideModeration(
    @Req() request: AuthenticatedRequest,
    @Param('beatId', new ParseUUIDPipe()) beatId: string,
    @Body() dto: ReviewBeatDto,
  ) {
    return this.catalog.reviewBeat(request.user!.id, beatId, dto.decision, dto.reason);
  }

  @Get('moderation/decisions')
  moderationDecisions(@Query() query: AdminListQueryDto) {
    return this.admin.listModerationDecisions(query);
  }

  @Get('audit')
  audit(@Query() query: AdminListQueryDto) {
    return this.admin.listAuditLogs(query);
  }
}
