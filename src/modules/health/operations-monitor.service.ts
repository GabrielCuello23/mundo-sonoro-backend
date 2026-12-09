import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DigitalPurchaseStatus, OrderStatus, PaymentStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { HealthService } from './health.service';

@Injectable()
export class OperationsMonitorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OperationsMonitorService.name);
  private timer?: ReturnType<typeof setInterval>;
  private lastAlert = 0;
  private running = false;
  constructor(
    private readonly health: HealthService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}
  onModuleInit() {
    this.timer = setInterval(() => void this.check(), 5 * 60_000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async check() {
    if (this.running) return;
    this.running = true;
    try {
      const problems: string[] = [];
      try {
        await this.health.getStatus();
      } catch {
        problems.push('Dependencias de la API no disponibles');
      }
      try {
        const olderThan = new Date(Date.now() - 30 * 60_000);
        const [payments, pendingKits, pendingServices, orders, kits] = await Promise.all([
          this.prisma.payment.count({
            where: {
              status: { in: [PaymentStatus.PENDING, PaymentStatus.IN_PROCESS] },
              createdAt: { lt: olderThan },
            },
          }),
          this.prisma.digitalProductPurchase.count({
            where: {
              status: DigitalPurchaseStatus.PENDING,
              providerPaymentId: { not: null },
              createdAt: { lt: olderThan },
            },
          }),
          this.prisma.serviceOrder.count({
            where: {
              paymentStatus: { in: [PaymentStatus.PENDING, PaymentStatus.IN_PROCESS] },
              providerPaymentId: { not: null },
              createdAt: { lt: olderThan },
            },
          }),
          this.prisma.order.count({
            where: {
              status: OrderStatus.PAID,
              receiptEmailSentAt: null,
              updatedAt: { lt: olderThan },
            },
          }),
          this.prisma.digitalProductPurchase.count({
            where: {
              status: DigitalPurchaseStatus.PAID,
              receiptEmailSentAt: null,
              updatedAt: { lt: olderThan },
            },
          }),
        ]);
        if (payments || pendingKits || pendingServices)
          problems.push(
            `Pagos pendientes por más de 30 minutos: ${payments + pendingKits + pendingServices}`,
          );
        if (orders || kits)
          problems.push(`Recibos pendientes por más de 30 minutos: ${orders + kits}`);
      } catch {
        problems.push('No se pudieron comprobar pagos y recibos pendientes');
      }
      if (!problems.length || Date.now() - this.lastAlert < 60 * 60_000) return;
      this.logger.warn(problems.join('; '));
      const recipient = this.config.get<string>('operations.alertEmail');
      const apiKey = this.config.get<string>('email.resendApiKey');
      if (!recipient || !apiKey) return;
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: this.config.getOrThrow<string>('email.from'),
          to: [recipient],
          subject: 'Alerta operativa de Mundo Sonoro',
          text: problems.join('\n'),
        }),
      });
      if (!response.ok) throw new Error(`Email de alerta rechazado: ${response.status}`);
      this.lastAlert = Date.now();
    } catch (error) {
      this.logger.error(
        'No se pudo enviar la alerta operativa',
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      this.running = false;
    }
  }
}
