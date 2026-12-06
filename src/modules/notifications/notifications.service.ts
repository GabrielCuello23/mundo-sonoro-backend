import { Injectable, MessageEvent, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Observable, Subscriber, interval, map, merge } from 'rxjs';
import { PrismaService } from '../../database/prisma.service';

@Injectable()
export class NotificationsService {
  private readonly clients = new Map<string, Set<Subscriber<MessageEvent>>>();

  constructor(private readonly prisma: PrismaService) {}

  async create(data: Prisma.NotificationUncheckedCreateInput) {
    const notification = await this.prisma.notification.create({ data });
    this.publish(notification.userId);
    return notification;
  }

  stream(userId: string): Observable<MessageEvent> {
    const notifications = new Observable<MessageEvent>((subscriber) => {
      const clients = this.clients.get(userId) ?? new Set<Subscriber<MessageEvent>>();
      clients.add(subscriber);
      this.clients.set(userId, clients);
      subscriber.next({ type: 'ready', data: {} });

      return () => {
        clients.delete(subscriber);
        if (clients.size === 0) this.clients.delete(userId);
      };
    });

    const heartbeat = interval(25_000).pipe(
      map(() => ({ type: 'ping', data: {} }) satisfies MessageEvent),
    );
    return merge(notifications, heartbeat);
  }

  async list(userId: string) {
    const [items, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return {
      unreadCount,
      items: items.map((item) => ({
        id: item.id,
        type: item.type,
        title: item.title,
        message: item.message,
        entityId: item.entityId,
        read: Boolean(item.readAt),
        createdAt: item.createdAt.toISOString(),
      })),
    };
  }

  async markRead(userId: string, id: string) {
    const notification = await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    if (notification.count === 0) {
      const exists = await this.prisma.notification.findFirst({ where: { id, userId } });
      if (!exists) throw new NotFoundException('Notificación no encontrada.');
    }
    return { ok: true };
  }

  async markAllRead(userId: string) {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }

  private publish(userId: string) {
    for (const client of this.clients.get(userId) ?? []) {
      client.next({ type: 'notification', data: {} });
    }
  }
}
