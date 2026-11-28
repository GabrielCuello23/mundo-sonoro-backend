export function isAllowedOrigin(
  origin: string,
  corsOrigins: string[],
  corsStoreDomain?: string,
): boolean {
  if (corsOrigins.includes(origin)) return true;
  if (!corsStoreDomain) return false;
  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    const suffix = `.${corsStoreDomain}`;
    const label = hostname.endsWith(suffix) ? hostname.slice(0, -suffix.length) : '';
    const reserved = new Set(['www', 'app', 'api', 'admin', 'mail', 'assets']);
    return Boolean(label) && !label.includes('.') && !reserved.has(label);
  } catch {
    return false;
  }
}
