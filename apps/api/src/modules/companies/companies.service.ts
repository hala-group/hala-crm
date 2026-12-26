import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { type Model } from 'mongoose';
import { companyAssignSchema, companyDeleteSchema, companyImportCommitSchema, companyImportMappingSchema, companyListQuerySchema,
  type CompanyImportPreviewView, type CompanyListView } from '@hala/shared';
import { AuditService } from '../audit/audit.service.js';
import { type DirectoryDefinition } from '../directory/directory.definition.js';
import { type DirectoryImportBatchRecord, type DirectoryRecord } from '../directory/directory.schema.js';
import { type DirectoryPrincipal, DirectoryService, type ImportHeaderPreview } from '../directory/directory.service.js';
import { type RoleRecord } from '../roles/role.schema.js';
import { type UserRecord } from '../users/user.schema.js';
import { type AccountMemberRecord, type WhatsAppAccountRecord } from '../whatsapp-accounts/account.schema.js';
import { COMPANY_DIRECTORY } from './company.directory.js';

@Injectable()
export class CompaniesService extends DirectoryService {
  constructor(
    @InjectModel('Company') companies: Model<DirectoryRecord>,
    @InjectModel('CompanyImportBatch') batches: Model<DirectoryImportBatchRecord>,
    @InjectModel('WhatsAppAccount') accounts: Model<WhatsAppAccountRecord>,
    @InjectModel('AccountMember') members: Model<AccountMemberRecord>,
    @InjectModel('User') users: Model<UserRecord>,
    @InjectModel('Role') roles: Model<RoleRecord>,
    @Inject(AuditService) audit: AuditService,
    @Inject(ConfigService) config: ConfigService
  ) { super(companies, batches, accounts, members, users, roles, audit, config); }

  protected get directory(): DirectoryDefinition { return COMPANY_DIRECTORY; }

  async list(principal: DirectoryPrincipal, raw: unknown): Promise<CompanyListView> {
    return await this.listRecords(principal, companyListQuerySchema.parse(raw)) as CompanyListView;
  }

  assign(principal: DirectoryPrincipal, raw: unknown): Promise<{ assigned: number }> {
    const { companyIds: ids, ...input } = companyAssignSchema.parse(raw);
    return this.assignRecords(principal, { ...input, ids });
  }

  remove(principal: DirectoryPrincipal, raw: unknown): Promise<{ deleted: number }> {
    const { companyIds: ids, ...input } = companyDeleteSchema.parse(raw);
    return this.removeRecords(principal, { ...input, ids });
  }

  async preview(principal: DirectoryPrincipal, accountId: string, sourceName: string, file: Buffer,
    mapping?: unknown): Promise<CompanyImportPreviewView | ImportHeaderPreview> {
    return await this.previewImport(principal, accountId, sourceName, file,
      mapping ? companyImportMappingSchema.parse(mapping) : undefined) as CompanyImportPreviewView | ImportHeaderPreview;
  }

  async commit(principal: DirectoryPrincipal, batchId: string, raw: unknown): Promise<CompanyImportPreviewView> {
    const { decisions, assignment } = companyImportCommitSchema.parse(raw);
    return await this.commitImport(principal, batchId, { assignment,
      decisions: decisions.map(({ matchCompanyId: matchId, ...decision }) => ({ ...decision, matchId })) }) as CompanyImportPreviewView;
  }
}
