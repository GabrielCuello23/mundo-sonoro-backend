import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import configuration from './config/configuration';
import { validateEnvironment } from './config/env.validation';
import { PrismaModule } from './database/prisma.module';
import { AdminModule } from './modules/admin/admin.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { FilesModule } from './modules/files/files.module';
import { HealthModule } from './modules/health/health.module';
import { IdentityModule } from './modules/identity/identity.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PurchasesModule } from './modules/purchases/purchases.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { UsersModule } from './modules/users/users.module';
import { SettingsModule } from './modules/settings/settings.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OffersModule } from './modules/offers/offers.module';
import { PlaylistsModule } from './modules/playlists/playlists.module';
import { RewardsModule } from './modules/rewards/rewards.module';
import { RankingsModule } from './modules/rankings/rankings.module';
import { ProductsModule } from './modules/products/products.module';
import { SessionGuard } from './common/guards/session.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { CsrfGuard } from './common/guards/csrf.guard';
import { RateLimitGuard } from './common/guards/rate-limit.guard';
import { RedisRateLimitService } from './common/services/redis-rate-limit.service';
import { RetentionCleanupService } from './common/services/retention-cleanup.service';
import { MembershipsModule } from './modules/memberships/memberships.module';
import { AssistantModule } from './modules/assistant/assistant.module';
import { LandingRecommendationsModule } from './modules/landing-recommendations/landing-recommendations.module';
import { LaunchModule } from './modules/launch/launch.module';
import { ProducerActivityModule } from './modules/producer-activity/producer-activity.module';
import { SupportReportsModule } from './modules/support-reports/support-reports.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [configuration],
      validate: validateEnvironment,
    }),
    PrismaModule,
    HealthModule,
    IdentityModule,
    UsersModule,
    TenantsModule,
    CatalogModule,
    OrdersModule,
    PaymentsModule,
    PurchasesModule,
    FilesModule,
    AdminModule,
    SettingsModule,
    SubscriptionsModule,
    NotificationsModule,
    OffersModule,
    PlaylistsModule,
    RewardsModule,
    RankingsModule,
    ProductsModule,
    MembershipsModule,
    AssistantModule,
    LandingRecommendationsModule,
    LaunchModule,
    ProducerActivityModule,
    SupportReportsModule,
  ],
  providers: [
    RedisRateLimitService,
    RetentionCleanupService,
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
