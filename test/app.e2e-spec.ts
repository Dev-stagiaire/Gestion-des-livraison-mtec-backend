import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/hello-world (GET)', () => {
    return request(app.getHttpServer())
      .get('/hello-world')
      .expect(200)
      .expect(/^Dà jià hao M-TEC!\d{5}$/); // AppService.getHello appends a random 5-digit number
  });

  afterEach(async () => {
    await app.close();
  });
});
