import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import {
  CreateMembershipContentDto,
  CreateMembershipPlanDto,
  UpdateMembershipContentDto,
  UpdateMembershipPlanDto,
} from './memberships.dto';
import { MembershipsService } from './memberships.service';

@Controller('producer/memberships')
@Roles(UserRole.PRODUCER)
export class ProducerMembershipsController {
  constructor(private readonly memberships: MembershipsService) {}

  @Get('plans')
  plans(@Req() request: AuthenticatedRequest) {
    return this.memberships.listMinePlans(request.user!.id);
  }

  @Post('plans')
  createPlan(@Req() request: AuthenticatedRequest, @Body() dto: CreateMembershipPlanDto) {
    return this.memberships.createPlan(request.user!.id, dto);
  }

  @Patch('plans/:id')
  updatePlan(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateMembershipPlanDto,
  ) {
    return this.memberships.updatePlan(request.user!.id, id, dto);
  }

  @Get('content')
  content(@Req() request: AuthenticatedRequest) {
    return this.memberships.listMineContent(request.user!.id);
  }

  @Post('content')
  createContent(@Req() request: AuthenticatedRequest, @Body() dto: CreateMembershipContentDto) {
    return this.memberships.createContent(request.user!.id, dto);
  }

  @Patch('content/:id')
  updateContent(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateMembershipContentDto,
  ) {
    return this.memberships.updateContent(request.user!.id, id, dto);
  }
}

@Controller('public/producers')
export class PublicMembershipsController {
  constructor(private readonly memberships: MembershipsService) {}

  @Public({ session: false })
  @Get(':handle/memberships')
  get(@Param('handle') handle: string) {
    return this.memberships.getPublicMemberships(handle);
  }
}
