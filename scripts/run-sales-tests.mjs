import { spawn } from 'node:child_process';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const work = await mkdtemp(join(tmpdir(), 'mundo-sonoro-sales-'));
const port = await new Promise((resolve, reject) => {
  const server = createServer();
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    server.close(() => resolve(port));
  });
});
function run(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} exited ${code}`)),
    );
  });
}
let started = false;
try {
  let database = process.env.SALES_DATABASE_URL;
  if (!database) {
    await run('initdb', [
      '-D',
      join(work, 'pg'),
      '-A',
      'trust',
      '-U',
      'sales_test',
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
      'sales_test',
      'mundo_sonoro_sales_test',
    ]);
    database = `postgresql://sales_test@127.0.0.1:${port}/mundo_sonoro_sales_test`;
  }
  const parsed = new URL(database);
  if (
    !['localhost', '127.0.0.1'].includes(parsed.hostname) ||
    !parsed.pathname.endsWith('_sales_test')
  )
    throw new Error('Only an isolated local *_sales_test database is allowed');
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: database,
    SALES_DATABASE_URL: database,
    REDIS_URL: '',
    RESEND_API_KEY: '',
    OPS_ALERT_EMAIL: '',
    R2_ENDPOINT: '',
    R2_BUCKET: '',
    R2_ACCESS_KEY_ID: '',
    R2_SECRET_ACCESS_KEY: '',
    SALES_STORAGE_BACKUP_DIR: join(work, 'objects'),
  };
  await run('npm', ['run', 'db:generate'], env);
  await run('npm', ['run', 'db:deploy'], env);
  await run(
    'npm',
    ['exec', '--', 'jest', '--config', './test/jest-sales.json', '--runInBand'],
    env,
  );
  await run('npm', ['run', 'test:e2e', '--', '--runInBand'], env);
  // A real dump and restore into a second, isolated database exercises recovery of sale snapshots.
  if (started) {
    await run('pg_dump', [
      '--dbname',
      database,
      '--format=custom',
      '--file',
      join(work, 'sales.dump'),
    ]);
    await run('createdb', [
      '-h',
      '127.0.0.1',
      '-p',
      String(port),
      '-U',
      'sales_test',
      'restored_sales_test',
    ]);
    const restored = `postgresql://sales_test@127.0.0.1:${port}/restored_sales_test`;
    await run('pg_restore', [
      '--exit-on-error',
      '--no-owner',
      '--dbname',
      restored,
      join(work, 'sales.dump'),
    ]);
    await cp(join(work, 'objects'), join(work, 'restored-objects'), { recursive: true });
    await run('node', ['scripts/verify-sale-restore.mjs'], {
      ...env,
      DATABASE_URL: restored,
      SALES_STORAGE_BACKUP_DIR: join(work, 'restored-objects'),
    });
  }
} finally {
  if (started) await run('pg_ctl', ['-D', join(work, 'pg'), '-m', 'fast', '-w', 'stop']);
  await rm(work, { recursive: true, force: true });
}
