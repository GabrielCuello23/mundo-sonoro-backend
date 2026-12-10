import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';

describe('App health (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health/live reports process liveness', () =>
    request(app.getHttpServer())
      .get('/api/v1/health/live')
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ status: 'ok', service: 'mundo-sonoro-api' });
      }));

  it('GET /api/v1/health reports readiness consistently with its dependency checks', () =>
    request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(({ status, body }) => {
        expect([200, 503]).toContain(status);
        const dependencies = Object.values(body.dependencies as Record<string, string>);
        expect(dependencies.length).toBeGreaterThan(0);
        expect(body.status).toBe(status === 200 ? 'ok' : 'unavailable');
        expect(dependencies.every((value) => value === 'ok')).toBe(status === 200);
      }));

  it('GET /api/v1/users/me is registered and requires a session', () =>
    request(app.getHttpServer()).get('/api/v1/users/me').expect(401));

  it('GET /api/v1/users is registered and requires a session', () =>
    request(app.getHttpServer()).get('/api/v1/users').expect(401));

  it('GET /api/v1/admin/dashboard is registered and requires a session', () =>
    request(app.getHttpServer()).get('/api/v1/admin/dashboard').expect(401));

  it('GET /api/v1/offers is registered and requires a session', () =>
    request(app.getHttpServer()).get('/api/v1/offers').expect(401));

  it('POST /api/v1/offers is registered and requires a session', () =>
    request(app.getHttpServer()).post('/api/v1/offers').send({}).expect(401));
});
