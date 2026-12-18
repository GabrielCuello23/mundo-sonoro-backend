type OnboardingUser = {
  displayName: string;
  username: string | null;
  bio: string | null;
  emailVerifiedAt: Date | null;
  onboardingSharedAt: Date | null;
  onboardingCompletedAt: Date | null;
};
type OnboardingBeat = {
  id: string;
  status: string;
  scheduledAt: Date | null;
  audioAsset: { status: string; previewObjectKey: string | null };
  licenses: { id: string }[];
};

export function producerOnboardingProgress(
  user: OnboardingUser,
  connected: boolean,
  beats: OnboardingBeat[],
  now = new Date(),
  paymentsRequired = true,
) {
  const published = beats.find(
    (beat) =>
      beat.status === 'PUBLISHED' &&
      (!beat.scheduledAt || beat.scheduledAt <= now) &&
      beat.licenses.length > 0 &&
      beat.audioAsset.status === 'READY' &&
      beat.audioAsset.previewObjectKey,
  );
  const first = published ?? beats.find((beat) => beat.licenses.length > 0) ?? beats[0];
  const requirements = {
    profile: [
      ...(!user.displayName.trim() ? ['displayName'] : []),
      ...(!user.username?.trim() ? ['username'] : []),
      ...(!user.bio?.trim() ? ['bio'] : []),
      ...(!user.emailVerifiedAt ? ['emailVerification'] : []),
    ],
    payments: connected || !paymentsRequired ? [] : ['mercadoPago'],
    upload: first ? [] : ['beatTitle', 'beatAudio', 'saveBeat'],
    license: first?.licenses.length ? [] : ['enableLicense', 'saveLicense'],
    publish:
      published && user.username
        ? []
        : [
            ...(!user.username ? ['username'] : []),
            ...(!first ? ['saveBeat'] : []),
            ...(first && !first.licenses.length ? ['enableLicense'] : []),
            ...(first && (first.audioAsset.status !== 'READY' || !first.audioAsset.previewObjectKey)
              ? ['audioProcessing']
              : []),
            ...(first?.scheduledAt && first.scheduledAt > now ? ['publishNow'] : []),
            ...(!published ? ['publishBeat'] : []),
          ],
    share: user.onboardingSharedAt ? [] : ['copyStore'],
  };
  const steps = {
    profile: requirements.profile.length === 0,
    payments: connected || !paymentsRequired,
    upload: Boolean(first),
    license: Boolean(first?.licenses.length),
    publish: Boolean(published && user.username),
    share: Boolean(user.onboardingSharedAt),
  };
  return {
    ...steps,
    completed: Boolean(user.onboardingCompletedAt) || Object.values(steps).every(Boolean),
    requirements,
    beatId: first?.id ?? null,
    storePath: user.username ? `/${user.username}` : null,
  };
}
