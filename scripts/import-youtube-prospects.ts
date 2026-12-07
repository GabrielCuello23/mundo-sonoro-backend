import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';

type ProspectSeed = {
  sourceKey: string;
  name: string;
  youtubeChannelUrl: string | null;
  emails: string[];
  videos: Array<{ title: string; sourceUrl: string; publishedAgeLabel: string; number: number }>;
};

function ageInMilliseconds(label: string): number {
  const match = label
    .toLocaleLowerCase('es')
    .match(/hace\s+(\d+)\s+(segundos?|minutos?|horas?|d[ií]as?|semanas?|mes(?:es)?|a[nñ]os?)/);
  if (!match) return Number.POSITIVE_INFINITY;
  const amount = Number(match[1]);
  const unit = match[2];
  const multiplier = /segundo/.test(unit)
    ? 1000
    : /minuto/.test(unit)
      ? 60_000
      : /hora/.test(unit)
        ? 3_600_000
        : /d[ií]a/.test(unit)
          ? 86_400_000
          : /semana/.test(unit)
            ? 7 * 86_400_000
            : /mes/.test(unit)
              ? 30 * 86_400_000
              : 365 * 86_400_000;
  return amount * multiplier;
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const file = await readFile(
      join(__dirname, '../prisma/data/youtube-producer-prospects.json'),
      'utf8',
    );
    const seed = JSON.parse(file) as { prospects: ProspectSeed[] };
    let importedVideos = 0;

    for (const prospect of seed.prospects) {
      const latest = [...prospect.videos].sort(
        (a, b) => ageInMilliseconds(a.publishedAgeLabel) - ageInMilliseconds(b.publishedAgeLabel),
      )[0];
      const record = await prisma.producerProspect.upsert({
        where: { sourceKey: prospect.sourceKey },
        create: {
          sourceKey: prospect.sourceKey,
          name: prospect.name,
          youtubeChannelUrl: prospect.youtubeChannelUrl,
          emails: prospect.emails,
          latestVideoTitle: latest?.title,
          latestVideoSourceUrl: latest?.sourceUrl,
        },
        update: {
          name: prospect.name,
          ...(prospect.youtubeChannelUrl ? { youtubeChannelUrl: prospect.youtubeChannelUrl } : {}),
          ...(prospect.emails.length ? { emails: prospect.emails } : {}),
          ...(latest
            ? { latestVideoTitle: latest.title, latestVideoSourceUrl: latest.sourceUrl }
            : {}),
        },
      });

      for (const video of prospect.videos) {
        await prisma.producerProspectVideo.upsert({
          where: { sourceRow: video.number },
          create: {
            sourceRow: video.number,
            prospectId: record.id,
            title: video.title,
            sourceUrl: video.sourceUrl,
            publishedAgeLabel: video.publishedAgeLabel,
          },
          update: {
            sourceRow: video.number,
            prospectId: record.id,
            title: video.title,
            publishedAgeLabel: video.publishedAgeLabel,
          },
        });
        importedVideos += 1;
      }
    }

    console.info(
      `Imported ${seed.prospects.length} producer leads and ${importedVideos} beat discoveries.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main();
