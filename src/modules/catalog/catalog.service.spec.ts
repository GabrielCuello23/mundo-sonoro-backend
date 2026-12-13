import { BadRequestException } from '@nestjs/common';
import { BeatStatus, FileAssetStatus, FreeDownloadMode } from '@prisma/client';
import { CatalogService } from './catalog.service';

describe('CatalogService publication readiness', () => {
  const makeService = () => {
    const prisma = {
      beat: {
        findFirst: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
        findMany: jest.fn(),
      },
    };
    const service = new CatalogService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { prisma, service };
  };

  it('rejects publishing when the audio is still pending', async () => {
    const { prisma, service } = makeService();
    prisma.beat.findFirst.mockResolvedValue({
      licenses: [{ enabled: true }],
      audioAsset: { status: FileAssetStatus.PENDING },
      freeDownloadEnabled: false,
      freeDownloadMode: FreeDownloadMode.PERSONAL,
    });

    await expect(service.updateStatus('owner-id', 'beat-id', BeatStatus.PUBLISHED)).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.beat.update).not.toHaveBeenCalled();
  });

  it('adds audio readiness to the public catalog filter', async () => {
    const { prisma, service } = makeService();
    prisma.beat.count.mockResolvedValue(0);
    prisma.beat.findMany.mockResolvedValue([]);

    await service.listPublicBeats();

    expect(prisma.beat.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ audioAsset: { status: FileAssetStatus.READY } }]),
        }),
      }),
    );
  });
});
