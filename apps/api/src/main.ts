// Polyfill crypto for distroless Node.js environment
// Must be before any other imports that might use crypto
import * as nodeCrypto from 'crypto';
if (typeof globalThis.crypto === 'undefined') {
  (globalThis as Record<string, unknown>).crypto = nodeCrypto.webcrypto;
}

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { ValidationException } from './common/exceptions/business.exception';
import { ConfigService } from '@nestjs/config';
import { SocketIOAdapter } from './socket-io.adapter';
import { resolveCorsOrigins } from './config/cors.config';
import { DataSource } from 'typeorm';
import { assertRlsBypass } from './common/db/assert-rls-bypass';
import { assertEntityColumns } from './common/db/assert-entity-columns';

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  // Configure logger based on LOG_LEVEL environment variable
  const logLevel = process.env.LOG_LEVEL || 'info';
  const logLevels: Record<string, Array<'log' | 'error' | 'warn' | 'debug' | 'verbose'>> = {
    error: ['error'],
    warn: ['error', 'warn'],
    info: ['error', 'warn', 'log'],
    debug: ['error', 'warn', 'log', 'debug', 'verbose'],
    // The Joi schema accepts 'verbose'; without this entry it silently ran at info.
    verbose: ['error', 'warn', 'log', 'debug', 'verbose'],
  };

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: logLevels[logLevel] || logLevels.info,
  });

  // Express defaults to a 100 kB JSON body, which a report section's configuration can
  // exceed on its own: selecting every series of a couple of dashboards is a few thousand
  // {dashboard, panel, metric} entries, and the preview posts the whole section. The old
  // failure was a 500 "request entity too large" from the body parser, before any handler ran.
  const bodyLimit = process.env.API_BODY_LIMIT || '10mb';
  app.useBodyParser('json', { limit: bodyLimit });
  app.useBodyParser('urlencoded', { limit: bodyLimit, extended: true });

  // Before serving anything: API-key authentication depends on the login role
  // being able to bypass RLS. Under a role that cannot, every key silently loses
  // its organization instead of failing visibly. See assertRlsBypass.
  await assertRlsBypass(app.get(DataSource));

  // And: does this database actually have the schema the entities declare? A column that only
  // ever reached the consolidated schema exists on new installations and nowhere else, and the
  // symptom is a read that fails and a list that looks empty. Warns by default; set
  // SCHEMA_DRIFT_CHECK=strict to refuse the boot instead. See assertEntityColumns.
  await assertEntityColumns(app.get(DataSource));

  // Get ConfigService for Socket.IO adapter
  const configService = app.get(ConfigService);

  // The worker and grafana-sync refuse to boot without ENCRYPTION_KEY; the API boots (most of it
  // never touches a credential) but must not do so silently. A malformed key is refused by the
  // Joi schema, so only "unset" reaches here.
  if (!configService.get<string>('ENCRYPTION_KEY')) {
    logger.warn(
      'ENCRYPTION_KEY is not set: saving or reading Grafana, Dynatrace, Splunk and proxy credentials ' +
        'and notification webhook URLs will fail. Set the same 64-character hex key as the worker and grafana-sync.',
    );
  }

  // Configure Socket.IO adapter with CORS
  app.useWebSocketAdapter(new SocketIOAdapter(app, configService));

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      // Do not forbid non-whitelisted properties for query parameters
      // Only request bodies (POST/PUT/PATCH) with DTOs will be strictly validated
      forbidNonWhitelisted: false,
      transform: true,
      // Transform query parameters to correct types
      transformOptions: {
        enableImplicitConversion: true,
      },
      exceptionFactory: (errors) => {
        // Log field names and constraints only — never log raw values (may contain credentials)
        errors.forEach(err => {
          logger.error(`Validation failed on field: ${err.property}, Constraints:`, err.constraints);
        });
        const message = `Validation failed: ${errors.map(e => `${e.property}: ${Object.values(e.constraints || {}).join(', ')}`).join('; ')}`;
        return new ValidationException(message, errors);
      },
    })
  );

  // Security headers (Helmet)
  app.use(helmet({
    contentSecurityPolicy: false, // Disabled for Swagger UI compatibility; tighten in production
  }));

  // Global exception filter
  app.useGlobalFilters(new GlobalExceptionFilter());

  // CORS configuration (for HTTP endpoints)
  // Support multiple frontend origins for development
  // CORS_ALLOWED_ORIGINS, else FRONTEND_URL — the same rule as the Socket.IO adapter.
  const allowedOrigins = resolveCorsOrigins((key) => process.env[key]);

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });

  // API prefix
  app.setGlobalPrefix('api');

  // Swagger documentation (enabled in non-production or when SWAGGER_ENABLED=true)
  if (process.env.NODE_ENV !== 'production' || process.env.SWAGGER_ENABLED === 'true') {
    const config = new DocumentBuilder()
      .setTitle('Perfana API')
      .setDescription('Performance analysis and observability platform API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = process.env.PORT || 3001;
  await app.listen(port);

  logger.log(`Perfana API running on http://localhost:${port}`);
  logger.log(`API documentation: http://localhost:${port}/api/docs`);

  // Enable graceful shutdown
  app.enableShutdownHooks();

  // Handle termination signals for graceful shutdown
  const signals = ['SIGTERM', 'SIGINT'];
  signals.forEach(signal => {
    process.on(signal, async () => {
      logger.log(`Received ${signal}, closing application gracefully...`);
      try {
        await app.close();
        logger.log('Application closed successfully');
        process.exit(0);
      } catch (error) {
        logger.error('Error during graceful shutdown:', error);
        process.exit(1);
      }
    });
  });
}

bootstrap();