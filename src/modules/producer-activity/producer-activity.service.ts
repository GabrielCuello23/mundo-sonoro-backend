import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ProducerActivityModule, UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RecordProducerActivityDto } from './producer-activity.dto';

const DAY_MS = 24 * 60 * 60 * 1000;
const BA_TIME_ZONE = 'America/Argentina/Buenos_Aires';

function validRange(fromValue: string, toValue: string) {
  const from = new Date(`${fromValue}T03:00:00.000Z`);
  const nextDay = new Date(`${toValue}T03:00:00.000Z`);
  const to = new Date(nextDay.getTime() + DAY_MS - 1);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from > to) {
    throw new BadRequestException('Rango de fechas inválido');
  }
  if (to.getTime() - from.getTime() > 366 * DAY_MS) {
    throw new BadRequestException('El rango máximo es de 366 días');
  }
  return { from, to };
}

function localParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

@Injectable()
export class ProducerActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async record(producerId: string, dto: RecordProducerActivityDto) {
    await this.prisma.producerActivityEvent.create({
      data: { producerId, module: dto.module, sessionId: dto.sessionId },
      select: { id: true },
    });
    return { recorded: true };
  }

  async overview(fromValue: string, toValue: string, cohort: 'all' | 'six-month-pro') {
    const { from, to } = validRange(fromValue, toValue);
    const cohortWhere =
      cohort === 'six-month-pro'
        ? {
            redeemedSubscriptionTickets: {
              some: { plan: 'PRO' as const, accessDurationMonths: 6 },
            },
          }
        : {};
    const producerFilter = {
      producer: { role: UserRole.PRODUCER, isActive: true, ...cohortWhere },
      createdAt: { gte: from, lte: to },
    } as const;
    const events = await this.prisma.producerActivityEvent.findMany({
      where: producerFilter,
      select: {
        producerId: true,
        module: true,
        sessionId: true,
        createdAt: true,
        producer: { select: { displayName: true, username: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100_000,
    });

    const byModule = new Map<ProducerActivityModule, { visits: number; producers: Set<string> }>();
    const byDay = new Map<string, Set<string>>();
    const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, visits: 0 }));
    const byProducer = new Map<
      string,
      {
        displayName: string;
        username: string | null;
        visits: number;
        modules: Set<ProducerActivityModule>;
        sessions: Set<string>;
        lastActivityAt: Date;
      }
    >();

    for (const event of events) {
      const moduleSummary = byModule.get(event.module) ?? {
        visits: 0,
        producers: new Set<string>(),
      };
      moduleSummary.visits += 1;
      moduleSummary.producers.add(event.producerId);
      byModule.set(event.module, moduleSummary);

      const parts = localParts(event.createdAt);
      const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
      const hour = Number(parts.hour);
      byHour[hour].visits += 1;
      const activeUsers = byDay.get(dateKey) ?? new Set<string>();
      activeUsers.add(event.producerId);
      byDay.set(dateKey, activeUsers);

      const userSummary = byProducer.get(event.producerId) ?? {
        displayName: event.producer.displayName,
        username: event.producer.username,
        visits: 0,
        modules: new Set<ProducerActivityModule>(),
        sessions: new Set<string>(),
        lastActivityAt: event.createdAt,
      };
      userSummary.visits += 1;
      userSummary.modules.add(event.module);
      userSummary.sessions.add(event.sessionId);
      if (event.createdAt > userSummary.lastActivityAt)
        userSummary.lastActivityAt = event.createdAt;
      byProducer.set(event.producerId, userSummary);
    }

    const cohortUsers = await this.prisma.user.findMany({
      where: {
        role: UserRole.PRODUCER,
        isActive: true,
        ...cohortWhere,
        createdAt: { gte: from, lte: to },
      },
      select: {
        id: true,
        username: true,
        storeName: true,
        bio: true,
        emailVerifiedAt: true,
        redeemedSubscriptionTickets: {
          where: { usedAt: { not: null } },
          select: { plan: true, accessDurationMonths: true, usedAt: true },
        },
        producerLanding: { select: { enabled: true, heroTitle: true, logoUrl: true } },
        beats: { select: { status: true, audioAsset: { select: { status: true } } } },
      },
    });
    const funnel = {
      registered: cohortUsers.length,
      inviteRedeemed: cohortUsers.filter((user) => user.redeemedSubscriptionTickets.length > 0)
        .length,
      emailVerified: cohortUsers.filter((user) => user.emailVerifiedAt).length,
      profileCompleted: cohortUsers.filter((user) =>
        Boolean(user.username && user.storeName && user.bio),
      ).length,
      firstUpload: cohortUsers.filter((user) => user.beats.length > 0).length,
      audioProcessed: cohortUsers.filter((user) =>
        user.beats.some((beat) => beat.audioAsset.status === 'READY'),
      ).length,
      firstPublished: cohortUsers.filter((user) =>
        user.beats.some((beat) => beat.status === 'PUBLISHED'),
      ).length,
      landingConfigured: cohortUsers.filter((user) =>
        Boolean(
          user.producerLanding?.enabled &&
          (user.producerLanding.heroTitle || user.producerLanding.logoUrl),
        ),
      ).length,
    };

    return {
      timezone: BA_TIME_ZONE,
      from: fromValue,
      to: toValue,
      trackedVisits: events.length,
      activeProducers: byProducer.size,
      sessions: new Set(events.map((event) => `${event.producerId}:${event.sessionId}`)).size,
      dailyActive: [...byDay.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, users]) => ({ date, producers: users.size })),
      hourlyActivity: byHour,
      modules: [...byModule.entries()]
        .map(([module, value]) => ({
          module,
          visits: value.visits,
          producers: value.producers.size,
        }))
        .sort((a, b) => b.visits - a.visits),
      topProducers: [...byProducer.entries()]
        .map(([id, value]) => ({
          id,
          displayName: value.displayName,
          username: value.username,
          visits: value.visits,
          modules: value.modules.size,
          sessions: value.sessions.size,
          lastActivityAt: value.lastActivityAt.toISOString(),
        }))
        .sort((a, b) => b.visits - a.visits)
        .slice(0, 20),
      funnel,
      funnelIsCurrentSnapshot: true,
    };
  }

  async producerDetail(producerId: string) {
    const producer = await this.prisma.user.findFirst({
      where: { id: producerId, role: UserRole.PRODUCER },
      select: {
        id: true,
        displayName: true,
        username: true,
        createdAt: true,
        emailVerifiedAt: true,
        redeemedSubscriptionTickets: {
          where: { usedAt: { not: null } },
          select: { plan: true, accessDurationMonths: true },
        },
        storeName: true,
        bio: true,
        producerSubscription: {
          select: { plan: true, freeAccessEndsAt: true, currentPeriodEndsAt: true },
        },
        producerLanding: { select: { enabled: true, heroTitle: true, logoUrl: true } },
        beats: { select: { status: true, audioAsset: { select: { status: true } } } },
      },
    });
    if (!producer) throw new NotFoundException('Productor no encontrado');
    const [events, grouped, recent] = await Promise.all([
      this.prisma.producerActivityEvent.findMany({
        where: { producerId },
        orderBy: { createdAt: 'desc' },
        take: 5000,
        select: { module: true, sessionId: true, createdAt: true },
      }),
      this.prisma.producerActivityEvent.groupBy({
        by: ['module'],
        where: { producerId },
        _count: { _all: true },
        _max: { createdAt: true },
      }),
      this.prisma.producerActivityEvent.findMany({
        where: { producerId },
        orderBy: { createdAt: 'desc' },
        take: 12,
        select: { module: true, createdAt: true },
      }),
    ]);
    const funnel = {
      inviteRedeemed: producer.redeemedSubscriptionTickets.length > 0,
      emailVerified: Boolean(producer.emailVerifiedAt),
      profileCompleted: Boolean(producer.username && producer.storeName && producer.bio),
      firstUpload: producer.beats.length > 0,
      audioProcessed: producer.beats.some((beat) => beat.audioAsset.status === 'READY'),
      firstPublished: producer.beats.some((beat) => beat.status === 'PUBLISHED'),
      landingConfigured: Boolean(
        producer.producerLanding?.enabled &&
        (producer.producerLanding.heroTitle || producer.producerLanding.logoUrl),
      ),
    };
    return {
      producer: {
        id: producer.id,
        displayName: producer.displayName,
        username: producer.username,
        createdAt: producer.createdAt.toISOString(),
        emailVerified: Boolean(producer.emailVerifiedAt),
        plan: producer.producerSubscription?.plan ?? null,
        accessEndsAt:
          producer.producerSubscription?.freeAccessEndsAt?.toISOString() ??
          producer.producerSubscription?.currentPeriodEndsAt?.toISOString() ??
          null,
      },
      lastActivityAt: events[0]?.createdAt.toISOString() ?? null,
      sessions: new Set(events.map((event) => event.sessionId)).size,
      moduleUsage: grouped.map((item) => ({
        module: item.module,
        visits: item._count._all,
        lastActivityAt: item._max.createdAt?.toISOString() ?? null,
      })),
      recentActivity: recent.map((event) => ({
        module: event.module,
        createdAt: event.createdAt.toISOString(),
      })),
      onboarding: funnel,
    };
  }
}
