import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Public as PublicRoute } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import type { Response } from 'express';
import { ClaimPurchaseDto } from './dto/claim-purchase.dto';
import { ListPurchasesDto } from './dto/list-purchases.dto';
import { PurchasesService } from './purchases.service';

@Controller('purchases')
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Get()
  @Roles(UserRole.BUYER)
  list(@Req() request: AuthenticatedRequest, @Query() query: ListPurchasesDto) {
    return this.purchases.listForUser(request.user!.id, query.page, query.pageSize);
  }

  @Get(':id')
  @PublicRoute()
  get(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-purchase-access-token') headerToken?: string,
    @Query('accessToken') queryToken?: string,
  ) {
    return this.purchases.getPurchase(id, request.user?.id, headerToken ?? queryToken);
  }

  @Get(':id/downloads')
  @PublicRoute()
  downloads(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-purchase-access-token') headerToken?: string,
    @Query('accessToken') queryToken?: string,
  ) {
    return this.purchases.listDownloads(id, request.user?.id, headerToken ?? queryToken);
  }

  @Get(':id/contracts')
  @PublicRoute()
  contracts(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-purchase-access-token') headerToken?: string,
    @Query('accessToken') queryToken?: string,
  ) {
    return this.purchases.listContracts(id, request.user?.id, headerToken ?? queryToken);
  }

  @Get(':id/contracts.pdf')
  @PublicRoute()
  async contractsPdf(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-purchase-access-token') headerToken: string | undefined,
    @Query('accessToken') queryToken: string | undefined,
    @Res() response: Response,
  ) {
    const pdf = await this.purchases.getContractsPdf(
      id,
      request.user?.id,
      headerToken ?? queryToken,
    );
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="mundo-sonoro-contratos-${id.slice(0, 8)}.pdf"`,
    );
    return response.send(Buffer.from(pdf));
  }

  @Post(':id/contracts/:contractId/accept')
  @PublicRoute()
  acceptContract(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @Headers('x-purchase-access-token') headerToken?: string,
    @Query('accessToken') queryToken?: string,
  ) {
    return this.purchases.acceptContract(
      id,
      contractId,
      request.user?.id,
      headerToken ?? queryToken,
    );
  }

  @Get('producer/orders/:id/contracts')
  @Roles(UserRole.PRODUCER)
  producerContracts(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.purchases.listContractsForProducer(id, request.user!.id);
  }

  @Post(':id/claim')
  @Roles(UserRole.BUYER)
  claim(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ClaimPurchaseDto,
  ) {
    return this.purchases.claimPurchase(id, request.user!.id, dto.accessToken);
  }
}
