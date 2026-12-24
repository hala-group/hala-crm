import { Module } from '@nestjs/common';
import { PersistenceModule } from '../persistence.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CompaniesController } from './companies.controller.js';
import { CompaniesService } from './companies.service.js';

@Module({ imports: [PersistenceModule, AuditModule], controllers: [CompaniesController], providers: [CompaniesService] })
export class CompaniesModule {}
