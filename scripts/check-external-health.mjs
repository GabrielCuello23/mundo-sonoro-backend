// Run outside the API host. A nonzero exit code must trigger the external monitor alert.
const base = process.env.OPS_PROBE_BASE_URL;
if (!base) throw new Error('Set OPS_PROBE_BASE_URL to the public API URL including /api/v1');
const url = new URL(base);
if (url.protocol !== 'https:' || url.username || url.password || /^(localhost|127\.|0\.|\[::1\])/.test(url.hostname)) throw new Error('An external HTTPS URL without credentials is required');
let failed = false;
for (const path of ['health/live', 'health']) {
  const started = Date.now();
  try {
    const response = await fetch(`${url.toString().replace(/\/$/, '')}/${path}`, { signal: AbortSignal.timeout(10000), redirect: 'error' });
    const data = await response.json();
    if (!response.ok || data.status !== 'ok' || data.service !== 'mundo-sonoro-api') throw new Error(`Unhealthy response (${response.status})`);
    console.info(JSON.stringify({ event: 'external_health_probe', path, ok: true, durationMs: Date.now() - started }));
  } catch (error) {
    failed = true;
    console.error(JSON.stringify({ event: 'external_health_probe', path, ok: false, reason: error.message, durationMs: Date.now() - started }));
  }
}
process.exitCode = failed ? 1 : 0;
