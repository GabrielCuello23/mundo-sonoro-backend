import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { DiscoverYoutubeBeatsDto } from './dto/producer-prospects.dto';

type YoutubeVideo = {
  id: { videoId?: string };
  snippet: { channelId: string; channelTitle: string; title: string; publishedAt: string };
};
type YoutubeChannel = {
  id: string;
  snippet: { title: string; description: string; customUrl?: string };
};
class YoutubeRequestError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

@Injectable()
export class YoutubeBeatDiscoveryService {
  private readonly logger = new Logger(YoutubeBeatDiscoveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async history() {
    await this.expireInterruptedSearches();
    return {
      available: Boolean(this.apiKey()),
      items: await this.prisma.youtubeProspectSearch.findMany({
        orderBy: { startedAt: 'desc' },
        take: 10,
      }),
    };
  }

  async start(input: DiscoverYoutubeBeatsDto, requestedById: string) {
    const { from, until } = this.dateRange(input.dateFrom, input.dateTo);
    const apiKey = this.apiKey();
    if (!apiKey) throw new ServiceUnavailableException('YOUTUBE_NOT_CONFIGURED');
    await this.expireInterruptedSearches();
    let run;
    try {
      run = await this.prisma.youtubeProspectSearch.create({
        data: {
          beatType: input.beatType,
          dateFrom: from,
          dateTo: new Date(input.dateTo),
          maxResults: input.maxResults,
          requestedById,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('YOUTUBE_SEARCH_RUNNING');
      }
      throw error;
    }
    // Return immediately; the UI polls the persisted run instead of holding an HTTP connection.
    void this.execute(run.id, input, from, until, apiKey).catch(() => {
      this.logger.error(`No se pudo persistir el resultado de la búsqueda ${run.id}.`);
    });
    return run;
  }

  private apiKey(): string {
    return this.config.get<string>('youtube.apiKey')?.trim() ?? '';
  }

  private dateRange(dateFrom: string, dateTo: string) {
    const from = new Date(`${dateFrom}T00:00:00.000Z`);
    const lastDay = new Date(`${dateTo}T00:00:00.000Z`);
    if (
      !Number.isFinite(from.getTime()) ||
      !Number.isFinite(lastDay.getTime()) ||
      from.toISOString().slice(0, 10) !== dateFrom ||
      lastDay.toISOString().slice(0, 10) !== dateTo ||
      from > lastDay ||
      from > new Date()
    ) {
      throw new BadRequestException('YOUTUBE_INVALID_DATE_RANGE');
    }
    return { from, until: new Date(lastDay.getTime() + 86_400_000) };
  }

  private async expireInterruptedSearches() {
    await this.prisma.youtubeProspectSearch.updateMany({
      where: { status: 'RUNNING', startedAt: { lt: new Date(Date.now() - 10 * 60_000) } },
      data: { status: 'FAILED', errorCode: 'INTERRUPTED', finishedAt: new Date() },
    });
  }

  private async execute(
    id: string,
    input: DiscoverYoutubeBeatsDto,
    from: Date,
    until: Date,
    apiKey: string,
  ) {
    try {
      const resultLimit = Math.min(input.maxResults, 10);
      const query = /\bbeats?\b/i.test(input.beatType) ? input.beatType : `${input.beatType} beat`;
      const search = await this.request<{ items?: YoutubeVideo[] }>(
        'search',
        {
          part: 'snippet',
          type: 'video',
          order: 'date',
          q: query,
          publishedAfter: from.toISOString(),
          publishedBefore: until.toISOString(),
          maxResults: String(resultLimit),
        },
        apiKey,
      );
      // Enforce the requested dates locally too, including both calendar days in UTC.
      const videos = [
        ...new Map(
          (search.items ?? [])
            .filter((video) => {
              const date = new Date(video.snippet.publishedAt);
              return video.id.videoId && date >= from && date < until;
            })
            .map((video) => [video.id.videoId!, video]),
        ).values(),
      ]
        .sort(
          (left, right) =>
            new Date(right.snippet.publishedAt).getTime() -
            new Date(left.snippet.publishedAt).getTime(),
        )
        .slice(0, resultLimit);
      const channelIds = [...new Set(videos.map((video) => video.snippet.channelId))];
      const channels = channelIds.length
        ? ((
            await this.request<{ items?: YoutubeChannel[] }>(
              'channels',
              {
                part: 'snippet',
                id: channelIds.join(','),
                maxResults: '50',
              },
              apiKey,
            )
          ).items ?? [])
        : [];
      const byId = new Map(channels.map((channel) => [channel.id, channel]));

      // Import the complete batch and its counters atomically; a failed run leaves no partial batch.
      await this.prisma.$transaction(
        async (tx) => {
          let videosAdded = 0;
          let producersAdded = 0;
          for (const video of videos) {
            const videoId = video.id.videoId!;
            const channelId = video.snippet.channelId;
            const channel = byId.get(channelId);
            const channelUrl = `https://www.youtube.com/channel/${channelId}`;
            const handle = channel?.snippet.customUrl;
            const sourceUrl = `https://www.youtube.com/watch?v=${videoId}`;
            const publishedAt = new Date(video.snippet.publishedAt);
            const emails = [
              ...new Set(
                channel?.snippet.description.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? [],
              ),
            ];
            const existing = await tx.producerProspectVideo.findFirst({
              where: { OR: [{ youtubeVideoId: videoId }, { sourceUrl }] },
            });
            const urls = [
              channelUrl,
              channelUrl.replace('www.', ''),
              ...(handle
                ? [`https://www.youtube.com/${handle}`, `https://youtube.com/${handle}`]
                : []),
            ];
            // Merge only proven channel identities; equal display names alone are not sufficient.
            let prospect = await tx.producerProspect.findFirst({
              where: {
                OR: [
                  { sourceKey: `youtube:${channelId}` },
                  ...urls
                    .flatMap((url) => [url, `${url}/`])
                    .map((url) => ({
                      youtubeChannelUrl: { equals: url, mode: 'insensitive' as const },
                    })),
                  ...(handle
                    ? [{ youtubeHandle: { equals: handle, mode: 'insensitive' as const } }]
                    : []),
                ],
              },
            });
            if (!prospect && existing)
              prospect = await tx.producerProspect.findUnique({
                where: { id: existing.prospectId },
              });
            if (!prospect) {
              prospect = await tx.producerProspect.create({
                data: {
                  sourceKey: `youtube:${channelId}`,
                  name: channel?.snippet.title ?? video.snippet.channelTitle,
                  youtubeChannelUrl: channelUrl,
                  youtubeHandle: handle,
                  emails,
                },
              });
              producersAdded += 1;
            }
            const data = {
              youtubeVideoId: videoId,
              publishedAt,
              beatType: existing?.beatType ?? input.beatType,
            };
            if (existing) {
              await tx.producerProspectVideo.update({ where: { id: existing.id }, data });
            } else {
              await tx.producerProspectVideo.create({
                data: {
                  ...data,
                  prospectId: prospect.id,
                  title: video.snippet.title.slice(0, 300),
                  sourceUrl,
                },
              });
              videosAdded += 1;
            }
            const newer =
              !prospect.latestBeatPublishedAt || publishedAt >= prospect.latestBeatPublishedAt;
            await tx.producerProspect.update({
              where: { id: prospect.id },
              data: {
                youtubeChannelUrl: channelUrl,
                ...(handle ? { youtubeHandle: handle } : {}),
                emails: [...new Set([...prospect.emails, ...emails])],
                lastBeatCheckedAt: new Date(),
                ...(newer
                  ? {
                      latestBeatVideoId: videoId,
                      latestBeatPublishedAt: publishedAt,
                      latestVideoTitle: video.snippet.title.slice(0, 300),
                      latestVideoSourceUrl: sourceUrl,
                    }
                  : {}),
              },
            });
          }
          await tx.youtubeProspectSearch.update({
            where: { id },
            data: {
              status: 'COMPLETED',
              videosFound: videos.length,
              videosAdded,
              producersAdded,
              finishedAt: new Date(),
            },
          });
        },
        { timeout: 60_000 },
      );
    } catch (error) {
      const errorCode = error instanceof YoutubeRequestError ? error.code : 'IMPORT_FAILED';
      await this.prisma.youtubeProspectSearch.update({
        where: { id },
        data: {
          status: 'FAILED',
          errorCode,
          finishedAt: new Date(),
        },
      });
      // Do not log request URLs, provider bodies or API keys.
      this.logger.warn(`Búsqueda de YouTube ${id} fallida: ${errorCode}.`);
    }
  }

  private async request<T>(
    resource: string,
    params: Record<string, string>,
    apiKey: string,
  ): Promise<T> {
    const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
    url.search = new URLSearchParams(params).toString();
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { 'X-Goog-Api-Key': apiKey },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new YoutubeRequestError('YOUTUBE_UNAVAILABLE');
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        error?: { errors?: Array<{ reason?: string }> };
      };
      const quota = body.error?.errors?.some((error) =>
        ['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded'].includes(error.reason ?? ''),
      );
      throw new YoutubeRequestError(quota ? 'YOUTUBE_QUOTA' : 'YOUTUBE_UNAVAILABLE');
    }
    return (await response.json()) as T;
  }
}
