import { Module } from '@nestjs/common';
import {
  AdminLandingRecommendationsController,
  PublicLandingRecommendationsController,
} from './landing-recommendations.controller';
import { LandingRecommendationsService } from './landing-recommendations.service';

@Module({
  controllers: [AdminLandingRecommendationsController, PublicLandingRecommendationsController],
  providers: [LandingRecommendationsService],
})
export class LandingRecommendationsModule {}
