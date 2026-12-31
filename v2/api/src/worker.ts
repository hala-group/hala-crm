import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { fileStore } from './common/storage';
import { WorkerModule } from './worker/worker.module';

async function bootstrap() {
  // A failed request inside the WhatsApp library must not disconnect every number.
  process.on('unhandledRejection', (reason) =>
    new Logger('WhatsAppEngine').error(`Unhandled: ${reason instanceof Error ? reason.message : 'unknown reason'}`));
  // Wrong storage settings must stop the program now, not at the first file.
  fileStore();
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
}
void bootstrap();
