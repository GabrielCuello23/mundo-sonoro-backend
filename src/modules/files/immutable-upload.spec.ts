import { CopyObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { FileAsset } from '@prisma/client';
import { freezeUpload } from './immutable-upload';

it('freezes the verified version independently of later writes to the signed upload key', async () => {
  const objects = new Map([['quarantine/a.zip', { etag: 'first', bytes: 'original' }]]);
  const send = jest.fn(async (command: CopyObjectCommand) => {
    const key = command.input.CopySource!.replace('test/', '');
    const source = objects.get(key)!;
    if (`"${source.etag}"` !== command.input.CopySourceIfMatch)
      throw new Error('Precondition failed');
    objects.set(command.input.Key!, { ...source });
  });
  const asset = {
    id: 'asset',
    objectKey: 'quarantine/a.zip',
    etag: 'first',
    extension: 'zip',
  } as FileAsset;
  const frozen = await freezeUpload({ send } as unknown as S3Client, 'test', asset);
  objects.set(asset.objectKey, { etag: 'second', bytes: 'replacement' });
  expect(objects.get(frozen.objectKey)?.bytes).toBe('original');
  await expect(freezeUpload({ send } as unknown as S3Client, 'test', asset)).rejects.toThrow(
    'Precondition failed',
  );
});
