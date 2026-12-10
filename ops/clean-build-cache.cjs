'use strict';

const { spawn } = require('node:child_process');
const { statfs } = require('node:fs/promises');

const policy = { minimumAgeHours: 24, keepStorage: '2GB' };
const pruneArgs = [
  'builder',
  'prune',
  '--force',
  '--filter',
  `until=${policy.minimumAgeHours}h`,
  '--keep-storage',
  policy.keepStorage,
];

async function disk() {
  const value = await statfs('/');
  return {
    availableBytes: value.bavail * value.bsize,
    totalBytes: value.blocks * value.bsize,
  };
}

function docker(args) {
  return new Promise((resolve, reject) => {
    const process = spawn('/usr/bin/docker', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15 * 60 * 1000,
    });
    let output = '';
    let errors = '';
    process.stdout.on('data', (chunk) => {
      output = (output + chunk).slice(-8192);
    });
    process.stderr.on('data', (chunk) => {
      errors = (errors + chunk).slice(-2048);
    });
    process.once('error', reject);
    process.once('close', (code, signal) => {
      if (code !== 0) {
        reject(new Error(`Docker exited ${code ?? signal}: ${errors.trim()}`));
        return;
      }
      resolve(output);
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((argument) => argument !== '--dry-run') || args.length > 1) {
    throw new Error('Only --dry-run is supported; the cleanup policy is fixed.');
  }
  if (process.platform !== 'linux') throw new Error('Run on the Linux Docker host.');

  const before = await disk();
  await docker(['info', '--format', '{{.ServerVersion}}']);
  const started = Date.now();
  if (args.includes('--dry-run')) {
    console.log(
      JSON.stringify({
        event: 'build_cache_cleanup',
        mode: 'dry-run',
        policy,
        command: ['/usr/bin/docker', ...pruneArgs],
        before,
      }),
    );
    return;
  }

  // Docker selects unused build cache itself. Never prune images, containers,
  // volumes, application storage, backups or filesystem paths from this job.
  const output = await docker(pruneArgs);
  const after = await disk();
  const reclaimed = output.match(/Total reclaimed space:\s*([^\r\n]+)/i)?.[1] ?? null;
  console.log(
    JSON.stringify({
      event: 'build_cache_cleanup',
      mode: 'applied',
      ok: true,
      policy,
      reclaimed,
      before,
      after,
      durationMs: Date.now() - started,
    }),
  );
}

main().catch((error) => {
  console.error(JSON.stringify({ event: 'build_cache_cleanup', ok: false, error: error.message }));
  process.exitCode = 1;
});
