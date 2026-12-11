import { BadRequestException } from '@nestjs/common';
import { PaymentStatus, Prisma } from '@prisma/client';

export async function lockCheckoutBeats(
  tx: Prisma.TransactionClient,
  lines: Array<{ beatId: string; licenseId: string; exclusive: boolean }>,
): Promise<void> {
  const ids = [...new Set(lines.map((line) => line.beatId))].sort();
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM beats WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE`,
  );
  const beats = await tx.beat.findMany({
    where: {
      id: { in: ids },
      status: 'PUBLISHED',
      exclusiveSoldAt: null,
      exclusiveReservedOrderId: null,
      owner: { isActive: true, role: 'PRODUCER' },
      OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
      audioAsset: { status: 'READY' },
    },
    select: { id: true, licenses: { where: { enabled: true }, select: { id: true } } },
  });
  if (
    beats.length !== ids.length ||
    lines.some(
      (line) =>
        !beats
          .find((beat) => beat.id === line.beatId)
          ?.licenses.some((license) => license.id === line.licenseId),
    )
  )
    throw new BadRequestException('El beat o la licencia ya no están disponibles.');
  const exclusiveIds = lines.filter((line) => line.exclusive).map((line) => line.beatId);
  if (
    exclusiveIds.length &&
    (await tx.orderItem.count({
      where: { beatId: { in: exclusiveIds }, order: { status: 'PENDING' } },
    }))
  )
    throw new BadRequestException('El beat tiene un pago en curso. Probá nuevamente más tarde.');
}

export async function reserveExclusiveBeats(
  tx: Prisma.TransactionClient,
  orderId: string,
  beatIds: string[],
): Promise<void> {
  if (!beatIds.length) return;
  const changed = await tx.beat.updateMany({
    where: { id: { in: beatIds }, exclusiveSoldAt: null, exclusiveReservedOrderId: null },
    data: { exclusiveReservedOrderId: orderId },
  });
  if (changed.count !== new Set(beatIds).size)
    throw new BadRequestException('La exclusividad ya está reservada.');
}

export function canApplyPaymentStatus(current: PaymentStatus, next: PaymentStatus): boolean {
  if (current === PaymentStatus.REFUNDED || current === PaymentStatus.CHARGED_BACK)
    return current === next;
  if (current === PaymentStatus.APPROVED)
    return [PaymentStatus.APPROVED, PaymentStatus.REFUNDED, PaymentStatus.CHARGED_BACK].includes(
      next as never,
    );
  return true;
}

export function isDefinitiveProviderFailure(error: unknown): boolean {
  const failure = error as
    { status?: number; statusCode?: number; response?: { status?: number } } | undefined;
  return [400, 401, 403, 404, 422].includes(
    Number(failure?.status ?? failure?.statusCode ?? failure?.response?.status),
  );
}
