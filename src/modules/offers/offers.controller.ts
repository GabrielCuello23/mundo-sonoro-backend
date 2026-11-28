import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { OffersService } from './offers.service';
import { CreateBundleDto } from './dto/create-bundle.dto';
import { UpdateBundleDto } from './dto/update-bundle.dto';
import { CreateCouponDto } from './dto/create-coupon.dto';
import { UpdateCouponDto } from './dto/update-coupon.dto';

@Controller('offers')
export class OffersController {
  constructor(private readonly offers: OffersService) {}

  @Get('bundles')
  @Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
  async listBundles(@Req() request: AuthenticatedRequest) {
    return this.offers.listBundles(request.user!.id);
  }
  @Post('bundles')
  @Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
  async createBundle(@Req() request: AuthenticatedRequest, @Body() dto: CreateBundleDto) {
    return this.offers.createBundle(request.user!.id, dto);
  }
  @Patch('bundles/:id')
  @Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
  async updateBundle(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateBundleDto,
  ) {
    return this.offers.updateBundle(request.user!.id, id, dto);
  }
  @Delete('bundles/:id')
  @Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
  async deleteBundle(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.offers.deleteBundle(request.user!.id, id);
  }
  @Get('coupons')
  @Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
  async listCoupons(@Req() request: AuthenticatedRequest) {
    return this.offers.listCoupons(request.user!.id);
  }
  @Post('coupons')
  @Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
  async createCoupon(@Req() request: AuthenticatedRequest, @Body() dto: CreateCouponDto) {
    return this.offers.createCoupon(request.user!.id, dto);
  }
  @Patch('coupons/:id')
  @Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
  async updateCoupon(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCouponDto,
  ) {
    return this.offers.updateCoupon(request.user!.id, id, dto);
  }
  @Delete('coupons/:id')
  @Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
  async deleteCoupon(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.offers.deleteCoupon(request.user!.id, id);
  }
}
