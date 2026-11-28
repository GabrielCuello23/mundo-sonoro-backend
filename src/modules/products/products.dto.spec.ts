import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DigitalProductVisibility, SoundKitLicenseKind } from '@prisma/client';
import { CreateDigitalProductDto } from './products.dto';

describe('CreateDigitalProductDto', () => {
  it('accepts the sound kit fields sent by the backoffice', async () => {
    const dto = plainToInstance(CreateDigitalProductDto, {
      title: 'Kit de prueba',
      tags: ['drums'],
      priceCents: '1500',
      soundCount: '24',
      licenseName: 'Royalty-free',
      previewAudioAssetId: '11111111-1111-4111-8111-111111111111',
      visibility: DigitalProductVisibility.PUBLIC,
      licenses: [
        {
          kind: SoundKitLicenseKind.ROYALTY_FREE,
          name: 'Royalty-free',
          priceCents: '1500',
          futureParticipation: false,
          profitShareBps: '0',
          publishingShareBps: '0',
        },
      ],
    });

    expect(await validate(dto)).toHaveLength(0);
  });
});
