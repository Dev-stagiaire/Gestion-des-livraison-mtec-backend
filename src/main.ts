import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app); // before listen(), otherwise the ValidationPipe is never applied
  await app.listen(process.env.PORT ?? 3001);
}
bootstrap();
