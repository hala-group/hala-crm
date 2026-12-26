import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { type Model } from 'mongoose';
import { individualAssignSchema, individualDeleteSchema, individualImportCommitSchema, individualImportMappingSchema, individualListQuerySchema,
  type IndividualImportPreviewView, type IndividualListView } from '@hala/shared';
import { AuditService } from '../audit/audit.service.js';
import { type DirectoryDefinition } from '../directory/directory.definition.js';
import { type DirectoryImportBatchRecord, type DirectoryRecord } from '../directory/directory.schema.js';
import { type DirectoryPrincipal, DirectoryService, type ImportHeaderPreview } from '../directory/directory.service.js';
import { type RoleRecord } from '../roles/role.schema.js';
import { type UserRecord } from '../users/user.schema.js';
import { type AccountMemberRecord, type WhatsAppAccountRecord } from '../whatsapp-accounts/account.schema.js';
import { INDIVIDUAL_DIRECTORY } from './individual.directory.js';

@Injectable()
export class IndividualsService extends DirectoryService {
  constructor(
    @InjectModel('Individual') individuals: Model<DirectoryRecord>,
    @InjectModel('IndividualImportBatch') batches: Model<DirectoryImportBatchRecord>,
    @InjectModel('WhatsAppAccount') accounts: Model<WhatsAppAccountRecord>,
    @InjectModel('AccountMember') members: Model<AccountMemberRecord>,
    @InjectModel('User') users: Model<UserRecord>,
    @InjectModel('Role') roles: Model<RoleRecord>,
    @Inject(AuditService) audit: AuditService,
    @Inject(ConfigService) config: ConfigService
  ) { super(individuals, batches, accounts, members, users, roles, audit, config); }

  protected get directory(): DirectoryDefinition { return INDIVIDUAL_DIRECTORY; }

  async list(principal: DirectoryPrincipal, raw: unknown): Promise<IndividualListView> {
    return await this.listRecords(principal, individualListQuerySchema.parse(raw)) as IndividualListView;
  }

  assign(principal: DirectoryPrincipal, raw: unknown): Promise<{ assigned: number }> {
    const { individualIds: ids, ...input } = individualAssignSchema.parse(raw);
    return this.assignRecords(principal, { ...input, ids });
  }

  remove(principal: DirectoryPrincipal, raw: unknown): Promise<{ deleted: number }> {
    const { individualIds: ids, ...input } = individualDeleteSchema.parse(raw);
    return this.removeRecords(principal, { ...input, ids });
  }

  async preview(principal: DirectoryPrincipal, accountId: string, sourceName: string, file: Buffer,
    mapping?: unknown): Promise<IndividualImportPreviewView | ImportHeaderPreview> {
    return await this.previewImport(principal, accountId, sourceName, file,
      mapping ? individualImportMappingSchema.parse(mapping) : undefined) as IndividualImportPreviewView | ImportHeaderPreview;
  }

  async commit(principal: DirectoryPrincipal, batchId: string, raw: unknown): Promise<IndividualImportPreviewView> {
    const { decisions, assignment } = individualImportCommitSchema.parse(raw);
    return await this.commitImport(principal, batchId, { assignment,
      decisions: decisions.map(({ matchIndividualId: matchId, ...decision }) => ({ ...decision, matchId })) }) as IndividualImportPreviewView;
  }
}
