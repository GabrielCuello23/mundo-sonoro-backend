import { CopyObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { FileAsset } from '@prisma/client';
import { randomUUID } from 'node:crypto';

export async function freezeUpload(
  s3: S3Client,
  bucket: string,
  asset: FileAsset,
): Promise<FileAsset> {
  if (!asset.etag) throw new Error('Upload ETag is required before scanning.');
  const objectKey = `processing/${asset.id}/${randomUUID()}.${asset.extension}`;
  await s3.send(
    new CopyObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      CopySource: `${bucket}/${asset.objectKey.split('/').map(encodeURIComponent).join('/')}`,
      CopySourceIfMatch: `"${asset.etag}"`,
    }),
  );
  return { ...asset, objectKey };
}
