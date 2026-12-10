// The remote side only reads. Every restore targets a disposable local PostgreSQL cluster.
import { spawn } from 'node:child_process';
import { createDecipheriv } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';

const host = process.env.BACKUP_VERIFY_SSH_HOST;
if (!host || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(host))
  throw new Error('Set BACKUP_VERIFY_SSH_HOST to an authorized SSH alias');
const source = process.env.BACKUP_VERIFY_SOURCE || 'fresh';
if (!['fresh', 'r2'].includes(source)) throw new Error('BACKUP_VERIFY_SOURCE must be fresh or r2');
const work = await mkdtemp(join(tmpdir(), 'mundo-sonoro-restore-audit-'));
const port = await new Promise((resolve, reject) => {
  const server = createServer();
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const value = server.address().port;
    server.close(() => resolve(value));
  });
});
function child(command, args) {
  const process = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  process.stderr.resume();
  process.finished = new Promise((resolve, reject) => {
    process.on('error', reject);
    process.on('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${command} failed (${code}); no production database was modified`)),
    );
  });
  process.finished.catch(() => {});
  return process;
}
async function run(command, args) {
  const process = child(command, args);
  process.stdin.end();
  process.stdout.resume();
  await process.finished;
}
function ssh(command) {
  return child('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', host, command]);
}
async function download(command, file) {
  const process = ssh(command);
  process.stdin.end();
  await Promise.all([
    pipeline(process.stdout, createWriteStream(file, { mode: 0o600 })),
    process.finished,
  ]);
}
function decrypt(bytes, key) {
  if (key.length !== 32 || bytes.subarray(0, 9).toString() !== 'MSBACKUP1')
    throw new Error('Invalid backup key or header');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(9, 21));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([decipher.update(bytes.subarray(21, -16)), decipher.final()]);
}
let started = false;
let db;
let manifest;
let objectAudit;
const startedAt = Date.now();
try {
  const dump = join(work, 'production-snapshot.dump');
  if (source === 'fresh') {
    await download(
      'docker exec mundo-sonoro-postgres sh -c \'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom\'',
      dump,
    );
  } else {
    if (!process.env.BACKUP_VERIFY_KEY_FILE)
      throw new Error('Set BACKUP_VERIFY_KEY_FILE to the separately saved private recovery key');
    const key = await readFile(process.env.BACKUP_VERIFY_KEY_FILE);
    const metaFile = join(work, 'latest.json');
    await download('cat /var/backups/mundo-sonoro/latest.json', metaFile);
    const latest = JSON.parse(await readFile(metaFile, 'utf8'));
    const encryptedDump = join(work, 'snapshot.enc');
    const encryptedManifest = join(work, 'manifest.enc');
    for (const [objectKey, file] of [
      [latest.objectKey, encryptedDump],
      [latest.manifestObjectKey, encryptedManifest],
    ]) {
      if (!/^operations-backups\/[a-zA-Z0-9/_.-]+$/.test(objectKey) || objectKey.includes('..'))
        throw new Error('Invalid backup object key');
      await download(`node /opt/mundo-sonoro-ops/operations.cjs download ${objectKey}`, file);
    }
    await writeFile(dump, decrypt(await readFile(encryptedDump), key), { mode: 0o600 });
    manifest = JSON.parse(decrypt(await readFile(encryptedManifest), key).toString());
    const audit = ssh('node /opt/mundo-sonoro-ops/operations.cjs audit');
    let output = '';
    audit.stdout.on('data', (part) => {
      output += part;
    });
    audit.stdin.end(JSON.stringify(manifest));
    await audit.finished;
    objectAudit = JSON.parse(output);
  }
  const dumpBytes = (await stat(dump)).size;
  if (dumpBytes < 100) throw new Error('Empty or truncated database backup');
  await run('initdb', [
    '-D',
    join(work, 'pg'),
    '-A',
    'trust',
    '-U',
    'restore_audit',
    '--no-locale',
    '--encoding=UTF8',
  ]);
  await run('pg_ctl', [
    '-D',
    join(work, 'pg'),
    '-l',
    join(work, 'postgres.log'),
    '-o',
    `-h 127.0.0.1 -p ${port} -k ${work}`,
    '-w',
    'start',
  ]);
  started = true;
  await run('createdb', [
    '-h',
    '127.0.0.1',
    '-p',
    String(port),
    '-U',
    'restore_audit',
    'mundo_sonoro_restore_audit',
  ]);
  const url = `postgresql://restore_audit@127.0.0.1:${port}/mundo_sonoro_restore_audit`;
  await run('pg_restore', ['--exit-on-error', '--no-owner', '--no-acl', '--dbname', url, dump]);
  db = new PrismaClient({ datasources: { db: { url } } });
  const rows = await db.$queryRawUnsafe(
    `SELECT (SELECT COUNT(*)::int FROM users) AS users, (SELECT COUNT(*)::int FROM beats) AS beats, (SELECT COUNT(*)::int FROM orders) AS orders, (SELECT COUNT(*)::int FROM purchase_contracts) AS contracts, (SELECT COUNT(*)::int FROM file_assets) AS assets`,
  );
  if (manifest) {
    const assets = await db.$queryRawUnsafe(
      `SELECT "objectKey", "sizeBytes" FROM file_assets WHERE status = 'READY'`,
    );
    for (const asset of assets)
      if (
        !manifest.some(
          (entry) => entry.sourceKey === asset.objectKey && entry.size === asset.sizeBytes,
        )
      )
        throw new Error(
          'An original referenced by the restored database is missing from the object backup',
        );
  }
  console.info(
    JSON.stringify({
      event: 'production_backup_restored_locally',
      source,
      ok: true,
      dumpBytes,
      durationMs: Date.now() - startedAt,
      counts: rows[0],
      ...objectAudit,
      note: 'Production unchanged. Temporary dump, manifest and local cluster are deleted.',
    }),
  );
} finally {
  await db?.$disconnect();
  if (started) await run('pg_ctl', ['-D', join(work, 'pg'), '-m', 'fast', '-w', 'stop']);
  await rm(work, { recursive: true, force: true });
}
