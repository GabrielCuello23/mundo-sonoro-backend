export default () => ({
  app: {
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port: Number(process.env.PORT ?? 3000),
    apiPrefix: process.env.API_PREFIX ?? 'api/v1',
    docsPath: process.env.DOCS_PATH ?? 'docs',
    backofficeUrl: process.env.BACKOFFICE_URL ?? 'https://admin.mundosonoro.com',
    publicSiteUrl:
      process.env.PUBLIC_SITE_URL ??
      (process.env.NODE_ENV === 'production' ? 'https://mundosonoro.com' : 'http://localhost:3000'),
    corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3001')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    corsStoreDomain: process.env.CORS_STORE_DOMAIN ?? 'mundosonoro.com',
    // Trust only explicitly configured proxy networks, never arbitrary forwarding headers.
    trustProxy:
      !process.env.TRUST_PROXY || process.env.TRUST_PROXY === 'false'
        ? false
        : process.env.TRUST_PROXY === 'true'
          ? ['loopback']
          : process.env.TRUST_PROXY.split(',')
              .map((value) => value.trim())
              .filter(Boolean),
  },
  database: {
    url: process.env.DATABASE_URL,
  },
  redis: {
    url: process.env.REDIS_URL,
  },
  files: {
    scanEngine: process.env.FILE_SCAN_ENGINE ?? 'clamav',
    clamavHost: process.env.CLAMAV_HOST ?? 'clamav',
    clamavPort: Number(process.env.CLAMAV_PORT ?? 3310),
    clamavTimeoutMs: Number(process.env.CLAMAV_SCAN_TIMEOUT_MS ?? 180_000),
    scanConcurrency: Number(process.env.CLAMAV_CONCURRENCY ?? 2),
  },
  auth: {
    jwtSecret: process.env.JWT_SECRET ?? 'local-development-secret-change-me',
    sessionCookieName: process.env.SESSION_COOKIE_NAME ?? 'mundo_sonoro_session',
    sessionTtlSeconds: Number(process.env.SESSION_TTL_SECONDS ?? 60 * 60 * 24 * 7),
    exposeDevCode: process.env.AUTH_EXPOSE_DEV_CODE === 'true',
    cookieSameSite: process.env.SESSION_COOKIE_SAMESITE ?? 'lax',
    cookieSecure:
      process.env.NODE_ENV === 'production' || process.env.SESSION_COOKIE_SECURE === 'true',
    loginMaxAttempts: Number(process.env.AUTH_LOGIN_MAX_ATTEMPTS ?? 5),
    loginWindowSeconds: Number(process.env.AUTH_LOGIN_WINDOW_SECONDS ?? 900),
    codeMaxAttempts: Number(process.env.AUTH_CODE_MAX_ATTEMPTS ?? 5),
    quickAdminPinHash: process.env.AUTH_QUICK_ADMIN_PIN_HASH,
    successRedirect: process.env.AUTH_SUCCESS_REDIRECT ?? 'http://localhost:5173/',
  },
  email: {
    resendApiKey: process.env.RESEND_API_KEY,
    from: process.env.EMAIL_FROM ?? 'Mundo Sonoro <onboarding@resend.dev>',
  },
  launch: {
    at: process.env.PLATFORM_LAUNCH_AT,
    sixMonthPromoProducerLimit: Number(process.env.SIX_MONTH_PROMO_PRODUCER_LIMIT ?? 200),
  },
  operations: { alertEmail: process.env.OPS_ALERT_EMAIL },
  r2: {
    endpoint: process.env.R2_ENDPOINT,
    bucket: process.env.R2_BUCKET,
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    presignTtlSeconds: Number(process.env.R2_PRESIGN_TTL_SECONDS ?? 900),
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri:
      process.env.GOOGLE_REDIRECT_URI ?? 'http://localhost:3001/api/v1/auth/google/callback',
  },
  youtube: {
    apiKey: process.env.YOUTUBE_API_KEY,
  },
  ai: {
    openAiApiKey: process.env.OPENAI_API_KEY,
    openAiModel: process.env.OPENAI_MODEL ?? 'gpt-4o-mini',
  },
  mercadopago: {
    appId: process.env.MERCADOPAGO_APP_ID,
    clientSecret: process.env.MERCADOPAGO_CLIENT_SECRET,
    publicKey: process.env.MERCADOPAGO_PUBLIC_KEY,
    accessToken: process.env.MERCADOPAGO_ACCESS_TOKEN,
    environment: process.env.MERCADOPAGO_ENVIRONMENT ?? 'test',
    currencyId: process.env.MERCADOPAGO_CURRENCY_ID ?? 'ARS',
    marketplaceFeePercent: Number(process.env.MERCADOPAGO_MARKETPLACE_FEE_PERCENT ?? 1),
    encryptionKey: process.env.MERCADOPAGO_ENCRYPTION_KEY,
    oauthRedirectUri:
      process.env.MERCADOPAGO_OAUTH_REDIRECT_URI ??
      'http://localhost:3001/api/v1/payments/mercadopago/oauth/callback',
    frontendProfileRedirect:
      process.env.MERCADOPAGO_FRONTEND_PROFILE_REDIRECT ?? 'http://localhost:5173/settings/profile',
    frontendCheckoutUrl:
      process.env.MERCADOPAGO_FRONTEND_CHECKOUT_URL ?? 'http://localhost:3000/subscribe',
    webhookUrl: process.env.MERCADOPAGO_WEBHOOK_URL,
    webhookSecret: process.env.MERCADOPAGO_WEBHOOK_SECRET,
  },
});
