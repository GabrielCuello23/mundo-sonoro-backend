import { ReceiptQueueService } from './receipt-queue.service';
import { ReceiptWorkerService } from './receipt-worker.service';
import { Module } from '@nestjs/common';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { ReceiptReconciliationService } from './receipt-reconciliation.service';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { RewardsModule } from '../rewards/rewards.module';
import { PaymentReconciliationService } from './payment-reconciliation.service';

@Module({
  imports: [SubscriptionsModule, RewardsModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    PaymentReconciliationService,
    ReceiptReconciliationService,
    ReceiptQueueService,
    ReceiptWorkerService,
  ],
})
export class PaymentsModule {}
