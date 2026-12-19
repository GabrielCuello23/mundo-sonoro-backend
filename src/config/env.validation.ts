const requiredInProduction = [
  'DATABASE_URL',
  'REDIS_URL',
  'JWT_SECRET',
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'MERCADOPAGO_WEBHOOK_SECRET',
  'MERCADOPAGO_ENVIRONMENT',
];

const requiredWhenReadyForProduction = [
  'MERCADOPAGO_APP_ID',
  'MERCADOPAGO_CLIENT_SECRET',
  'MERCADOPAGO_PUBLIC_KEY',
  'MERCADOPAGO_ACCESS_TOKEN',
  'MERCADOPAGO_ENCRYPTION_KEY',
  'MERCADOPAGO_WEBHOOK_URL',
];

export function validateEnvironment(config: Record<string, unknown>): Record<string, unknown> {
  const nodeEnv = String(config.NODE_ENV ?? 'development');
  const port = Number(config.PORT ?? 3000);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT debe ser un número entero entre 1 y 65535');
  }

  const sixMonthPromoProducerLimit = Number(config.SIX_MONTH_PROMO_PRODUCER_LIMIT ?? 200);
  if (
    !Number.isInteger(sixMonthPromoProducerLimit) ||
    sixMonthPromoProducerLimit < 1 ||
    sixMonthPromoProducerLimit > 500
  ) {
    throw new Error('SIX_MONTH_PROMO_PRODUCER_LIMIT debe ser un entero entre 1 y 500');
  }

  if (nodeEnv === 'production') {
    const missing = requiredInProduction.filter((key) => !config[key]);
    if (missing.length > 0) {
      throw new Error(`Faltan variables de entorno requeridas: ${missing.join(', ')}`);
    }
    if (String(config.JWT_SECRET).length < 32) {
      throw new Error('JWT_SECRET debe tener al menos 32 caracteres en producción');
    }
    if (String(config.MERCADOPAGO_ENVIRONMENT) !== 'production') {
      throw new Error('MERCADOPAGO_ENVIRONMENT debe ser production en producción');
    }
    if (String(config.AUTH_EXPOSE_DEV_CODE ?? 'false') === 'true') {
      throw new Error('AUTH_EXPOSE_DEV_CODE no puede estar habilitado en producción');
    }
    const corsOrigins = String(config.CORS_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    if (
      corsOrigins.length === 0 ||
      corsOrigins.some((origin) => {
        if (/localhost|127\.0\.0\.1/.test(origin)) return true;
        try {
          return new URL(origin).protocol !== 'https:';
        } catch {
          return true;
        }
      })
    ) {
      throw new Error('CORS_ORIGINS debe contener únicamente orígenes públicos en producción');
    }
    if (String(config.SESSION_COOKIE_SAMESITE ?? 'lax') === 'none') {
      throw new Error('SESSION_COOKIE_SAMESITE no puede ser none en producción');
    }
  }

  if (
    String(config.READY_PROD ?? 'false')
      .trim()
      .toLowerCase() === 'true'
  ) {
    const missing = requiredWhenReadyForProduction.filter((key) => !config[key]);
    if (missing.length > 0) {
      throw new Error(`READY_PROD=true requiere configurar: ${missing.join(', ')}`);
    }
    try {
      const webhook = new URL(String(config.MERCADOPAGO_WEBHOOK_URL));
      if (webhook.protocol !== 'https:') throw new Error('unsupported protocol');
    } catch {
      throw new Error(
        'MERCADOPAGO_WEBHOOK_URL debe ser una URL HTTPS válida cuando READY_PROD=true',
      );
    }
    if (nodeEnv === 'production' && String(config.MERCADOPAGO_ENVIRONMENT) !== 'production') {
      throw new Error(
        'MERCADOPAGO_ENVIRONMENT debe ser production al habilitar READY_PROD en producción',
      );
    }
  }

  return {
    ...config,
    PORT: port,
    SIX_MONTH_PROMO_PRODUCER_LIMIT: sixMonthPromoProducerLimit,
  };
}
