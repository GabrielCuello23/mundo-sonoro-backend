import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { LandingRecommendationsService } from './landing-recommendations.service';
import {
  ReorderLandingRecommendationsDto,
  SaveLandingRecommendationDto,
  UpdateLandingRecommendationDto,
  UpdateLandingRecommendationSettingsDto,
} from './landing-recommendations.dto';

@Controller('public/landing/recommendations')
export class PublicLandingRecommendationsController {
  constructor(private readonly recommendations: LandingRecommendationsService) {}

  @Public({ session: false })
  @Get()
  list() {
    return this.recommendations.listPublic();
  }
}

@Controller('admin/landing/recommendations')
@Roles(UserRole.SUPERADMIN)
export class AdminLandingRecommendationsController {
  constructor(private readonly recommendations: LandingRecommendationsService) {}

  @Get()
  list() {
    return this.recommendations.listAdmin();
  }

  @Patch('settings')
  updateSettings(@Body() dto: UpdateLandingRecommendationSettingsDto) {
    return this.recommendations.updateSettings(dto.displayCount);
  }

  @Post()
  create(@Body() dto: SaveLandingRecommendationDto) {
    return this.recommendations.create(dto);
  }

  @Patch('order')
  reorder(@Body() dto: ReorderLandingRecommendationsDto) {
    return this.recommendations.reorder(dto.ids);
  }

  @Patch(':id')
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateLandingRecommendationDto,
  ) {
    return this.recommendations.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.recommendations.remove(id);
  }
}
