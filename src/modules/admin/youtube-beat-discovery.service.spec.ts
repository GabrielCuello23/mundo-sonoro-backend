import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma, UserRole } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ProducerProspectsController } from './producer-prospects.controller';
import { DiscoverYoutubeBeatsDto } from './dto/producer-prospects.dto';
import { YoutubeBeatDiscoveryService } from './youtube-beat-discovery.service';

const input = {
  beatType: 'boom bap',
  dateFrom: '2026-11-01',
  dateTo: '2026-11-30',
  maxResults: 25,
};
const video = {
  id: { videoId: 'abcdefghijk' },
  snippet: {
    channelId: 'UCchannel',
    channelTitle: 'Producer',
    title: 'Boom bap beat',
    publishedAt: '2026-11-30T23:59:59Z',
  },
};
const existingProducer = {
  id: 'producer',
  emails: ['saved@example.com'],
  latestBeatPublishedAt: new Date('2026-12-01'),
  status: 'IN_NEGOTIATION',
  notes: 'Keep these notes',
};

describe('YouTube beat discovery', () => {
  const fetchMock = jest.fn();
  const tx = {
    producerProspect: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    producerProspectVideo: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    youtubeProspectSearch: { update: jest.fn() },
  };
  const prisma = {
    youtubeProspectSearch: {
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  let service: YoutubeBeatDiscoveryService;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    jest.resetAllMocks();
    originalFetch = global.fetch;
    global.fetch = fetchMock;
    service = new YoutubeBeatDiscoveryService(
      prisma as never,
      { get: () => 'server-only-secret' } as never,
    );
    prisma.$transaction.mockImplementation((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    );
    tx.producerProspect.findFirst.mockResolvedValue(existingProducer);
    tx.producerProspectVideo.findFirst.mockResolvedValue(null);
    tx.producerProspect.create.mockResolvedValue({
      ...existingProducer,
      latestBeatPublishedAt: null,
    });
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [video] }) });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        items: [
          {
            id: 'UCchannel',
            snippet: {
              title: 'Producer',
              customUrl: '@producer',
              description: 'Contact: new@example.com',
            },
          },
        ],
      }),
    });
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  const execute = () =>
    service['execute'](
      'run',
      input,
      new Date('2026-11-01'),
      new Date('2026-12-01'),
      'server-only-secret',
    );

  it('uses exact inclusive UTC dates, newest first, and keeps the key out of the URL', async () => {
    await execute();
    const [url, options] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.searchParams.get('publishedAfter')).toBe('2026-11-01T00:00:00.000Z');
    expect(url.searchParams.get('publishedBefore')).toBe('2026-12-01T00:00:00.000Z');
    expect(url.searchParams.get('q')).toBe('boom bap beat');
    expect(url.searchParams.get('order')).toBe('date');
    expect(url.toString()).not.toContain('server-only-secret');
    expect(options.headers).toEqual({ 'X-Goog-Api-Key': 'server-only-secret' });
    expect(tx.youtubeProspectSearch.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'COMPLETED',
          videosFound: 1,
          videosAdded: 1,
          producersAdded: 0,
        }),
      }),
    );
    expect(tx.producerProspectVideo.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        youtubeVideoId: 'abcdefghijk',
        publishedAt: new Date('2026-11-30T23:59:59Z'),
        beatType: 'boom bap',
      }),
    });
  });

  it('merges contact data without changing notes, commercial status or a newer latest beat', async () => {
    await execute();
    const data = tx.producerProspect.update.mock.calls[0][0].data;
    expect(data.emails).toEqual(['saved@example.com', 'new@example.com']);
    expect(data).not.toHaveProperty('status');
    expect(data).not.toHaveProperty('notes');
    expect(data).not.toHaveProperty('latestBeatPublishedAt');
  });

  it('recognizes existing videos and preserves their original search type', async () => {
    tx.producerProspectVideo.findFirst.mockResolvedValue({
      id: 'known',
      prospectId: 'producer',
      beatType: 'jazz rap',
    });
    await execute();
    expect(tx.producerProspectVideo.create).not.toHaveBeenCalled();
    expect(tx.producerProspectVideo.update).toHaveBeenCalledWith({
      where: { id: 'known' },
      data: expect.objectContaining({ beatType: 'jazz rap' }),
    });
    expect(tx.youtubeProspectSearch.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ videosAdded: 0 }) }),
    );
  });

  it('creates a new producer from the channel identity and records the latest beat', async () => {
    tx.producerProspect.findFirst.mockResolvedValue(null);
    await execute();
    expect(tx.producerProspect.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ sourceKey: 'youtube:UCchannel' }),
    });
    expect(tx.producerProspect.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ latestBeatVideoId: 'abcdefghijk' }),
      }),
    );
    expect(tx.youtubeProspectSearch.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ producersAdded: 1 }) }),
    );
  });

  it('excludes out-of-range and duplicate provider results before importing', async () => {
    fetchMock
      .mockReset()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          items: [
            video,
            video,
            {
              ...video,
              id: { videoId: 'outside' },
              snippet: { ...video.snippet, publishedAt: '2026-12-01T00:00:00Z' },
            },
          ],
        }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [] }) });
    await execute();
    expect(tx.producerProspectVideo.create).toHaveBeenCalledTimes(1);
  });

  it('records provider quota failures without importing or persisting provider secrets', async () => {
    fetchMock.mockReset().mockResolvedValue({
      ok: false,
      json: async () => ({
        error: { errors: [{ reason: 'quotaExceeded' }], message: 'server-only-secret' },
      }),
    });
    await execute();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.youtubeProspectSearch.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED', errorCode: 'YOUTUBE_QUOTA' }),
      }),
    );
    expect(JSON.stringify(prisma.youtubeProspectSearch.update.mock.calls)).not.toContain(
      'server-only-secret',
    );
  });

  it('records an import failure outside the rolled-back transaction', async () => {
    prisma.$transaction.mockRejectedValue(new Error('database failure'));
    await execute();
    expect(prisma.youtubeProspectSearch.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED', errorCode: 'IMPORT_FAILED' }),
      }),
    );
  });

  it('rejects reversed, impossible and future start dates before creating a run', async () => {
    for (const dates of [
      { dateFrom: '2026-11-30', dateTo: '2026-11-01' },
      { dateFrom: '2026-02-30', dateTo: '2026-03-10' },
      { dateFrom: '2999-01-01', dateTo: '2999-01-02' },
    ]) {
      await expect(service.start({ ...input, ...dates }, 'admin')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(prisma.youtubeProspectSearch.create).not.toHaveBeenCalled();
  });

  it('requires a server connection and hides the key from the history response', async () => {
    const unavailable = new YoutubeBeatDiscoveryService(
      prisma as never,
      { get: () => undefined } as never,
    );
    await expect(unavailable.start(input, 'admin')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    prisma.youtubeProspectSearch.findMany.mockResolvedValue([]);
    await expect(service.history()).resolves.toEqual({ available: true, items: [] });
    expect(prisma.youtubeProspectSearch.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ errorCode: 'INTERRUPTED' }) }),
    );
  });

  it('uses the database constraint to reject concurrent runs across API instances', async () => {
    prisma.youtubeProspectSearch.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: '6' }),
    );
    await expect(service.start(input, 'admin')).rejects.toBeInstanceOf(ConflictException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('validates search terms, calendar dates and result bounds', async () => {
    const valid = plainToInstance(DiscoverYoutubeBeatsDto, { ...input, beatType: '  trap  ' });
    expect(valid.beatType).toBe('trap');
    expect(await validate(valid)).toHaveLength(0);
    for (const invalid of [
      { beatType: ' ' },
      { maxResults: 51 },
      { maxResults: null },
      { dateTo: '2026-02-30' },
      { dateFrom: '2026-11-01T00:00:00Z' },
    ]) {
      expect(
        (await validate(plainToInstance(DiscoverYoutubeBeatsDto, { ...input, ...invalid }))).length,
      ).toBeGreaterThan(0);
    }
  });
});

describe('producer discovery permissions', () => {
  const guard = new RolesGuard(new Reflector());
  for (const method of ['list', 'updateStatus', 'searches', 'discover'] as const) {
    it(`${method} is restricted to SUPERADMIN including direct API calls`, () => {
      for (const role of [...Object.values(UserRole), undefined]) {
        const context = {
          getHandler: () => ProducerProspectsController.prototype[method],
          getClass: () => ProducerProspectsController,
          switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }),
        };
        if (role === UserRole.SUPERADMIN) expect(guard.canActivate(context as never)).toBe(true);
        else expect(() => guard.canActivate(context as never)).toThrow();
      }
    });
  }
});
