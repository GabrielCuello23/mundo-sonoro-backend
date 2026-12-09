import { PublicPageQueryDto, PublicProductQueryDto } from '../../common/dto/public-page-query.dto';
import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import {
  AttachDigitalProductFileDto,
  AttachDigitalProductPreviewDto,
  CreateDigitalProductDto,
  CreateDigitalProductLicenseDto,
  CreateServiceOfferingDto,
  CreateServiceOrderDto,
  AttachServiceOrderFileDto,
  DeliverServiceOrderDto,
  UpdateDigitalProductDto,
  UpdateDigitalProductLicenseDto,
  UpdateServiceOfferingDto,
  UpdateServiceOrderStatusDto,
} from './products.dto';
import { ProductsService } from './products.service';

@Controller('digital-products')
@Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
export class DigitalProductsController {
  constructor(private readonly products: ProductsService) {}
  @Post() create(@Req() request: AuthenticatedRequest, @Body() dto: CreateDigitalProductDto) {
    return this.products.createDigitalProduct(request.user!.id, dto);
  }
  @Get('mine') mine(@Req() request: AuthenticatedRequest) {
    return this.products.listMineDigitalProducts(request.user!.id);
  }
  @Patch(':id') update(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateDigitalProductDto,
  ) {
    return this.products.updateDigitalProduct(request.user!.id, id, dto);
  }
  @Post(':id/files') attach(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AttachDigitalProductFileDto,
  ) {
    return this.products.attachDigitalProductFile(request.user!.id, id, dto);
  }
  @Post(':id/previews') attachPreview(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AttachDigitalProductPreviewDto,
  ) {
    return this.products.attachDigitalProductPreview(request.user!.id, id, dto);
  }
  @Post(':id/licenses') createLicense(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateDigitalProductLicenseDto,
  ) {
    return this.products.createDigitalProductLicense(request.user!.id, id, dto);
  }
  @Patch(':id/licenses/:licenseId') updateLicense(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('licenseId', new ParseUUIDPipe()) licenseId: string,
    @Body() dto: UpdateDigitalProductLicenseDto,
  ) {
    return this.products.updateDigitalProductLicense(request.user!.id, id, licenseId, dto);
  }
  @Get(':id/license-sales') sales(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.products.listDigitalProductLicenseSales(request.user!.id, id);
  }
}

@Controller('public/digital-products')
export class PublicDigitalProductsController {
  constructor(private readonly products: ProductsService) {}
  @Public({ session: false }) @Get() list(@Query() query: PublicProductQueryDto) {
    return this.products.listPublicDigitalProducts(query.q, query.type, query.page, query.pageSize);
  }
  @Public({ session: false }) @Get(':idOrSlug') get(@Param('idOrSlug') idOrSlug: string) {
    return this.products.getPublicDigitalProduct(idOrSlug);
  }
}

@Controller('service-offerings')
@Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
export class ServiceOfferingsController {
  constructor(private readonly products: ProductsService) {}
  @Post() create(@Req() request: AuthenticatedRequest, @Body() dto: CreateServiceOfferingDto) {
    return this.products.createServiceOffering(request.user!.id, dto);
  }
  @Get('mine') mine(@Req() request: AuthenticatedRequest) {
    return this.products.listMineServiceOfferings(request.user!.id);
  }
  @Patch(':id') update(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateServiceOfferingDto,
  ) {
    return this.products.updateServiceOffering(request.user!.id, id, dto);
  }
}

@Controller('public/services')
export class PublicServicesController {
  constructor(private readonly products: ProductsService) {}
  @Public({ session: false }) @Get() list(@Query() query: PublicProductQueryDto) {
    return this.products.listPublicServices(query.q, query.page, query.pageSize);
  }
  @Public({ session: false }) @Get(':idOrSlug') get(@Param('idOrSlug') idOrSlug: string) {
    return this.products.getPublicServiceOffering(idOrSlug);
  }
}

@Controller('public/producers')
export class PublicProducerProductsController {
  constructor(private readonly products: ProductsService) {}
  @Public({ session: false }) @Get(':handle/extras') extras(
    @Param('handle') handle: string,
    @Query() query: PublicPageQueryDto,
  ) {
    return this.products.getPublicProducerExtras(handle, query.page, query.pageSize);
  }
}

@Controller('service-orders')
@Roles(UserRole.BUYER, UserRole.PRODUCER, UserRole.SUPERADMIN)
export class ServiceOrdersController {
  constructor(private readonly products: ProductsService) {}
  @Post() create(@Req() request: AuthenticatedRequest, @Body() dto: CreateServiceOrderDto) {
    return this.products.createServiceOrder(request.user!.id, dto);
  }
  @Get('mine') mine(@Req() request: AuthenticatedRequest) {
    return this.products.listServiceOrders(
      request.user!.id,
      request.user!.role === UserRole.PRODUCER,
    );
  }
  @Patch(':id/status') status(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateServiceOrderStatusDto,
  ) {
    return this.products.updateServiceOrderStatus(request.user!.id, id, dto);
  }
  @Post(':id/files') attachFile(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AttachServiceOrderFileDto,
  ) {
    return this.products.attachServiceOrderFile(request.user!.id, id, dto);
  }
  @Post(':id/deliver') deliver(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: DeliverServiceOrderDto,
  ) {
    return this.products.deliverServiceOrder(request.user!.id, id, dto);
  }
  @Post(':id/revision') revision(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { note?: string },
  ) {
    return this.products.requestServiceRevision(request.user!.id, id, body?.note);
  }
  @Post(':id/complete') complete(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.products.completeServiceOrder(request.user!.id, id);
  }
}

@Controller('digital-purchases')
export class DigitalPurchasesController {
  constructor(private readonly products: ProductsService) {}
  @Roles(UserRole.BUYER, UserRole.PRODUCER, UserRole.STAFF, UserRole.ADMIN, UserRole.SUPERADMIN)
  @Get('mine')
  mine(@Req() request: AuthenticatedRequest) {
    return this.products.listDigitalPurchases(request.user!.id);
  }

  @Public()
  @Get(':id/downloads')
  downloads(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-purchase-access-token') accessToken?: string,
  ) {
    return this.products.getDigitalPurchaseDownloads(id, request.user?.id, accessToken);
  }

  @Public()
  @Get(':id/contract')
  contract(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-purchase-access-token') accessToken?: string,
  ) {
    return this.products.getDigitalPurchaseContract(id, request.user?.id, accessToken);
  }
}
