import { Module } from '@nestjs/common';
import { PersistenceModule } from '../persistence.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { EmailsController } from './emails.controller.js';
import { EmailsService } from './emails.service.js';

@Module({ imports: [PersistenceModule, AuditModule], controllers: [EmailsController], providers: [EmailsService] })
export class EmailsModule {}
