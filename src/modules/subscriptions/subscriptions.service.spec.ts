import { ProducerSubscriptionStatus } from '@prisma/client';
import {
  getProducerUploadPolicy,
  PRODUCER_FREE_ACCESS_BEAT_LIMIT,
  PRODUCER_TRIAL_BEAT_LIMIT,
} from './subscriptions.service';

describe('getProducerUploadPolicy', () => {
  it('limits an active free access period to 20 beats', () => {
    expect(
      getProducerUploadPolicy({
        status: ProducerSubscriptionStatus.ACTIVE,
        isFree: true,
        beatCount: PRODUCER_FREE_ACCESS_BEAT_LIMIT - 1,
      }),
    ).toEqual({
      accessSource: 'FREE_ACCESS',
      canUpload: true,
      beatLimit: PRODUCER_FREE_ACCESS_BEAT_LIMIT,
    });
    expect(
      getProducerUploadPolicy({
        status: ProducerSubscriptionStatus.ACTIVE,
        isFree: true,
        beatCount: PRODUCER_FREE_ACCESS_BEAT_LIMIT,
      }).canUpload,
    ).toBe(false);
    expect(
      getProducerUploadPolicy({
        status: ProducerSubscriptionStatus.ACTIVE,
        isFree: true,
        beatCount: 7,
        freeAccessBeatLimit: 7,
      }),
    ).toEqual({ accessSource: 'FREE_ACCESS', canUpload: false, beatLimit: 7 });
  });

  it('keeps paid access unlimited and the default trial limited', () => {
    expect(
      getProducerUploadPolicy({
        status: ProducerSubscriptionStatus.ACTIVE,
        isFree: false,
        beatCount: 10_000,
      }),
    ).toEqual({ accessSource: 'PAID', canUpload: true, beatLimit: null });
    expect(
      getProducerUploadPolicy({
        status: ProducerSubscriptionStatus.TRIAL,
        isFree: false,
        beatCount: PRODUCER_TRIAL_BEAT_LIMIT,
      }),
    ).toEqual({
      accessSource: 'TRIAL',
      canUpload: false,
      beatLimit: PRODUCER_TRIAL_BEAT_LIMIT,
    });
  });
});
