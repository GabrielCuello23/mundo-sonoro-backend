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
import { PrismaService } from '../../database/prisma.service';
import { CreateUploadIntentDto } from './dto/create-upload-intent.dto';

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

    const folder =
      kind === FileAssetKind.IMAGE
        ? 'images'
        : kind === FileAssetKind.AUDIO
          ? 'audio'
          : 'downloads';
    const objectKey = `${folder}/${ownerId}/${randomUUID()}.${extension}`;
    const asset = await this.prisma.fileAsset.create({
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

    try {
      const uploadUrl = await getSignedUrl(
        this.getClient(),
        new PutObjectCommand({
          Bucket: this.bucket(),
          Key: objectKey,
          ContentType: dto.contentType,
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
    try {
      const object = await this.getClient().send(
        new HeadObjectCommand({ Bucket: this.bucket(), Key: asset.objectKey }),
      );
      const actualSize = Number(object.ContentLength ?? 0);
      if (actualSize !== asset.sizeBytes) {
        throw new BadRequestException('El tamaño del archivo no coincide con el declarado.');
      }
      const updated = await this.prisma.fileAsset.update({
        where: { id: asset.id },
        data: { status: FileAssetStatus.READY, etag: object.ETag?.replaceAll('"', '') },
      });
      return this.withUrl(updated);
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      this.logger.error(`No se pudo confirmar el archivo ${asset.id}: ${String(error)}`);
      await this.prisma.fileAsset.update({
        where: { id: asset.id },
        data: { status: FileAssetStatus.FAILED },
      });
      throw new ServiceUnavailableException('No se pudo verificar el archivo subido.');
    }
  }

  async list(ownerId: string): Promise<FileAssetView[]> {
    const assets = await this.prisma.fileAsset.findMany({
      where: { ownerId, status: { not: FileAssetStatus.FAILED } },
      orderBy: { createdAt: 'desc' },
    });
    return Promise.all(assets.map((asset) => this.withUrl(asset)));
  }

  async remove(ownerId: string, id: string): Promise<void> {
    const asset = await this.findOwnedAsset(ownerId, id);
    const linkedBeat = await this.prisma.beat.findFirst({
      where: { OR: [{ audioAssetId: asset.id }, { coverAssetId: asset.id }] },
      select: { id: true },
    });
    if (linkedBeat)
      throw new BadRequestException('No se puede eliminar un archivo asociado a un beat.');
    await this.getClient().send(
      new DeleteObjectCommand({ Bucket: this.bucket(), Key: asset.objectKey }),
    );
    await this.prisma.fileAsset.delete({ where: { id: asset.id } });
  }

  getClientForPresign(): S3Client {
    return this.getClient();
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
      credentials: { accessKeyId, secretAccessKey },
    });
    return this.client;
  }

  private bucket(): string {
    return this.config.getOrThrow<string>('r2.bucket');
  }

  private presignTtl(): number {
    return this.config.get<number>('r2.presignTtlSeconds') ?? 900;
  }
}
