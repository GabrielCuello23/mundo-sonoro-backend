import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

const CHECK_INTERVAL_MS = 3 * 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;
const REQUEST_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (compatible; MundoSonoroProducerMonitor/1.0; +https://mundosonoro.com)',
};

type FeedEntry = {
  videoId: string;
  title: string;
  description: string;
  publishedAt: Date;
};

@Injectable()
export class ProducerProspectBeatCheckService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProducerProspectBeatCheckService.name);
  private timer?: ReturnType<typeof setInterval>;
  private activeRun?: Promise<void>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    void this.checkAll();
    this.timer = setInterval(() => void this.checkAll(), CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  checkAll(): Promise<void> {
    if (this.activeRun) return this.activeRun;
    this.activeRun = this.runCheck()
      .catch((error) => {
        this.logger.error(
          `No se pudo completar la revisión programada de productores: ${String(error)}`,
        );
      })
      .finally(() => {
        this.activeRun = undefined;
      });
    return this.activeRun;
  }

  private async runCheck(): Promise<void> {
    const prospects = await this.prisma.producerProspect.findMany({
      orderBy: { createdAt: 'asc' },
      include: { videos: { orderBy: { sourceRow: 'asc' }, take: 1 } },
    });
    let checked = 0;
    let newBeats = 0;
    let skipped = 0;
    let failed = 0;

    this.logger.log(`Inicia la revisión programada de ${prospects.length} canales de productores.`);
    for (const prospect of prospects) {
      try {
        const channelId = await this.resolveChannelId(
          prospect.name,
          prospect.youtubeChannelUrl,
          prospect.videos[0]?.sourceUrl,
        );
        if (!channelId) {
          skipped += 1;
          this.logger.warn(
            `No se pudo resolver un canal de YouTube para el productor ${prospect.id}.`,
          );
          continue;
        }

        const entries = await this.readChannelFeed(channelId);
        const latestBeat = entries.find((entry) => this.looksLikeBeat(entry));
        const checkedAt = new Date();
        const isNewer =
          latestBeat &&
          (!prospect.latestBeatPublishedAt ||
            latestBeat.publishedAt.getTime() >= prospect.latestBeatPublishedAt.getTime());

        if (latestBeat && isNewer && latestBeat.videoId !== prospect.latestBeatVideoId) {
          await this.prisma.producerProspect.update({
            where: { id: prospect.id },
            data: {
              latestBeatVideoId: latestBeat.videoId,
              latestBeatPublishedAt: latestBeat.publishedAt,
              latestVideoTitle: latestBeat.title,
              latestVideoSourceUrl: `https://www.youtube.com/watch?v=${latestBeat.videoId}`,
              lastBeatCheckedAt: checkedAt,
            },
          });
          newBeats += 1;
        } else {
          await this.prisma.producerProspect.update({
            where: { id: prospect.id },
            data: { lastBeatCheckedAt: checkedAt },
          });
        }
        checked += 1;
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `Falló la revisión del canal del productor ${prospect.id}: ${this.errorMessage(error)}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }

    this.logger.log(
      `Terminó la revisión de productores: ${checked} canales consultados, ${newBeats} beats nuevos, ${skipped} sin canal y ${failed} errores.`,
    );
  }

  private async resolveChannelId(
    producerName: string | null,
    channelUrl: string | null,
    sampleSearchUrl?: string,
  ): Promise<string | null> {
    let resolvedUrl = channelUrl;
    const directId = this.channelIdFromUrl(resolvedUrl);
    if (directId) return directId;

    if (!resolvedUrl && producerName && sampleSearchUrl) {
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${producerName} boombap beat`)}`;
      let videoId = this.extractVideoId(await this.fetchText(searchUrl));
      if (!videoId && sampleSearchUrl !== searchUrl) {
        videoId = this.extractVideoId(await this.fetchText(sampleSearchUrl));
      }
      if (!videoId) return null;
      const oembed = await this.fetchJson(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      );
      const channelName = typeof oembed.author_name === 'string' ? oembed.author_name : '';
      const authorUrl = typeof oembed.author_url === 'string' ? oembed.author_url : '';
      if (!this.channelNamesMatch(producerName, channelName) || !authorUrl) return null;
      resolvedUrl = authorUrl;
    }

    if (!resolvedUrl) return null;
    const idInUrl = this.channelIdFromUrl(resolvedUrl);
    if (idInUrl) {
      await this.saveChannelUrl(producerName, channelUrl, resolvedUrl);
      return idInUrl;
    }

    const page = await this.fetchText(resolvedUrl);
    const channelId = this.extractChannelId(page);
    if (!channelId) return null;
    await this.saveChannelUrl(producerName, channelUrl, resolvedUrl);
    return channelId;
  }

  private async saveChannelUrl(
    producerName: string | null,
    existingUrl: string | null,
    resolvedUrl: string,
  ): Promise<void> {
    if (existingUrl || !producerName) return;
    await this.prisma.producerProspect.updateMany({
      where: { name: producerName, youtubeChannelUrl: null },
      data: { youtubeChannelUrl: resolvedUrl },
    });
  }

  private async readChannelFeed(channelId: string): Promise<FeedEntry[]> {
    const xml = await this.fetchText(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
    );
    const entries: FeedEntry[] = [];
    for (const match of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
      const body = match[1];
      const videoId = this.xmlValue(body, 'yt:videoId');
      const title = this.xmlValue(body, 'title');
      const published = this.xmlValue(body, 'published');
      if (!videoId || !title || !published) continue;
      const publishedAt = new Date(published);
      if (Number.isNaN(publishedAt.getTime())) continue;
      entries.push({
        videoId,
        title,
        description: this.xmlValue(body, 'media:description') ?? '',
        publishedAt,
      });
    }
    return entries.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
  }

  private looksLikeBeat(entry: FeedEntry): boolean {
    return /\bbeats?\b|boom[\s-]*bap|boombap|instrumental|type[\s-]*beat|beat[\s-]*tape|prod(?:uced)?\s+by|\brap\b/i.test(
      `${entry.title} ${entry.description}`,
    );
  }

  private xmlValue(xml: string, tag: string): string | null {
    const escapedTag = tag.replace(':', '\\:');
    const match = xml.match(
      new RegExp(`<${escapedTag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escapedTag}>`),
    );
    if (!match) return null;
    return this.decodeXml(match[1].replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1').trim());
  }

  private decodeXml(value: string): string {
    return value
      .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
      .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
      .replace(/&quot;/g, '"')
      .replace(/&apos;|&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }

  private extractVideoId(html: string): string | null {
    return html.match(/(?:"videoId"\s*:\s*"|\/watch\?v=)([\w-]{11})/)?.[1] ?? null;
  }

  private extractChannelId(html: string): string | null {
    return (
      html.match(/<meta[^>]+itemprop=["']channelId["'][^>]+content=["'](UC[\w-]{20,})["']/i)?.[1] ??
      html.match(/<meta[^>]+content=["'](UC[\w-]{20,})["'][^>]+itemprop=["']channelId["']/i)?.[1] ??
      html.match(/"(?:channelId|externalId)"\s*:\s*"(UC[\w-]{20,})"/)?.[1] ??
      html.match(/\/channel\/(UC[\w-]{20,})/)?.[1] ??
      null
    );
  }

  private channelIdFromUrl(url: string | null): string | null {
    return url?.match(/\/channel\/(UC[\w-]{20,})/)?.[1] ?? null;
  }

  private channelNamesMatch(expectedName: string, actualName: string): boolean {
    const normalize = (value: string) =>
      value
        .toLocaleLowerCase('en')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]/g, '');
    const expected = normalize(expectedName);
    const actual = normalize(actualName);
    return Boolean(
      expected &&
      actual &&
      (expected === actual || expected.startsWith(actual) || actual.startsWith(expected)),
    );
  }

  private async fetchText(url: string): Promise<string> {
    return (await this.fetchResponse(url)).text();
  }

  private async fetchJson(url: string): Promise<Record<string, unknown>> {
    const response = await this.fetchResponse(url);
    return (await response.json()) as Record<string, unknown>;
  }

  private async fetchResponse(url: string): Promise<Response> {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const response = await fetch(url, {
          headers: REQUEST_HEADERS,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (response.ok) return response;
        if (response.status !== 429 && response.status < 500) {
          throw new Error(`YouTube devolvió HTTP ${response.status} para la fuente consultada.`);
        }
        if (attempt === 3) {
          throw new Error(`YouTube devolvió HTTP ${response.status} tras tres intentos.`);
        }
      } catch (error) {
        if (
          attempt === 3 ||
          (error instanceof Error && error.message.startsWith('YouTube devolvió HTTP 4'))
        ) {
          throw error;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 1_200));
    }
    throw new Error('No se pudo conectar con YouTube tras tres intentos.');
  }

  private errorMessage(error: unknown): string {
    if (!(error instanceof Error)) return String(error);
    const cause = error.cause as { code?: string; message?: string } | undefined;
    const detail = cause?.code ?? cause?.message;
    return detail ? `${error.message} (${detail})` : error.message;
  }
}
