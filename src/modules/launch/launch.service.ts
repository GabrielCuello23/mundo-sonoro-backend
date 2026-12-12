import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LaunchWaitlistRole, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { JoinLaunchWaitlistDto } from './dto/join-launch-waitlist.dto';
import { SendLaunchAnnouncementDto } from './dto/send-launch-announcement.dto';

const DEFAULT_BETA_LIMIT = 500;

@Injectable()
export class LaunchService {
  private readonly logger = new Logger(LaunchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async getPublicSettings() {
    const settings = await this.getSettings();
    const [total, producers, buyers] = await this.prisma.$transaction([
      this.prisma.launchWaitlistEntry.count(),
      this.prisma.launchWaitlistEntry.count({ where: { role: LaunchWaitlistRole.PRODUCER } }),
      this.prisma.launchWaitlistEntry.count({ where: { role: LaunchWaitlistRole.BUYER } }),
    ]);
    return {
      launchAt: settings.launchAt.toISOString(),
      betaLimit: DEFAULT_BETA_LIMIT,
      waitlist: { total, producers, buyers },
    };
  }

  async joinWaitlist(dto: JoinLaunchWaitlistDto) {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.launchWaitlistEntry.findUnique({
      where: { email },
      select: { id: true },
    });
    const entry = await this.prisma.launchWaitlistEntry.upsert({
      where: { email },
      update: { role: dto.role },
      create: { email, role: dto.role },
      select: { id: true, email: true, role: true, createdAt: true },
    });
    return { ok: true, alreadyRegistered: Boolean(existing), role: entry.role };
  }

  async getSettings() {
    const configured = await this.prisma.platformLaunchSettings.findUnique({
      where: { id: 'global' },
    });
    if (configured) return configured;
    const configuredAt = this.config.get<string>('launch.at');
    const configuredDate = configuredAt ? new Date(configuredAt) : null;
    const launchAt =
      configuredDate && !Number.isNaN(configuredDate.getTime())
        ? configuredDate
        : new Date(`${new Date().getUTCFullYear()}-12-20T00:00:00.000Z`);
    return this.prisma.platformLaunchSettings.upsert({
      where: { id: 'global' },
      update: {},
      create: { id: 'global', launchAt },
    });
  }

  async updateSettings(launchAtValue: string) {
    const launchAt = new Date(launchAtValue);
    if (Number.isNaN(launchAt.getTime()))
      throw new BadRequestException('La fecha de lanzamiento no es válida.');
    const settings = await this.prisma.platformLaunchSettings.upsert({
      where: { id: 'global' },
      update: { launchAt },
      create: { id: 'global', launchAt },
    });
    return { launchAt: settings.launchAt.toISOString() };
  }

  async listWaitlist(query: Record<string, string | undefined>) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
    const role = query.role === 'PRODUCER' || query.role === 'BUYER' ? query.role : undefined;
    const from = query.from ? new Date(`${query.from}T00:00:00.000Z`) : undefined;
    const to = query.to ? new Date(`${query.to}T23:59:59.999Z`) : undefined;
    const where: Prisma.LaunchWaitlistEntryWhereInput = {
      ...(role ? { role } : {}),
      ...(from || to
        ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
        : {}),
    };
    const [total, items, producers, buyers, daily] = await this.prisma.$transaction([
      this.prisma.launchWaitlistEntry.count({ where }),
      this.prisma.launchWaitlistEntry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.launchWaitlistEntry.count({
        where: { ...where, role: LaunchWaitlistRole.PRODUCER },
      }),
      this.prisma.launchWaitlistEntry.count({
        where: { ...where, role: LaunchWaitlistRole.BUYER },
      }),
      this.prisma.$queryRaw<Array<{ day: Date; count: bigint }>>(
        Prisma.sql`SELECT DATE_TRUNC('day', "createdAt") AS day, COUNT(*)::bigint AS count FROM "launch_waitlist_entries" ${from || to ? Prisma.sql`WHERE ${from ? Prisma.sql`"createdAt" >= ${from}` : Prisma.empty} ${from && to ? Prisma.sql`AND` : Prisma.empty} ${to ? Prisma.sql`"createdAt" <= ${to}` : Prisma.empty}` : Prisma.empty} GROUP BY 1 ORDER BY 1 DESC`,
      ),
    ]);
    return {
      items: items.map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      })),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      summary: { total, producers, buyers },
      daily: daily.map((item) => ({
        day: item.day.toISOString().slice(0, 10),
        count: Number(item.count),
      })),
    };
  }

  async sendAnnouncement(dto: SendLaunchAnnouncementDto) {
    const entries = await this.prisma.launchWaitlistEntry.findMany({
      orderBy: { createdAt: 'asc' },
    });
    const apiKey = this.config.get<string>('email.resendApiKey');
    if (!apiKey)
      throw new ServiceUnavailableException('El proveedor de email no está configurado.');
    const settings = await this.getSettings();
    const launchDate = new Intl.DateTimeFormat('es-AR', {
      dateStyle: 'long',
      timeZone: 'America/Argentina/Buenos_Aires',
    }).format(settings.launchAt);
    const subject =
      dto.kind === 'LAUNCH' ? 'Mundo Sonoro ya está disponible' : 'Falta poco para Mundo Sonoro';
    const defaultMessage =
      dto.kind === 'LAUNCH'
        ? 'La plataforma ya está disponible. Los primeros 500 productores y compradores podrán crear su cuenta beta.'
        : 'La plataforma está por salir. Estate atento: te avisaremos apenas se acerque el lanzamiento.';
    let sent = 0;
    for (const entry of entries) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: this.config.getOrThrow<string>('email.from'),
          to: [entry.email],
          subject,
          text: `${defaultMessage}\n\nFecha de lanzamiento: ${launchDate}\n\n${dto.message ?? ''}`,
          html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto"><h1>Mundo Sonoro</h1><p>${this.escapeHtml(defaultMessage)}</p><p><strong>Fecha de lanzamiento:</strong> ${this.escapeHtml(launchDate)}</p><p>${this.escapeHtml(dto.message ?? '')}</p></div>`,
        }),
      });
      if (!response.ok) {
        this.logger.warn(`Resend rechazó el aviso para ${entry.email}: ${response.status}`);
        continue;
      }
      sent += 1;
      await this.prisma.launchWaitlistEntry.update({
        where: { id: entry.id },
        data: { notifiedAt: new Date() },
      });
    }
    return { sent, total: entries.length, kind: dto.kind };
  }

  private escapeHtml(value: string) {
    return value.replace(
      /[&<>'"]/g,
      (character) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character] ??
        character,
    );
  }
}
