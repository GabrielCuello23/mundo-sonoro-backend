import {
  Body,
  Controller,
  Get,
  Headers,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { CreateMercadoPagoPaymentDto } from './dto/create-mercadopago-payment.dto';
import { CreateSubscriptionPaymentDto } from './dto/create-subscription-payment.dto';
import { CreateSubscriptionOrderDto } from './dto/create-subscription-order.dto';
import { QuotePaymentDto } from './dto/quote-payment.dto';
import { PaymentsService } from './payments.service';

@Controller('payments')
export class PaymentsController {
  private readonly logger = new Logger(PaymentsController.name);

  constructor(private readonly payments: PaymentsService) {}

  @Get('mercadopago/connect')
  @Roles(UserRole.PRODUCER)
  async connectMercadoPago(@Req() request: AuthenticatedRequest, @Res() response: Response) {
    const url = await this.payments.startMercadoPagoConnection(request.user!.id);
    return response.redirect(url);
  }

  @Public({ session: false })
  @Get('mercadopago/oauth/callback')
  async mercadoPagoCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') providerError: string | undefined,
    @Res() response: Response,
  ) {
    const redirectUri = this.payments.frontendProfileRedirect();
    if (providerError || !code || !state)
      return response.redirect(`${redirectUri}?mercadopago=error`);
    try {
      await this.payments.completeMercadoPagoConnection(code, state);
      return response.redirect(`${redirectUri}?mercadopago=connected`);
    } catch {
      return response.redirect(`${redirectUri}?mercadopago=error`);
    }
  }

  @Get('mercadopago/account')
  @Roles(UserRole.PRODUCER)
  getMercadoPagoAccount(@Req() request: AuthenticatedRequest) {
    return this.payments.getMercadoPagoConnection(request.user!.id);
  }

  @Post('mercadopago/disconnect')
  @Roles(UserRole.PRODUCER)
  async disconnectMercadoPago(@Req() request: AuthenticatedRequest) {
    await this.payments.disconnectMercadoPago(request.user!.id);
    return { connected: false };
  }

  @Public({ session: false })
  @Post('mercadopago/quote')
  quoteMercadoPagoPayment(@Body() dto: QuotePaymentDto) {
    return this.payments.quoteMercadoPagoPayment(dto);
  }

  @Public()
  @Post('mercadopago')
  createMercadoPagoPayment(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateMercadoPagoPaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payments
      .createMercadoPagoPayment(dto, request.user?.id, idempotencyKey)
      .catch((error: unknown) => {
        const failure = error as {
          name?: unknown;
          error?: unknown;
          causes?: unknown;
          status?: unknown;
          statusCode?: unknown;
          response?: {
            status?: unknown;
            data?: { error?: unknown; message?: unknown; cause?: unknown };
          };
        };
        const safeMessage = error instanceof Error ? error.message.slice(0, 240) : 'unknown';
        const providerData = failure.response?.data;
        this.logger.error(
          JSON.stringify({
            event: 'mercadopago_payment_error',
            name: typeof failure.name === 'string' ? failure.name : 'unknown',
            status: failure.status ?? failure.statusCode ?? failure.response?.status ?? null,
            message: safeMessage,
            providerError:
              typeof failure.error === 'string'
                ? failure.error.slice(0, 240)
                : (providerData?.error ?? null),
            providerMessage: providerData?.message ?? null,
            providerCause: providerData?.cause ?? null,
            providerCauses: Array.isArray(failure.causes) ? failure.causes : null,
          }),
        );
        throw error;
      });
  }

  @Post('mercadopago/subscription')
  @Roles(UserRole.PRODUCER)
  createSubscriptionPayment(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateSubscriptionPaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payments.createSubscriptionPayment(request.user!.id, dto, idempotencyKey);
  }

  @Post('mercadopago/subscription-order')
  @Roles(UserRole.PRODUCER)
  createSubscriptionOrder(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateSubscriptionOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payments.createSubscriptionOrder(request.user!.id, dto, idempotencyKey);
  }

  @Get('mercadopago/subscription/sync')
  @Roles(UserRole.PRODUCER)
  syncSubscriptionPayment(
    @Req() request: AuthenticatedRequest,
    @Query('paymentId') paymentId: string,
  ) {
    return this.payments.syncSubscriptionPayment(request.user!.id, paymentId);
  }

  @Get('mercadopago/subscription/order-sync')
  @Roles(UserRole.PRODUCER)
  syncSubscriptionOrder(@Req() request: AuthenticatedRequest, @Query('orderId') orderId: string) {
    return this.payments.syncSubscriptionOrder(request.user!.id, orderId);
  }

  @Public({ session: false })
  @Post('mercadopago/webhook')
  async processMercadoPagoWebhook(
    @Body() body: Record<string, unknown>,
    @Query() query: Record<string, unknown>,
    @Headers('x-signature') signature?: string,
    @Headers('x-request-id') requestId?: string,
  ) {
    const reference = requestId?.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100) || 'missing';
    try {
      const result = await this.payments.processMercadoPagoWebhook(
        body,
        query,
        signature,
        requestId,
      );
      this.logger.log(`Webhook Mercado Pago procesado: request ${reference}`);
      return result;
    } catch (error) {
      this.logger.warn(`Webhook Mercado Pago fallido: request ${reference}`);
      throw error;
    }
  }

  @Public()
  @Get('orders/:id')
  getOrderStatus(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-purchase-access-token') headerToken?: string,
  ) {
    return this.payments.getOrderStatus(id, request.user?.id, headerToken);
  }
}
