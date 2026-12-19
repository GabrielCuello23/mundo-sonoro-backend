import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateBugReportDto } from './dto/create-bug-report.dto';
import { UpdateBugReportDto } from './dto/update-bug-report.dto';

const reportStatuses = ['SENT', 'IN_REVIEW', 'RESOLVED'] as const;

@Injectable()
export class SupportReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  create(reporterId: string, body: CreateBugReportDto) {
    return this.prisma.supportTicket.create({
      data: {
        reporterId,
        kind: 'BUG',
        reporterLanguage: body.language,
        title: 'Reporte de error',
        description: body.message.trim(),
        pagePath: body.pagePath?.trim().slice(0, 300) || null,
        selectedChannels: [...new Set(body.channels)],
        status: 'SENT',
      },
      select: { id: true, status: true, selectedChannels: true, pagePath: true, createdAt: true },
    });
  }

  mine(reporterId: string) {
    return this.prisma.supportTicket.findMany({
      where: { reporterId, kind: 'BUG' },
      select: {
        id: true,
        description: true,
        pagePath: true,
        status: true,
        reportQuality: true,
        responseMessage: true,
        respondedAt: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async list(status?: string, pageValue?: string, pageSizeValue?: string) {
    if (status && !reportStatuses.includes(status as (typeof reportStatuses)[number])) {
      throw new BadRequestException('Estado de reporte inválido.');
    }
    const parsedPage = Number.parseInt(pageValue ?? '1', 10);
    const page = Number.isFinite(parsedPage) ? Math.max(1, parsedPage) : 1;
    const parsedPageSize = Number.parseInt(pageSizeValue ?? '20', 10);
    const pageSize = [5, 10, 20, 50].includes(parsedPageSize) ? parsedPageSize : 20;
    const where: Prisma.SupportTicketWhereInput = {
      kind: 'BUG',
      ...(status ? { status } : {}),
    };
    const [reports, total] = await this.prisma.$transaction([
      this.prisma.supportTicket.findMany({
        where,
        include: {
          reporter: { select: { id: true, email: true, displayName: true, role: true } },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.supportTicket.count({ where }),
    ]);
    return { reports, total, page, pageSize };
  }

  async update(id: string, actorId: string, body: UpdateBugReportDto) {
    const current = await this.prisma.supportTicket.findFirst({ where: { id, kind: 'BUG' } });
    if (!current) throw new NotFoundException('No se encontró el reporte.');

    if (
      body.status === 'IN_REVIEW' &&
      current.status !== 'SENT' &&
      current.status !== 'IN_REVIEW'
    ) {
      throw new BadRequestException('Solo se puede revisar un reporte enviado.');
    }
    if (body.status === 'RESOLVED') {
      if (current.status !== 'IN_REVIEW') {
        throw new BadRequestException('El reporte debe estar en revisión antes de resolverse.');
      }
      if (!body.reportQuality || !body.responseMessage?.trim()) {
        throw new BadRequestException(
          'Para resolver el reporte, indicá una valoración y una respuesta.',
        );
      }
    }

    const responseMessage = body.status === 'RESOLVED' ? body.responseMessage!.trim() : undefined;
    const report = await this.prisma.$transaction(async (transaction) => {
      const report = await transaction.supportTicket.update({
        where: { id },
        data: {
          status: body.status,
          ...(body.status === 'RESOLVED'
            ? {
                reportQuality: body.reportQuality,
                responseMessage,
                respondedAt: new Date(),
              }
            : {}),
        },
        include: { reporter: { select: { id: true, email: true, displayName: true, role: true } } },
      });
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: body.status === 'RESOLVED' ? 'BUG_REPORT_RESOLVED' : 'BUG_REPORT_IN_REVIEW',
          entityType: 'SUPPORT_TICKET',
          entityId: report.id,
          metadata: {
            kind: 'BUG',
            status: body.status,
            ...(body.reportQuality ? { reportQuality: body.reportQuality } : {}),
          } as Prisma.InputJsonValue,
        },
      });
      return report;
    });
    const [title, message] = this.notificationCopy(report.reporterLanguage, body.status);
    await this.notifications.create({
      userId: report.reporterId,
      type: 'SUPPORT_REPORT_UPDATED',
      title,
      message,
      entityId: report.id,
    });
    return report;
  }

  private notificationCopy(language: string, status: 'IN_REVIEW' | 'RESOLVED') {
    const translations = {
      es: {
        IN_REVIEW: ['Reporte en revisión', 'El equipo empezó a revisar tu reporte de error.'],
        RESOLVED: [
          'Reporte resuelto',
          'El equipo respondió a tu reporte. Abrilo para ver la valoración y el mensaje.',
        ],
      },
      en: {
        IN_REVIEW: ['Report under review', 'The team has started reviewing your error report.'],
        RESOLVED: [
          'Report resolved',
          'The team replied to your report. Open it to see the rating and message.',
        ],
      },
      pt: {
        IN_REVIEW: ['Relatório em análise', 'A equipe começou a analisar seu relatório de erro.'],
        RESOLVED: [
          'Relatório resolvido',
          'A equipe respondeu ao seu relatório. Abra para ver a avaliação e a mensagem.',
        ],
      },
      it: {
        IN_REVIEW: [
          'Segnalazione in revisione',
          'Il team ha iniziato a esaminare la tua segnalazione.',
        ],
        RESOLVED: [
          'Segnalazione risolta',
          'Il team ha risposto alla tua segnalazione. Aprila per vedere valutazione e messaggio.',
        ],
      },
      de: {
        IN_REVIEW: ['Bericht wird geprüft', 'Das Team prüft jetzt deinen Fehlerbericht.'],
        RESOLVED: [
          'Bericht gelöst',
          'Das Team hat auf deinen Bericht geantwortet. Öffne ihn für Bewertung und Nachricht.',
        ],
      },
      fr: {
        IN_REVIEW: [
          'Rapport en cours d’examen',
          'L’équipe a commencé à examiner votre rapport d’erreur.',
        ],
        RESOLVED: [
          'Rapport résolu',
          'L’équipe a répondu à votre rapport. Ouvrez-le pour voir l’évaluation et le message.',
        ],
      },
    } as const;
    return translations[language as keyof typeof translations]?.[status] ?? translations.es[status];
  }
}
