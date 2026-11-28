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

  it('GET /api/v1/health', () => request(app.getHttpServer()).get('/api/v1/health').expect(200));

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
