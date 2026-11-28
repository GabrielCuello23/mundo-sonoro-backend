import 'dotenv/config';
import { PrismaClient, UserRole } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) throw new Error('Uso: npm run db:promote-superadmin -- email@dominio.com');

  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });
  if (!user) throw new Error(`No existe un usuario con email ${email}.`);

  await prisma.user.update({ where: { id: user.id }, data: { role: UserRole.SUPERADMIN } });
  await prisma.auditLog.create({
    data: {
      userId: user.id,
      action: 'USER_ROLE_BOOTSTRAPPED',
      entityType: 'USER',
      entityId: user.id,
      metadata: { previousRole: user.role, nextRole: UserRole.SUPERADMIN },
    },
  });
  console.log(`Usuario ${email} promovido a SUPERADMIN.`);
}

main().finally(() => prisma.$disconnect());
