const requiredInProduction = ['DATABASE_URL', 'JWT_SECRET'];

export function validateEnvironment(config: Record<string, unknown>): Record<string, unknown> {
  const nodeEnv = String(config.NODE_ENV ?? 'development');
  const port = Number(config.PORT ?? 3000);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT debe ser un número entero entre 1 y 65535');
  }

  if (nodeEnv === 'production') {
    const missing = requiredInProduction.filter((key) => !config[key]);
    if (missing.length > 0) {
      throw new Error(`Faltan variables de entorno requeridas: ${missing.join(', ')}`);
    }
  }

  return { ...config, PORT: port };
}
