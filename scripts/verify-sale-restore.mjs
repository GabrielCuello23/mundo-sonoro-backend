import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
const url = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1'].includes(url.hostname) || !url.pathname.endsWith('_sales_test'))
  throw new Error('Isolated restore database required');
const db = new PrismaClient();
try {
  const order = await db.order.findFirstOrThrow({
    where: { status: 'PAID' },
    include: {
      items: { include: { contract: true, deliveryFiles: { include: { asset: true } } } },
    },
  });
  if (
    !order.items.length ||
    order.items.some(
      (item) =>
        item.contract?.status !== 'ACTIVE' ||
        !item.deliveryFiles.length ||
        item.deliveryFiles.some((file) => file.asset.status !== 'READY'),
    )
  )
    throw new Error('Paid purchase, contract or original file snapshot did not survive restore');
  const manifest = JSON.parse(
    await readFile(join(process.env.SALES_STORAGE_BACKUP_DIR, 'manifest.json'), 'utf8'),
  );
  for (const item of order.items) {
    if (
      createHash('sha256').update(item.contract.content).digest('hex') !== item.contract.contentHash
    )
      throw new Error('Contract content hash changed');
    for (const { asset } of item.deliveryFiles) {
      const object = manifest.find((entry) => entry.key === asset.objectKey);
      if (!object) throw new Error('Original file missing from object backup');
      const bytes = await readFile(join(process.env.SALES_STORAGE_BACKUP_DIR, object.filename));
      if (
        createHash('sha256').update(bytes).digest('hex') !== object.sha256 ||
        bytes.length !== asset.sizeBytes
      )
        throw new Error('Restored file differs from purchased original');
    }
  }
  console.info(
    'RESTORE OK: paid purchase, active contract and original file references recovered. Local object backup restored with matching original bytes and contract hashes. Production provider recovery still requires a separate drill.',
  );
} finally {
  await db.$disconnect();
}
