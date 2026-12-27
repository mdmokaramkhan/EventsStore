import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { dashboardOrigin } from './auth/access.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  // Before the parsers, so a browser can read their 400 and 413 answers.
  // Only the dashboard may send its cookie; every other origin stays open, without it.
  app.enableCors((request: { headers: { origin?: string } }, callback: (err: Error | null, options: object) => void) => {
    const origin = dashboardOrigin();
    callback(null, request.headers.origin === origin ? { origin, credentials: true } : { origin: '*' });
  });
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { limit: '1mb', extended: true });
  await app.listen(process.env.PORT ?? 4000);
}
await bootstrap();
