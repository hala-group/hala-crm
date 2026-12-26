import { Module } from '@nestjs/common';
import { PersistenceModule } from '../persistence.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { IndividualsController } from './individuals.controller.js';
import { IndividualsService } from './individuals.service.js';

@Module({ imports: [PersistenceModule, AuditModule], controllers: [IndividualsController], providers: [IndividualsService] })
export class IndividualsModule {}
