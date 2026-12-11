import { OffersService } from '../src/modules/offers/offers.service';
import { ProductsService } from '../src/modules/products/products.service';
import { OfferResponseAction } from '../src/modules/offers/dto/respond-offer.dto';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { createCipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { spawn, execFileSync, ChildProcess } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { hash } from 'bcryptjs';
import { chromium, Browser, expect } from '@playwright/test';
import { S3Client } from '@aws-sdk/client-s3';
import { PrismaService } from '../src/database/prisma.service';
import { FilesService } from '../src/modules/files/files.service';
import { generateAudioPreview } from '../src/modules/files/audio-preview';
import { FileScanQueueService } from '../src/modules/files/file-scan-queue.service';
import { IdentityService } from '../src/modules/identity/identity.service';
import { IdentityController } from '../src/modules/identity/identity.controller';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { PaymentsController } from '../src/modules/payments/payments.controller';
import { PurchasesService } from '../src/modules/purchases/purchases.service';
import { PurchasesController } from '../src/modules/purchases/purchases.controller';
import { CatalogService } from '../src/modules/catalog/catalog.service';
import { PublicCatalogController } from '../src/modules/catalog/catalog.controller';
import { SubscriptionsService } from '../src/modules/subscriptions/subscriptions.service';
import { RewardsService } from '../src/modules/rewards/rewards.service';
import { ResponseCacheService } from '../src/common/services/response-cache.service';
import { SessionGuard } from '../src/common/guards/session.guard';
import { CsrfGuard } from '../src/common/guards/csrf.guard';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { AdminService } from '../src/modules/admin/admin.service';
import { ProducerDashboardController } from '../src/modules/admin/producer-dashboard.controller';

// Only the remote payment provider is simulated. Controllers, auth, DB, contracts,
// authorization, signed storage URLs, transcoding and the purchase UI are real.
const mockPayments = new Map<string, Record<string, unknown>>();
let mockCreateCalls = 0;
const mockCreate = jest.fn(async ({ body }: { body: Record<string, unknown> }) => {
  mockCreateCalls++;
  if (body.token === 'provider-error') throw new Error('Provider unavailable');
  const payment = {
    ...body,
    id: String(1000 + mockCreateCalls),
    status: body.token === 'lost-response' ? 'approved' : body.token,
    currency_id: 'ARS',
  };
  mockPayments.set(payment.id, payment);
  if (body.token === 'lost-response') throw new Error('Connection lost after provider approval');
  return payment;
});
const mockGet = jest.fn(async ({ id }: { id: string }) => mockPayments.get(String(id)));
jest.mock('mercadopago', () => ({
  MercadoPagoConfig: jest.fn(),
  Payment: jest.fn(() => ({
    create: mockCreate,
    get: mockGet,
    search: jest.fn(async ({ options }: { options: { external_reference: string } }) => ({
      results: [...mockPayments.values()].filter(
        (item) => item.external_reference === options.external_reference,
      ),
    })),
  })),
  Order: jest.fn(),
}));

const database = new URL(process.env.SALES_DATABASE_URL ?? 'http://missing');
if (
  !['localhost', '127.0.0.1'].includes(database.hostname) ||
  !database.pathname.endsWith('_sales_test')
) {
  throw new Error('Use npm run test:sales with an isolated local *_sales_test database');
}
const db = new PrismaService();
const producerId = randomUUID();
const buyerId = randomUUID();
const otherId = randomUUID();
let assetId: string;
let beatId: string;
let licenseId: string;
let buyerCookie: string;
let otherCookie: string;
let app: INestApplication;
let storage: Server;
let storageUrl: string;
let apiUrl: string;
let browser: Browser;
let frontend: ChildProcess;
let frontendUrl: string;
let work: string;
let originalNextEnv: string;
const objects = new Map<string, Buffer>();
const password = 'Sales-test-only-123!';
const origin = 'http://localhost:3000';
const webhookSecret = 'sales-test-webhook-secret';
const jwtSecret = 'sales-test-only-jwt-secret-32-characters';
const browserIt = process.env.SALES_SKIP_BROWSER === '1' ? it.skip : it;
const configName = `.tsconfig-sales-test-${process.pid}.json`;
const distName = `.next-sales-test-${process.pid}`;

function encryptToken(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(jwtSecret).digest(), iv);
  const encrypted = Buffer.concat([cipher.update(value), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64url')).join('.');
}
async function purchase(
  status = 'approved',
  cookie = buyerCookie,
  key = randomUUID(),
  selection = { beatId, licenseId },
) {
  return request(app.getHttpServer())
    .post('/api/v1/payments/mercadopago')
    .set('cookie', cookie)
    .set('origin', origin)
    .set('idempotency-key', key)
    .send({
      ...selection,
      buyerEmail: 'buyer@sales.test',
      acceptLicenseTerms: true,
      acceptPlatformTerms: true,
      token: status,
      paymentMethodId: 'visa',
      installments: 1,
    });
}
function webhook(id: string, valid = true) {
  const ts = Math.floor(Date.now() / 1000);
  const requestId = randomUUID();
  const digest = createHmac('sha256', webhookSecret)
    .update(`id:${id};request-id:${requestId};ts:${ts};`)
    .digest('hex');
  return request(app.getHttpServer())
    .post('/api/v1/payments/mercadopago/webhook')
    .set('x-request-id', requestId)
    .set('x-signature', `ts=${ts},v1=${valid ? digest : '0'.repeat(64)}`)
    .send({ type: 'payment', data: { id } });
}

describe('complete beat sale and recovery', () => {
  beforeAll(async () => {
    work = await mkdtemp(join(tmpdir(), 'sales-audio-'));
    storage = createServer(async (req, res) => {
      const url = new URL(req.url!, 'http://storage.test');
      if (!req.headers.authorization && !url.searchParams.has('X-Amz-Signature')) {
        res.writeHead(403).end();
        return;
      }
      const key = decodeURIComponent(url.pathname.replace(/^\/test\//, ''));
      if (req.method === 'DELETE') {
        objects.delete(key);
        res.writeHead(204).end();
        return;
      }
      if (req.method === 'PUT') {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        objects.set(key, Buffer.concat(chunks));
        res.writeHead(200).end();
        return;
      }
      const object = objects.get(key);
      if (!object) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        'content-length': object.length,
        'content-type': key.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav',
      });
      res.end(object);
    });
    await new Promise<void>((done) => storage.listen(0, '127.0.0.1', done));
    storageUrl = `http://127.0.0.1:${(storage.address() as { port: number }).port}`;
    const config = new ConfigService({
      app: { nodeEnv: 'test', corsOrigins: [origin], publicSiteUrl: origin },
      auth: {
        jwtSecret,
        sessionCookieName: 'mundo_sonoro_session',
        sessionTtlSeconds: 3600,
        cookieSameSite: 'lax',
      },
      r2: {
        endpoint: storageUrl,
        bucket: 'test',
        accessKeyId: 'test',
        secretAccessKey: 'test',
        presignTtlSeconds: 900,
      },
      mercadopago: { currencyId: 'ARS', webhookSecret, environment: 'test' },
    });
    const module = await Test.createTestingModule({
      controllers: [
        IdentityController,
        PaymentsController,
        PurchasesController,
        PublicCatalogController,
        ProducerDashboardController,
      ],
      providers: [
        PrismaService,
        { provide: ConfigService, useValue: config },
        IdentityService,
        PaymentsService,
        PurchasesService,
        SubscriptionsService,
        NotificationsService,
        OffersService,
        ProductsService,
        RewardsService,
        FilesService,
        FileScanQueueService,
        ResponseCacheService,
        AdminService,
        {
          provide: CatalogService,
          useFactory: (
            prisma: PrismaService,
            files: FilesService,
            identity: IdentityService,
            subs: SubscriptionsService,
            cache: ResponseCacheService,
          ) => new CatalogService(prisma, files, config, identity, subs, {} as never, cache),
          inject: [
            PrismaService,
            FilesService,
            IdentityService,
            SubscriptionsService,
            ResponseCacheService,
          ],
        },
        { provide: APP_GUARD, useClass: CsrfGuard },
        { provide: APP_GUARD, useClass: SessionGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.enableCors({ origin: true, credentials: true });
    await app.listen(0, '127.0.0.1');
    apiUrl = await app.getUrl();
    const passwordHash = await hash(password, 4);
    for (const [id, email, role] of [
      [producerId, 'producer@sales.test', 'PRODUCER'],
      [buyerId, 'buyer@sales.test', 'BUYER'],
      [otherId, 'other@sales.test', 'BUYER'],
    ] as const) {
      await db.user.create({
        data: {
          id,
          email,
          displayName: role,
          role,
          emailVerifiedAt: new Date(),
          ...(role === 'PRODUCER' ? { username: 'sales-producer', bio: 'Producer bio' } : {}),
          identities: { create: { provider: 'PASSWORD', providerAccountId: email, passwordHash } },
        },
      });
    }
    await db.mercadoPagoConnection.create({
      data: {
        userId: producerId,
        mpUserId: '123',
        accessTokenEncrypted: encryptToken('test-seller-token'),
      },
    });
    const audioPath = join(work, 'master.wav');
    execFileSync('ffmpeg', [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=4',
      '-y',
      audioPath,
    ]);
    const source = await readFile(audioPath);
    objects.set(`audio/${producerId}/master.wav`, source);
    const asset = await db.fileAsset.create({
      data: {
        ownerId: producerId,
        originalName: 'master.wav',
        objectKey: `audio/${producerId}/master.wav`,
        extension: 'wav',
        mimeType: 'audio/wav',
        sizeBytes: source.length,
        status: 'READY',
      },
    });
    assetId = asset.id;
    const s3 = new S3Client({
      region: 'auto',
      endpoint: storageUrl,
      forcePathStyle: true,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    });
    const preview = await generateAudioPreview(s3, 'test', asset);
    await db.fileAsset.update({ where: { id: assetId }, data: preview });
    s3.destroy();
    const beat = await db.beat.create({
      data: {
        ownerId: producerId,
        audioAssetId: assetId,
        title: 'Sale test beat',
        tags: [],
        status: 'PUBLISHED',
        licenses: {
          create: {
            type: 'BASIC',
            name: 'Basic test',
            priceCents: 1200,
            deliveryFormat: 'WAV',
            enabled: true,
            commercialUse: true,
            terms: 'Sales test license terms',
          },
        },
      },
      include: { licenses: true },
    });
    beatId = beat.id;
    licenseId = beat.licenses[0].id;
    for (const [email, assign] of [
      [
        'buyer@sales.test',
        (value: string) => {
          buyerCookie = value;
        },
      ],
      [
        'other@sales.test',
        (value: string) => {
          otherCookie = value;
        },
      ],
    ] as const) {
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login/password')
        .send({ email, password })
        .expect(200);
      assign((login.headers['set-cookie'] as unknown as string[])[0].split(';')[0]);
    }
    if (process.env.SALES_SKIP_BROWSER !== '1') {
      browser = await chromium.launch({ headless: true });
      const portServer = createServer();
      await new Promise<void>((done) => portServer.listen(0, '127.0.0.1', done));
      const frontendPort = (portServer.address() as { port: number }).port;
      await new Promise<void>((done) => portServer.close(() => done()));
      frontendUrl = `http://127.0.0.1:${frontendPort}`;
      const originalConfig = JSON.parse(
        await readFile(resolve(__dirname, '../../mundo-sonoro-frontend/tsconfig.json'), 'utf8'),
      ) as { compilerOptions: Record<string, unknown>; include: string[]; exclude: string[] };
      originalConfig.compilerOptions.baseUrl = '.';
      originalConfig.include = ['next-env.d.ts', '**/*.ts', '**/*.tsx'];
      originalConfig.exclude = ['node_modules'];
      await writeFile(
        resolve(__dirname, '../../mundo-sonoro-frontend', configName),
        JSON.stringify(originalConfig),
      );
      originalNextEnv = await readFile(
        resolve(__dirname, '../../mundo-sonoro-frontend/next-env.d.ts'),
        'utf8',
      );
      frontend = spawn(
        process.execPath,
        [
          './node_modules/next/dist/bin/next',
          'dev',
          '--hostname',
          '127.0.0.1',
          '--port',
          String(frontendPort),
        ],
        {
          cwd: resolve(__dirname, '../../mundo-sonoro-frontend'),
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            NODE_ENV: 'development',
            NEXT_DIST_DIR: distName,
            NEXT_TSCONFIG_PATH: configName,
            NEXT_PUBLIC_API_URL: `${apiUrl}/api/v1`,
            API_URL: `${apiUrl}/api/v1`,
            NEXT_PUBLIC_SITE_URL: frontendUrl,
          },
        },
      );
      let logs = '';
      frontend.stdout?.on('data', (chunk: Buffer) => {
        logs += chunk.toString();
      });
      frontend.stderr?.on('data', (chunk: Buffer) => {
        logs += chunk.toString();
      });
      for (let attempt = 0; attempt < 90; attempt++) {
        try {
          const response = await fetch(`${frontendUrl}/login`);
          if (response.ok) break;
        } catch {
          /* waiting for local server */
        }
        if (frontend.exitCode !== null || attempt === 89)
          throw new Error(`Frontend did not start: ${logs.slice(-3000)}`);
        await new Promise((done) => setTimeout(done, 500));
      }
    }
  });
  afterAll(async () => {
    if (process.env.SALES_STORAGE_BACKUP_DIR) {
      await mkdir(process.env.SALES_STORAGE_BACKUP_DIR, { recursive: true });
      const manifest = [];
      for (const [key, bytes] of objects) {
        const filename = createHash('sha256').update(key).digest('hex') + '.bin';
        await writeFile(join(process.env.SALES_STORAGE_BACKUP_DIR, filename), bytes);
        manifest.push({ key, filename, sha256: createHash('sha256').update(bytes).digest('hex') });
      }
      await writeFile(
        join(process.env.SALES_STORAGE_BACKUP_DIR, 'manifest.json'),
        JSON.stringify(manifest),
      );
    }
    await browser?.close();
    if (frontend) {
      frontend.kill('SIGTERM');
      await new Promise<void>((done) => {
        if (frontend.exitCode !== null) done();
        else frontend.once('exit', () => done());
      });
    }
    if (originalNextEnv)
      await writeFile(
        resolve(__dirname, '../../mundo-sonoro-frontend/next-env.d.ts'),
        originalNextEnv,
      );
    await app?.close();
    await db.$disconnect();
    if (storage) await new Promise<void>((done) => storage.close(() => done()));
    if (work) await rm(work, { recursive: true, force: true });
    await rm(resolve(__dirname, '../../mundo-sonoro-frontend', configName), { force: true });
    await rm(resolve(__dirname, '../../mundo-sonoro-frontend', distName), {
      recursive: true,
      force: true,
    });
  });

  it('publishes a separate, shortened preview and never falls back to the original', async () => {
    const catalog = await request(app.getHttpServer()).get('/api/v1/public/catalog').expect(200);
    const url = catalog.body.items.find((beat: { id: string }) => beat.id === beatId).audio
      .audioUrl as string;
    expect(url).toContain('/previews/audio/');
    expect(url).not.toContain('/master.wav');
    const file = await fetch(url);
    expect(file.status).toBe(200);
    const asset = await db.fileAsset.findUniqueOrThrow({ where: { id: assetId } });
    expect(asset.previewDurationSeconds).toBe(2);
    expect(Buffer.from(await file.arrayBuffer()).equals(objects.get(asset.objectKey)!)).toBe(false);
    await db.fileAsset.update({ where: { id: assetId }, data: { previewObjectKey: null } });
    const detail = await request(app.getHttpServer())
      .get(`/api/v1/public/catalog/beats/${beatId}`)
      .expect(200);
    expect(detail.body.audio.audioUrl).toBe('');
    await db.fileAsset.update({
      where: { id: assetId },
      data: { previewObjectKey: asset.previewObjectKey },
    });
  });

  it.each(['pending', 'rejected'])(
    'does not deliver unpaid files or activate contracts for %s payments',
    async (status) => {
      const response = await purchase(status);
      expect(response.status).toBe(201);
      await request(app.getHttpServer())
        .get(`/api/v1/purchases/${response.body.orderId}/downloads`)
        .set('cookie', buyerCookie)
        .expect(400);
      const contract = await db.purchaseContract.findFirstOrThrow({
        where: { orderItem: { orderId: response.body.orderId } },
      });
      expect(contract.status).toBe('PENDING');
    },
  );

  it('delivers exactly the purchased original with an active, unchanged license contract', async () => {
    const response = await purchase();
    expect(response.status).toBe(201);
    const id = response.body.orderId as string;
    const contract = await db.purchaseContract.findFirstOrThrow({
      where: { orderItem: { orderId: id } },
    });
    expect(contract.status).toBe('ACTIVE');
    expect(contract.content).toContain('Sales test license terms');
    const downloads = await request(app.getHttpServer())
      .get(`/api/v1/purchases/${id}/downloads`)
      .set('cookie', buyerCookie)
      .expect(200);
    expect(downloads.body.downloads).toHaveLength(1);
    const file = await fetch(downloads.body.downloads[0].url);
    expect(
      Buffer.from(await file.arrayBuffer()).equals(objects.get(`audio/${producerId}/master.wav`)!),
    ).toBe(true);
    await request(app.getHttpServer())
      .get(`/api/v1/purchases/${id}/contracts.pdf`)
      .set('cookie', buyerCookie)
      .expect('Content-Type', /application\/pdf/)
      .expect(200);
  });

  it('replays the same checkout without a second provider charge', async () => {
    const key = randomUUID();
    const before = mockCreateCalls;
    const first = await purchase('approved', buyerCookie, key);
    const second = await purchase('approved', buyerCookie, key);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.orderId).toBe(second.body.orderId);
    expect(mockCreateCalls - before).toBe(1);
  });

  it('rejects invalid signatures and safely processes duplicated and out-of-order webhook notifications', async () => {
    const response = await purchase('pending');
    const { orderId, paymentId } = response.body;
    await webhook(paymentId, false).expect(401);
    const payment = mockPayments.get(paymentId)!;
    payment.status = 'approved';
    await Promise.all([
      webhook(paymentId).expect(201),
      webhook(paymentId).expect(201),
      webhook(paymentId).expect(201),
    ]);
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('PAID');
    expect(await db.purchaseContract.count({ where: { orderItem: { orderId } } })).toBe(1);
    await request(app.getHttpServer())
      .get(`/api/v1/purchases/${orderId}/downloads`)
      .set('cookie', buyerCookie)
      .expect(200);
  });

  it('rejects a provider amount, currency or reference that differs from the order', async () => {
    for (const mismatch of [
      { transaction_amount: 0.01 },
      { currency_id: 'USD' },
      { external_reference: 'another-order' },
    ]) {
      const response = await purchase('pending');
      Object.assign(mockPayments.get(response.body.paymentId)!, { status: 'approved' }, mismatch);
      await webhook(response.body.paymentId).expect(400);
      expect(
        (await db.order.findUniqueOrThrow({ where: { id: response.body.orderId } })).status,
      ).not.toBe('PAID');
      await request(app.getHttpServer())
        .get(`/api/v1/purchases/${response.body.orderId}/downloads`)
        .set('cookie', buyerCookie)
        .expect(400);
    }
  });

  it('denies purchase, files, contracts and PDF to another account and anonymous visitors', async () => {
    const response = await purchase();
    const id = response.body.orderId;
    for (const suffix of ['', '/downloads', '/contracts', '/contracts.pdf']) {
      await request(app.getHttpServer())
        .get(`/api/v1/purchases/${id}${suffix}`)
        .set('cookie', otherCookie)
        .expect(404);
      await request(app.getHttpServer()).get(`/api/v1/purchases/${id}${suffix}`).expect(404);
    }
  });

  it('grants guest delivery only with the unexpired purchase token', async () => {
    const response = await purchase('approved', '');
    expect(response.status).toBe(201);
    const { orderId, purchaseAccessToken } = response.body;
    expect(purchaseAccessToken).toBeTruthy();
    await request(app.getHttpServer()).get(`/api/v1/purchases/${orderId}/downloads`).expect(404);
    await request(app.getHttpServer())
      .get(`/api/v1/purchases/${orderId}/downloads`)
      .set('x-purchase-access-token', 'invalid')
      .expect(404);
    await request(app.getHttpServer())
      .get(`/api/v1/purchases/${orderId}/downloads`)
      .set('x-purchase-access-token', purchaseAccessToken)
      .expect(200);
    await db.order.update({
      where: { id: orderId },
      data: { guestAccessTokenExpiresAt: new Date(Date.now() - 1000) },
    });
    await request(app.getHttpServer())
      .get(`/api/v1/purchases/${orderId}/downloads`)
      .set('x-purchase-access-token', purchaseAccessToken)
      .expect(404);
  });

  it('handles provider failure without granting files', async () => {
    const response = await purchase('provider-error');
    expect(response.status).toBe(503);
    const order = await db.order.findFirstOrThrow({
      where: { status: 'PENDING', payments: { some: { providerPaymentId: null } } },
    });
    await request(app.getHttpServer())
      .get(`/api/v1/purchases/${order.id}/downloads`)
      .set('cookie', buyerCookie)
      .expect(400);
  });

  it('revokes delivery after a refund', async () => {
    const response = await purchase();
    mockPayments.get(response.body.paymentId)!.status = 'refunded';
    await webhook(response.body.paymentId).expect(201);
    await request(app.getHttpServer())
      .get(`/api/v1/purchases/${response.body.orderId}/downloads`)
      .set('cookie', buyerCookie)
      .expect(400);
    expect(
      (
        await db.purchaseContract.findFirstOrThrow({
          where: { orderItem: { orderId: response.body.orderId } },
        })
      ).status,
    ).toBe('VOID');
  });

  it('guides new producers by real progress and protects the guide from buyers', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/producer/dashboard/onboarding')
      .set('cookie', buyerCookie)
      .expect(403);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login/password')
      .send({ email: 'producer@sales.test', password })
      .expect(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    const guide = await request(app.getHttpServer())
      .get('/api/v1/producer/dashboard/onboarding')
      .set('cookie', cookie)
      .expect(200);
    expect(guide.body).toMatchObject({
      profile: true,
      payments: true,
      upload: true,
      license: true,
      publish: true,
      share: false,
    });
    await request(app.getHttpServer())
      .post('/api/v1/producer/dashboard/onboarding/shared')
      .set('cookie', cookie)
      .set('origin', origin)
      .expect(201);
    const returning = await request(app.getHttpServer())
      .get('/api/v1/producer/dashboard/onboarding')
      .set('cookie', cookie)
      .expect(200);
    expect(returning.body.share).toBe(true);
  });

  it('protects negotiation prices and enforces the other participant turn', async () => {
    const offers = app.get(OffersService);
    const offer = await offers.createOffer(buyerId, { beatId, licenseId, amountCents: 1000 });
    await expect(
      offers.respondToOffer(buyerId, offer.id, {
        action: OfferResponseAction.COUNTER,
        amountCents: 1,
      }),
    ).rejects.toThrow();
    await offers.respondToOffer(producerId, offer.id, {
      action: OfferResponseAction.COUNTER,
      amountCents: 900,
    });
    await expect(
      offers.respondToOffer(buyerId, offer.id, {
        action: OfferResponseAction.ACCEPT,
        amountCents: 1,
      }),
    ).rejects.toThrow();
    const accepted = await offers.respondToOffer(buyerId, offer.id, {
      action: OfferResponseAction.ACCEPT,
    });
    expect(accepted.amountCents).toBe(900);
    expect(accepted.status).toBe('ACCEPTED');
  });

  it('applies a subscription payment only once under concurrent retries', async () => {
    const subscriptions = app.get(SubscriptionsService);
    await subscriptions.ensureForProducer(producerId);
    await db.producerSubscription.update({
      where: { userId: producerId },
      data: { currentPeriodEndsAt: new Date(Date.now() + 10 * 86400000) },
    });
    await Promise.all(
      Array.from({ length: 3 }, () =>
        subscriptions.activateMonthly(producerId, 'subscription-once', 'approved', {}),
      ),
    );
    const first = await db.producerSubscription.findUniqueOrThrow({
      where: { userId: producerId },
    });
    await subscriptions.activateMonthly(producerId, 'subscription-once', 'approved', {});
    const replayed = await db.producerSubscription.findUniqueOrThrow({
      where: { userId: producerId },
    });
    expect(replayed.currentPeriodEndsAt).toEqual(first.currentPeriodEndsAt);
    expect(
      await db.producerSubscriptionPayment.count({
        where: { providerPaymentId: 'subscription-once' },
      }),
    ).toBe(1);
    expect(first.currentPeriodEndsAt!.getTime()).toBeGreaterThan(Date.now() + 35 * 86400000);
  });

  it('keeps an approved charge paid when a downstream reward task fails', async () => {
    const rewards = app.get(RewardsService);
    const spy = jest
      .spyOn(rewards, 'awardReferralForPaidOrder')
      .mockRejectedValueOnce(new Error('temporary reward failure'));
    try {
      const response = await purchase();
      expect(response.status).toBe(201);
      expect(
        (await db.order.findUniqueOrThrow({ where: { id: response.body.orderId } })).status,
      ).toBe('PAID');
      expect(
        (
          await db.purchaseContract.findFirstOrThrow({
            where: { orderItem: { orderId: response.body.orderId } },
          })
        ).status,
      ).toBe('ACTIVE');
    } finally {
      spy.mockRestore();
    }
  });

  it('does not delete a sold file before its database references are checked', async () => {
    const paid = await purchase();
    const files = app.get(FilesService);
    await db.beat.update({
      where: { id: beatId },
      data: {
        audioAssetId: (
          await db.fileAsset.create({
            data: {
              ownerId: producerId,
              originalName: 'replacement.wav',
              objectKey: 'audio/replacement.wav',
              extension: 'wav',
              mimeType: 'audio/wav',
              sizeBytes: 1,
              status: 'READY',
            },
          })
        ).id,
      },
    });
    try {
      await expect(files.remove(producerId, assetId)).rejects.toThrow();
      expect(objects.has(`audio/${producerId}/master.wav`)).toBe(true);
      await request(app.getHttpServer())
        .get(`/api/v1/purchases/${paid.body.orderId}/downloads`)
        .set('cookie', buyerCookie)
        .expect(200);
    } finally {
      await db.beat.update({ where: { id: beatId }, data: { audioAssetId: assetId } });
    }
  });

  it('reserves exclusivity before charging and releases only a rejected reservation', async () => {
    const audio = await db.fileAsset.create({
      data: {
        ownerId: producerId,
        originalName: 'exclusive.wav',
        objectKey: 'audio/exclusive.wav',
        extension: 'wav',
        mimeType: 'audio/wav',
        sizeBytes: 1,
        status: 'READY',
      },
    });
    const beat = await db.beat.create({
      data: {
        ownerId: producerId,
        audioAssetId: audio.id,
        title: 'Exclusive race',
        tags: [],
        status: 'PUBLISHED',
        licenses: {
          create: {
            name: 'Exclusive',
            type: 'EXCLUSIVE',
            exclusive: true,
            priceCents: 1500,
            deliveryFormat: 'WAV',
          },
        },
      },
      include: { licenses: true },
    });
    objects.set('audio/exclusive.wav', Buffer.from('x'));
    const selection = { beatId: beat.id, licenseId: beat.licenses[0].id };
    const calls = mockCreateCalls;
    const results = await Promise.all([
      purchase('pending', buyerCookie, randomUUID(), selection),
      purchase('pending', otherCookie, randomUUID(), selection),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(mockCreateCalls - calls).toBe(1);
    const pending = results.find((r) => r.status === 201)!;
    mockPayments.get(pending.body.paymentId)!.status = 'rejected';
    await webhook(pending.body.paymentId).expect(201);
    expect(
      (await db.beat.findUniqueOrThrow({ where: { id: beat.id } })).exclusiveReservedOrderId,
    ).toBeNull();
    const paid = await purchase('approved', buyerCookie, randomUUID(), selection);
    expect(paid.status).toBe(201);
    await webhook(paid.body.paymentId).expect(201);
    expect((await purchase('approved', otherCookie, randomUUID(), selection)).status).toBe(400);
  });

  it('keeps the sold kit files after the producer replaces the current product files', async () => {
    const oldFile = await db.fileAsset.create({
      data: {
        ownerId: producerId,
        originalName: 'sold.zip',
        objectKey: 'downloads/sold.zip',
        extension: 'zip',
        mimeType: 'application/zip',
        sizeBytes: 1,
        kind: 'DOCUMENT',
        status: 'READY',
      },
    });
    const newFile = await db.fileAsset.create({
      data: {
        ownerId: producerId,
        originalName: 'replacement.zip',
        objectKey: 'downloads/replacement.zip',
        extension: 'zip',
        mimeType: 'application/zip',
        sizeBytes: 1,
        kind: 'DOCUMENT',
        status: 'READY',
      },
    });
    objects.set(oldFile.objectKey, Buffer.from('a'));
    objects.set(newFile.objectKey, Buffer.from('b'));
    const product = await db.digitalProduct.create({
      data: {
        ownerId: producerId,
        title: 'Snapshot kit',
        slug: 'snapshot-kit',
        type: 'SOUND_KIT',
        tags: [],
        licenseName: 'Kit license',
        priceCents: 500,
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        files: { create: { assetId: oldFile.id, role: 'DOWNLOAD' } },
        licenses: {
          create: {
            name: 'Kit license',
            kind: 'ROYALTY_FREE',
            priceCents: 500,
            deliveryFormat: 'ZIP',
          },
        },
      },
      include: { licenses: true },
    });
    const purchase = await app.get(PaymentsService).createMercadoPagoPayment(
      {
        digitalProductId: product.id,
        digitalProductLicenseId: product.licenses[0].id,
        buyerEmail: 'buyer@sales.test',
        acceptLicenseTerms: true,
        acceptPlatformTerms: true,
        token: 'approved',
        paymentMethodId: 'visa',
        installments: 1,
      },
      buyerId,
      randomUUID(),
    );
    const id = 'digitalProductPurchaseId' in purchase ? purchase.digitalProductPurchaseId : '';
    await db.digitalProductFile.deleteMany({ where: { productId: product.id } });
    await db.digitalProductFile.create({
      data: { productId: product.id, assetId: newFile.id, role: 'DOWNLOAD' },
    });
    const downloads = await app.get(ProductsService).getDigitalPurchaseDownloads(id, buyerId);
    expect(downloads.files).toHaveLength(1);
    expect(downloads.files[0].label).toBe('sold.zip');
    expect(downloads.files[0].downloadUrl).toContain('sold.zip');
    await expect(app.get(FilesService).remove(producerId, oldFile.id)).rejects.toThrow();
  });

  it('does not rewind a completed service on duplicate payment webhooks and revokes refunded delivery', async () => {
    const offering = await db.serviceOffering.create({
      data: {
        ownerId: producerId,
        title: 'Mixing',
        slug: 'mixing-test',
        category: 'MIXING',
        description: 'Mixing service',
        priceCents: 1000,
        deliveryDays: 3,
        includes: [],
        status: 'PUBLISHED',
      },
    });
    const order = await db.serviceOrder.create({
      data: {
        offeringId: offering.id,
        buyerId,
        producerId,
        buyerEmail: 'buyer@sales.test',
        brief: 'Test service',
        agreedPriceCents: 1000,
        deliveryDays: 3,
        status: 'COMPLETED',
        paymentStatus: 'APPROVED',
        providerPaymentId: 'service-duplicate',
        externalReference: 'service-test',
      },
    });
    await db.serviceDelivery.create({ data: { orderId: order.id, assetId } });
    mockPayments.set('service-duplicate', {
      id: 'service-duplicate',
      status: 'approved',
      transaction_amount: 10,
      currency_id: 'ARS',
      external_reference: 'service-test',
    });
    await webhook('service-duplicate').expect(201);
    expect((await db.serviceOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'COMPLETED',
    );
    mockPayments.get('service-duplicate')!.status = 'refunded';
    await webhook('service-duplicate').expect(201);
    const orders = await app.get(ProductsService).listServiceOrders(buyerId, false);
    expect(orders.find((item) => item.id === order.id)!.deliveries[0].asset).toBeNull();
  });

  it('reconciles a lost approved response without charging again on retry', async () => {
    const key = randomUUID();
    const before = mockCreateCalls;
    expect((await purchase('lost-response', buyerCookie, key)).status).toBe(503);
    const replay = await purchase('approved', buyerCookie, key);
    expect(replay.status).toBe(201);
    expect(replay.body.status).toBe('pending');
    await app.get(PaymentsService).reconcileOrderPayment(replay.body.orderId);
    expect((await db.order.findUniqueOrThrow({ where: { id: replay.body.orderId } })).status).toBe(
      'PAID',
    );
    expect(mockCreateCalls - before).toBe(1);
  });

  browserIt(
    'shows the paid purchase, original download and contract in the real browser',
    async () => {
      const response = await purchase();
      const context = await browser.newContext();
      await context.addCookies([
        { name: 'mundo_sonoro_session', value: buyerCookie.split('=')[1], url: frontendUrl },
      ]);
      const page = await context.newPage();
      page.on('console', (message) => {
        if (message.type() === 'error') console.error('Browser:', message.text());
      });
      page.on('response', (response) => {
        if (response.status() >= 400) console.error('HTTP:', response.status(), response.url());
      });
      await page.goto(`${frontendUrl}/purchase/${response.body.orderId}`);
      await expect(page.getByRole('link', { name: 'Descargar beat', exact: true })).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.locator('pre')).toContainText('Sales test license terms');
      const download = page.getByRole('link', { name: 'Descargar beat', exact: true });
      expect(await download.getAttribute('href')).toContain('/master.wav');
      await context.close();
    },
  );

  browserIt(
    'shows no download in the browser while payment is pending or the account is different',
    async () => {
      const pending = await purchase('pending');
      const paid = await purchase();
      for (const [id, cookie] of [
        [pending.body.orderId, buyerCookie],
        [paid.body.orderId, otherCookie],
      ]) {
        const context = await browser.newContext();
        await context.addCookies([
          { name: 'mundo_sonoro_session', value: cookie.split('=')[1], url: frontendUrl },
        ]);
        const page = await context.newPage();
        await page.goto(`${frontendUrl}/purchase/${id}`);
        await expect(
          page.getByText(
            id === pending.body.orderId
              ? 'El pago todavía no está aprobado. Los archivos se habilitan después de la confirmación.'
              : 'No pudimos encontrar esta compra o verificar tu acceso.',
            { exact: true },
          ),
        ).toBeVisible({ timeout: 30_000 });
        await expect(page.getByRole('link', { name: 'Descargar beat', exact: true })).toHaveCount(
          0,
        );
        await context.close();
      }
    },
  );
});
