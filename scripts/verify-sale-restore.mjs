import { PrismaClient } from '@prisma/client';
const url = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1'].includes(url.hostname) || !url.pathname.endsWith('_sales_test')) throw new Error('Isolated restore database required');
const db = new PrismaClient();
try {
  const order = await db.order.findFirstOrThrow({ where: { status: 'PAID' }, include: { items: { include: { contract: true, deliveryFiles: { include: { asset: true } } } } } });
  if (!order.items.length || order.items.some((item) => item.contract?.status !== 'ACTIVE' || !item.deliveryFiles.length || item.deliveryFiles.some((file) => file.asset.status !== 'READY'))) throw new Error('Paid purchase, contract or original file snapshot did not survive restore');
  console.info('RESTORE OK: paid purchase, active contract and original file references recovered. Object storage must be restored and checked separately.');
} finally { await db.$disconnect(); }
