import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { FileAsset } from '@prisma/client';
import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const AUDIO_PREVIEW_PREFIX = 'previews/audio/';

// The source is private. Never use it as a fallback if transcoding fails.
export async function generateAudioPreview(s3: S3Client, bucket: string, asset: FileAsset) {
  const directory = await mkdtemp(join(tmpdir(), 'mundo-sonoro-preview-'));
  try {
    const input = join(directory, 'source');
    const output = join(directory, 'preview.mp3');
    const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: asset.objectKey }));
    if (!object.Body) throw new Error('Empty audio source');
    await pipeline(object.Body as Readable, createWriteStream(input));
    const { stdout } = await run(
      process.env.FFPROBE_PATH || 'ffprobe',
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        input,
      ],
      { timeout: 180_000, maxBuffer: 1024 * 1024 },
    );
    const sourceDuration = Number(stdout.trim());
    if (!Number.isFinite(sourceDuration) || sourceDuration <= 0)
      throw new Error('Invalid audio duration');
    // Even short sources are cut in half; a preview can never contain the entire original.
    const previewDurationSeconds = Math.min(45, sourceDuration / 2);
    await run(
      process.env.FFMPEG_PATH || 'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-i',
        input,
        '-t',
        String(previewDurationSeconds),
        '-map',
        '0:a:0',
        '-vn',
        '-sn',
        '-dn',
        '-map_metadata',
        '-1',
        '-ac',
        '2',
        '-ar',
        '44100',
        '-codec:a',
        'libmp3lame',
        '-b:a',
        '96k',
        '-threads',
        '1',
        '-y',
        output,
      ],
      { timeout: 180_000, maxBuffer: 1024 * 1024 },
    );
    const previewSizeBytes = (await stat(output)).size;
    const previewObjectKey = `${AUDIO_PREVIEW_PREFIX}${asset.ownerId}/${asset.id}.mp3`;
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: previewObjectKey,
        Body: createReadStream(output),
        ContentType: 'audio/mpeg',
        ContentLength: previewSizeBytes,
        CacheControl: 'private, max-age=300',
      }),
    );
    return { previewObjectKey, previewSizeBytes, previewDurationSeconds };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
