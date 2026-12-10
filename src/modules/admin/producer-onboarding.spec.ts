import { AdminService } from './admin.service';
import { producerOnboardingProgress } from './producer-onboarding';

const user = {
  displayName: 'Producer',
  username: 'producer',
  bio: 'My biography',
  emailVerifiedAt: new Date(),
  onboardingSharedAt: new Date(),
  onboardingCompletedAt: null,
};
const beat = {
  id: 'beat',
  status: 'PUBLISHED',
  scheduledAt: null,
  audioAsset: { status: 'READY', previewObjectKey: 'preview.mp3' },
  licenses: [{ id: 'license' }],
};

describe('producer onboarding requirements', () => {
  it('identifies the missing biography without falsely requesting email verification', () => {
    const result = producerOnboardingProgress({ ...user, bio: ' ' }, false, [beat]);
    expect(result.profile).toBe(false);
    expect(result.requirements.profile).toEqual(['bio']);
    expect(result.requirements.payments).toEqual(['mercadoPago']);
    expect(result.requirements.upload).toEqual([]);
  });
  it('does not require optional store names, avatars or social networks', () => {
    expect(producerOnboardingProgress(user, true, [beat]).profile).toBe(true);
  });
  it('lists exact profile fields and upload actions for a new account', () => {
    const result = producerOnboardingProgress(
      {
        ...user,
        displayName: '',
        username: null,
        bio: null,
        emailVerifiedAt: null,
        onboardingSharedAt: null,
      },
      false,
      [],
    );
    expect(result.requirements.profile).toEqual([
      'displayName',
      'username',
      'bio',
      'emailVerification',
    ]);
    expect(result.requirements.upload).toEqual(['beatTitle', 'beatAudio', 'saveBeat']);
    expect(result.completed).toBe(false);
  });
  it('targets a licensed draft when an earlier unused draft has no enabled license', () => {
    const result = producerOnboardingProgress(user, true, [
      { ...beat, id: 'empty', status: 'DRAFT', licenses: [] },
      { ...beat, id: 'licensed', status: 'DRAFT' },
    ]);
    expect(result.beatId).toBe('licensed');
    expect(result.license).toBe(true);
    expect(result.publish).toBe(false);
  });
  it('explains audio processing and scheduling instead of marking a hidden beat published', () => {
    const result = producerOnboardingProgress(user, true, [
      {
        ...beat,
        audioAsset: { status: 'SCANNING', previewObjectKey: null },
        scheduledAt: new Date('2999-01-01'),
      },
    ]);
    expect(result.publish).toBe(false);
    expect(result.requirements.publish).toEqual(['audioProcessing', 'publishNow', 'publishBeat']);
  });
  it('finishes only after all six steps, and remains finished after later changes', () => {
    expect(producerOnboardingProgress(user, true, [beat]).completed).toBe(true);
    expect(
      producerOnboardingProgress({ ...user, onboardingSharedAt: null }, true, [beat]).completed,
    ).toBe(false);
    expect(
      producerOnboardingProgress(
        { ...user, onboardingCompletedAt: new Date(), bio: null },
        false,
        [],
      ).completed,
    ).toBe(true);
  });
  it('persists completion once and never invents completed fields', async () => {
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue(user), updateMany: jest.fn() },
      mercadoPagoConnection: { findUnique: jest.fn().mockResolvedValue({ id: 'connection' }) },
      beat: { findMany: jest.fn().mockResolvedValue([beat]) },
    };
    const service = new AdminService(prisma as never);
    expect((await service.getProducerOnboarding('producer')).completed).toBe(true);
    expect(prisma.user.updateMany).toHaveBeenCalledTimes(1);
    prisma.user.findUniqueOrThrow.mockResolvedValue({
      ...user,
      onboardingCompletedAt: new Date(),
      bio: null,
    });
    const later = await service.getProducerOnboarding('producer');
    expect(later.completed).toBe(true);
    expect(later.profile).toBe(false);
    expect(prisma.user.updateMany).toHaveBeenCalledTimes(1);
  });
});
