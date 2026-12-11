import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileAsset, FileAssetKind, FileAssetStatus } from '@prisma/client';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import { basename, extname } from 'node:path';
import { Readable } from 'node:stream';
import { PrismaService } from '../../database/prisma.service';
import { CreateUploadIntentDto } from './dto/create-upload-intent.dto';
import { AUDIO_PREVIEW_PREFIX } from './audio-preview';
import { FileScanQueueService } from './file-scan-queue.service';

const AUDIO_FORMATS = {
  mp3: ['audio/mpeg', 'audio/mp3', 'application/octet-stream'],
  wav: ['audio/wav', 'audio/x-wav', 'audio/wave', 'application/octet-stream'],
  flac: ['audio/flac', 'audio/x-flac', 'application/octet-stream'],
  m4a: ['audio/mp4', 'audio/x-m4a', 'application/octet-stream'],
} as const;

const IMAGE_FORMATS = {
  jpg: ['image/jpeg', 'application/octet-stream'],
  jpeg: ['image/jpeg', 'application/octet-stream'],
  png: ['image/png', 'application/octet-stream'],
  webp: ['image/webp', 'application/octet-stream'],
} as const;

const DOWNLOAD_FORMATS = {
  zip: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
  rar: ['application/vnd.rar', 'application/x-rar-compressed', 'application/octet-stream'],
  '7z': ['application/x-7z-compressed', 'application/octet-stream'],
  mid: ['audio/midi', 'application/octet-stream'],
  midi: ['audio/midi', 'application/octet-stream'],
  pdf: ['application/pdf', 'application/octet-stream'],
} as const;

const MAX_FILE_SIZE_BYTES = 1_073_741_824;
const MAX_OWNER_STORAGE_BYTES = 10 * 1_073_741_824;

type MusicMetadataModule = typeof import('music-metadata');
let musicMetadataModulePromise: Promise<MusicMetadataModule> | undefined;

const loadMusicMetadata = (): Promise<MusicMetadataModule> => {
  musicMetadataModulePromise ??= new Function('specifier', 'return import(specifier)')(
    'music-metadata',
  ) as Promise<MusicMetadataModule>;
  return musicMetadataModulePromise;
};

export interface FileAssetView {
  id: string;
  originalName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  kind: FileAssetKind;
  status: FileAssetStatus;
  createdAt: string;
  audioUrl?: string;
  imageUrl?: string;
  downloadUrl?: string;
}

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);
  private client?: S3Client;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly scanQueue: FileScanQueueService,
  ) {}

  async createUploadIntent(ownerId: string, dto: CreateUploadIntentDto) {
    const originalName = basename(dto.originalName).slice(0, 255);
    const extension = extname(originalName).replace('.', '').toLowerCase();
    const kind = dto.kind ?? FileAssetKind.AUDIO;
    const acceptedMimeTypes =
      kind === FileAssetKind.IMAGE
        ? IMAGE_FORMATS[extension as keyof typeof IMAGE_FORMATS]
        : kind === FileAssetKind.AUDIO
          ? AUDIO_FORMATS[extension as keyof typeof AUDIO_FORMATS]
          : DOWNLOAD_FORMATS[extension as keyof typeof DOWNLOAD_FORMATS];

    if (!acceptedMimeTypes) {
      throw new BadRequestException(
        kind === FileAssetKind.IMAGE
          ? 'Formato no permitido. Usá JPG, PNG o WEBP.'
          : kind === FileAssetKind.AUDIO
            ? 'Formato no permitido. Usá MP3, WAV, FLAC o M4A.'
            : 'Formato no permitido. Usá ZIP, RAR, 7Z, MIDI o PDF.',
      );
    }
    if (!acceptedMimeTypes.includes(dto.contentType as never)) {
      throw new BadRequestException(
        'El tipo de contenido no coincide con la extensión del archivo.',
      );
    }
    if (dto.sizeBytes > MAX_FILE_SIZE_BYTES) {
      throw new BadRequestException('El archivo supera el límite de 1 GB.');
    }

    const asset = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${ownerId}))::text`;
      const currentStorage = await tx.fileAsset.aggregate({
        where: { ownerId, status: { notIn: [FileAssetStatus.FAILED, FileAssetStatus.INFECTED] } },
        _sum: { sizeBytes: true },
      });
      if ((currentStorage._sum.sizeBytes ?? 0) + dto.sizeBytes > MAX_OWNER_STORAGE_BYTES) {
        throw new BadRequestException('Se alcanzó el límite de almacenamiento de la cuenta.');
      }

      const folder =
        kind === FileAssetKind.IMAGE
          ? 'images'
          : kind === FileAssetKind.AUDIO
            ? 'audio'
            : 'downloads';
      const objectKey = `quarantine/${folder}/${ownerId}/${randomUUID()}.${extension}`;
      return tx.fileAsset.create({
        data: {
          ownerId,
          kind,
          objectKey,
          originalName,
          extension,
          mimeType: dto.contentType,
          sizeBytes: dto.sizeBytes,
        },
      });
    });

    try {
      const uploadUrl = await getSignedUrl(
        this.getClient(),
        new PutObjectCommand({
          Bucket: this.bucket(),
          Key: asset.objectKey,
          ContentType: dto.contentType,
          ContentLength: dto.sizeBytes,
        }),
        { expiresIn: this.presignTtl() },
      );
      return {
        file: this.toView(asset),
        uploadUrl,
        expiresIn: this.presignTtl(),
      };
    } catch (error) {
      await this.prisma.fileAsset.update({
        where: { id: asset.id },
        data: { status: FileAssetStatus.FAILED },
      });
      throw error;
    }
  }

  async completeUpload(ownerId: string, id: string): Promise<FileAssetView> {
    const asset = await this.findOwnedAsset(ownerId, id);
    if (asset.status === FileAssetStatus.READY || asset.status === FileAssetStatus.SCANNING) {
      return this.withUrl(asset);
    }
    if (asset.status === FileAssetStatus.INFECTED) {
      throw new BadRequestException('El archivo fue rechazado por el análisis de seguridad.');
    }
    try {
      const object = await this.getClient().send(
        new HeadObjectCommand({ Bucket: this.bucket(), Key: asset.objectKey }),
      );
      const actualSize = Number(object.ContentLength ?? 0);
      if (actualSize !== asset.sizeBytes) {
        throw new BadRequestException('El tamaño del archivo no coincide con el declarado.');
      }
      const actualContentType = object.ContentType?.toLowerCase();
      if (actualContentType && !this.acceptedMimeTypes(asset).includes(actualContentType)) {
        throw new BadRequestException('El tipo de contenido del archivo no es válido.');
      }
      const header = await this.readObjectHeader(asset.objectKey);
      this.assertFileSignature(asset, header);
      if (asset.kind === FileAssetKind.AUDIO) {
        await this.assertPlayableAudio(asset);
      }
      const updated = await this.prisma.fileAsset.update({
        where: { id: asset.id },
        data: {
          status: FileAssetStatus.SCANNING,
          etag: object.ETag?.replaceAll('"', ''),
          scanEngine: this.config.get<string>('files.scanEngine') ?? 'clamav',
          scanResult: null,
          scanError: null,
          scannedAt: null,
        },
      });
      try {
        await this.scanQueue.enqueue(asset.id);
      } catch (queueError) {
        await this.prisma.fileAsset.update({
          where: { id: asset.id },
          data: { status: FileAssetStatus.FAILED, scanError: String(queueError).slice(0, 500) },
        });
        throw queueError;
      }
      return this.withUrl(updated);
    } catch (error) {
      if (error instanceof BadRequestException) {
        await this.markFailed(asset.id, error.message);
        await this.deleteObjectIfPresent(asset.objectKey);
        throw error;
      }
      this.logger.error(`No se pudo confirmar el archivo ${asset.id}: ${String(error)}`);
      await this.markFailed(asset.id, String(error));
      await this.deleteObjectIfPresent(asset.objectKey);
      throw new ServiceUnavailableException('No se pudo verificar el archivo subido.');
    }
  }

  async get(ownerId: string, id: string): Promise<FileAssetView> {
    const asset = await this.findOwnedAsset(ownerId, id);
    if (asset.status === FileAssetStatus.INFECTED) {
      throw new BadRequestException('El archivo no superó el análisis de seguridad.');
    }
    if (asset.status === FileAssetStatus.FAILED) {
      throw new ServiceUnavailableException('No se pudo completar el análisis del archivo.');
    }
    return this.withUrl(asset);
  }

  async list(ownerId: string, page = 1, pageSize = 10) {
    const where = { ownerId, status: { not: FileAssetStatus.FAILED } };
    const [total, assets] = await this.prisma.$transaction([
      this.prisma.fileAsset.count({ where }),
      this.prisma.fileAsset.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: await Promise.all(assets.map((asset) => this.withUrl(asset))),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async remove(ownerId: string, id: string): Promise<void> {
    const asset = await this.prisma.$transaction(
      async (tx) => {
        const candidate = await tx.fileAsset.findFirst({
          where: {
            id,
            ownerId,
            avatarUser: null,
            audioBeat: null,
            coverBeat: null,
            beatFiles: { none: {} },
            orderItemFiles: { none: {} },
            digitalPurchaseFiles: { none: {} },
            digitalProductCovers: { none: {} },
            digitalProductPreviews: { none: {} },
            digitalProductPreviewItems: { none: {} },
            digitalProductFiles: { none: {} },
            serviceOrderFiles: { none: {} },
            serviceDeliveries: { none: {} },
          },
        });
        if (!candidate)
          throw new BadRequestException(
            'El archivo está asociado a contenido o compras y no se puede eliminar.',
          );
        // Foreign keys arbitrate concurrent attachments before touching remote objects.
        await tx.fileAsset.delete({ where: { id, ownerId } });
        await tx.storageDeletionJob.createMany({
          data: [candidate.objectKey, candidate.previewObjectKey]
            .filter((key): key is string => Boolean(key))
            .map((objectKey) => ({ objectKey })),
          skipDuplicates: true,
        });
        return candidate;
      },
      { isolationLevel: 'Serializable' },
    );
    await this.purgeObject(asset.objectKey);
    if (asset.previewObjectKey) await this.purgeObject(asset.previewObjectKey);
  }

  async purgeObject(objectKey: string): Promise<void> {
    try {
      await this.getClient().send(
        new DeleteObjectCommand({ Bucket: this.bucket(), Key: objectKey }),
      );
      await this.prisma.storageDeletionJob.deleteMany({ where: { objectKey } });
    } catch {
      this.logger.warn('Storage deletion pending; the maintenance worker will retry.');
    }
  }

  getClientForPresign(): S3Client {
    return this.getClient();
  }

  async publicAudioPreview(asset: FileAsset): Promise<FileAssetView> {
    const view = this.toView(asset);
    if (
      asset.kind !== FileAssetKind.AUDIO ||
      asset.status !== FileAssetStatus.READY ||
      asset.previewObjectKey !== `${AUDIO_PREVIEW_PREFIX}${asset.ownerId}/${asset.id}.mp3` ||
      asset.previewObjectKey === asset.objectKey
    )
      return { ...view, audioUrl: '' };
    const audioUrl = await getSignedUrl(
      this.getClient(),
      new GetObjectCommand({
        Bucket: this.bucket(),
        Key: asset.previewObjectKey,
        ResponseContentType: 'audio/mpeg',
      }),
      { expiresIn: this.presignTtl() },
    );
    return {
      ...view,
      originalName: 'preview.mp3',
      extension: 'mp3',
      mimeType: 'audio/mpeg',
      sizeBytes: asset.previewSizeBytes ?? 0,
      audioUrl,
    };
  }

  async withUrl(asset: FileAsset): Promise<FileAssetView> {
    const view = this.toView(asset);
    if (asset.status !== FileAssetStatus.READY) return view;
    const signedUrl = await getSignedUrl(
      this.getClient(),
      new GetObjectCommand({ Bucket: this.bucket(), Key: asset.objectKey }),
      { expiresIn: this.presignTtl() },
    );
    if (asset.kind === FileAssetKind.IMAGE) return { ...view, imageUrl: signedUrl };
    if (asset.kind === FileAssetKind.AUDIO) return { ...view, audioUrl: signedUrl };
    return { ...view, downloadUrl: signedUrl };
  }

  private toView(asset: FileAsset): FileAssetView {
    return {
      id: asset.id,
      originalName: asset.originalName,
      extension: asset.extension,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes,
      kind: asset.kind,
      status: asset.status,
      createdAt: asset.createdAt.toISOString(),
    };
  }

  private async findOwnedAsset(ownerId: string, id: string): Promise<FileAsset> {
    const asset = await this.prisma.fileAsset.findFirst({ where: { id, ownerId } });
    if (!asset) throw new NotFoundException('Archivo no encontrado.');
    return asset;
  }

  private getClient(): S3Client {
    if (this.client) return this.client;
    const endpoint = this.config.get<string>('r2.endpoint');
    const accessKeyId = this.config.get<string>('r2.accessKeyId');
    const secretAccessKey = this.config.get<string>('r2.secretAccessKey');
    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new ServiceUnavailableException('El almacenamiento R2 no está configurado.');
    }
    this.client = new S3Client({
      region: 'auto',
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
    return this.client;
  }

  private bucket(): string {
    return this.config.getOrThrow<string>('r2.bucket');
  }

  private presignTtl(): number {
    return Math.min(3600, Math.max(60, this.config.get<number>('r2.presignTtlSeconds') ?? 900));
  }

  private async markFailed(id: string, error: string): Promise<void> {
    await this.prisma.fileAsset.update({
      where: { id },
      data: { status: FileAssetStatus.FAILED, scanError: error.slice(0, 500) },
    });
  }

  private async deleteObjectIfPresent(objectKey: string): Promise<void> {
    try {
      await this.getClient().send(
        new DeleteObjectCommand({ Bucket: this.bucket(), Key: objectKey }),
      );
    } catch (error) {
      this.logger.warn(`No se pudo eliminar el objeto temporal ${objectKey}: ${String(error)}`);
    }
  }

  private acceptedMimeTypes(asset: FileAsset): readonly string[] {
    if (asset.kind === FileAssetKind.IMAGE) {
      return IMAGE_FORMATS[asset.extension as keyof typeof IMAGE_FORMATS] ?? [];
    }
    if (asset.kind === FileAssetKind.AUDIO) {
      return AUDIO_FORMATS[asset.extension as keyof typeof AUDIO_FORMATS] ?? [];
    }
    return DOWNLOAD_FORMATS[asset.extension as keyof typeof DOWNLOAD_FORMATS] ?? [];
  }

  private async readObjectHeader(objectKey: string): Promise<Buffer> {
    const object = await this.getClient().send(
      new GetObjectCommand({ Bucket: this.bucket(), Key: objectKey, Range: 'bytes=0-31' }),
    );
    if (!object.Body) throw new BadRequestException('El archivo subido está vacío.');
    const chunks: Buffer[] = [];
    for await (const chunk of object.Body as AsyncIterable<Uint8Array>) {
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks).subarray(0, 32);
  }

  private async assertPlayableAudio(asset: FileAsset): Promise<void> {
    const object = await this.getClient().send(
      new GetObjectCommand({ Bucket: this.bucket(), Key: asset.objectKey }),
    );
    if (!object.Body) {
      throw new BadRequestException({
        code: 'AUDIO_NOT_PLAYABLE',
        message: 'El audio subido está vacío.',
      });
    }
    try {
      const { parseStream } = await loadMusicMetadata();
      const metadata = await parseStream(object.Body as Readable, asset.mimeType, {
        duration: true,
        skipCovers: true,
      });
      const duration = metadata.format.duration;
      const hasAudioTrack = metadata.format.trackInfo.some(
        (track) => track.type === 1 || Boolean(track.audio),
      );
      if (!hasAudioTrack || !duration || !Number.isFinite(duration) || duration <= 0) {
        throw new BadRequestException({
          code: 'AUDIO_NOT_PLAYABLE',
          message: 'El audio subido no contiene una pista reproducible.',
        });
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      this.logger.warn(`No se pudo leer el audio ${asset.id}: ${String(error)}`);
      throw new BadRequestException({
        code: 'AUDIO_NOT_PLAYABLE',
        message: 'El audio subido está dañado o no se puede reproducir.',
      });
    }
  }

  private assertFileSignature(asset: FileAsset, header: Buffer): void {
    const ext = asset.extension.toLowerCase();
    const startsWith = (bytes: number[]) =>
      header.length >= bytes.length && bytes.every((byte, index) => header[index] === byte);
    const asciiAt = (value: string, offset = 0) =>
      header.subarray(offset, offset + value.length).toString('ascii') === value;

    const valid =
      (['jpg', 'jpeg'].includes(ext) && startsWith([0xff, 0xd8, 0xff])) ||
      (ext === 'png' && startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
      (ext === 'webp' && asciiAt('RIFF') && asciiAt('WEBP', 8)) ||
      (ext === 'mp3' && (asciiAt('ID3') || startsWith([0xff, 0xfb]) || startsWith([0xff, 0xf3]))) ||
      (ext === 'wav' && asciiAt('RIFF') && asciiAt('WAVE', 8)) ||
      (ext === 'flac' && asciiAt('fLaC')) ||
      (ext === 'm4a' && asciiAt('ftyp', 4)) ||
      (['zip'].includes(ext) && startsWith([0x50, 0x4b, 0x03, 0x04])) ||
      (['rar'].includes(ext) && asciiAt('Rar!')) ||
      (ext === '7z' && startsWith([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) ||
      (['mid', 'midi'].includes(ext) && asciiAt('MThd')) ||
      (ext === 'pdf' && asciiAt('%PDF'));

    if (!valid) throw new BadRequestException('La firma del archivo no coincide con su extensión.');
  }
}
