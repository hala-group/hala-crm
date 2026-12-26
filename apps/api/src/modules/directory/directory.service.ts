import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { type ConfigService } from '@nestjs/config';
import { accessibleBy } from '@casl/mongoose';
import { createHash } from 'node:crypto';
import { type HydratedDocument, type Model, Types } from 'mongoose';
import { COMPANY_PAGE_SIZE, type CompanyAssigneeView, type CompanyListQuery, defineAbilityFor, isFeatureEnabled, isPermission, subject,
  type FeatureFlags } from '@hala/shared';
import { type Principal } from '../../common/auth.types.js';
import { type AuditService } from '../audit/audit.service.js';
import { type AccountMemberRecord, type WhatsAppAccountRecord } from '../whatsapp-accounts/account.schema.js';
import { type RoleRecord } from '../roles/role.schema.js';
import { type UserRecord } from '../users/user.schema.js';
import { type DirectoryDefinition } from './directory.definition.js';
import { parseDirectoryPhone } from './directory-phone.js';
import { IMPORT_MAX_BYTES, parseImportFile, type ParsedSheet } from './directory-import-parser.js';
import { type DirectoryImportAction, type DirectoryImportBatchRecord, type DirectoryImportResultRecord, type DirectoryImportRowRecord,
  type DirectoryRecord, type DirectorySnapshotRecord, type DirectoryValues } from './directory.schema.js';

export type DirectoryPrincipal = Pick<Principal, 'id' | 'tenantId' | 'ability'>;
type DirectoryDocument = DirectoryRecord & { _id: Types.ObjectId };
type BatchDocument = HydratedDocument<DirectoryImportBatchRecord> & { _id: Types.ObjectId };
type CandidateMap = Map<string, DirectoryDocument[]>;
type ImportValues = DirectoryValues & Pick<DirectoryImportRowRecord,
  'normalizedName' | 'normalizedCountry' | 'normalizedWhatsApp' | 'normalizedEmail'>;

export interface DirectorySelection { accountId: string; ids?: string[]; filter?: Pick<CompanyListQuery, 'q' | 'country' | 'owner'> }
export interface DirectoryImportDecisions {
  decisions: Array<{ rowNumber: number; action: DirectoryImportAction; matchId?: string }>;
  assignment: { ownerUserIds: string[]; country?: string };
}
export interface DirectoryRecordView extends DirectoryValues {
  _id: string; accountId: string; ownerUserId?: string; ownerName?: string; sourceName?: string;
  canStartChat: boolean; createdAt: string; updatedAt: string;
}
export interface DirectoryListView { items: DirectoryRecordView[]; total: number; page: number; pageSize: number; countries: string[] }
interface DirectoryCandidateView {
  company?: DirectoryRecordView; individual?: DirectoryRecordView;
  differences: Array<{ field: string; current?: string; imported?: string }>;
}
export interface DirectoryImportRowView extends DirectoryValues {
  rowNumber: number; status: DirectoryImportRowRecord['status']; reason?: string; duplicateRowNumber?: number; candidates: DirectoryCandidateView[];
}
export interface DirectoryImportPreviewView {
  batchId: string; accountId: string; fingerprint: string; status: DirectoryImportBatchRecord['status']; headers: string[];
  counts: { total: number; new: number; duplicate: number; ambiguous: number; invalid: number };
  rows: DirectoryImportRowView[]; committedAt?: string; result?: DirectoryImportResultRecord;
}
export interface ImportHeaderPreview { headers: string[]; sampleRows: Array<{ rowNumber: number; cells: string[] }> }

function normalizedText(value: string): string { return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en'); }
const MAX_BULK = 5000;
function emailIsValid(value: string): boolean { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }
function valueAt(cells: string[], index: number | undefined): string | undefined {
  if (index === undefined) return undefined;
  const value = cells[index]?.trim();
  return value || undefined;
}

/** The import, assignment and deletion rules shared by the companies and individuals directories. */
export abstract class DirectoryService {
  protected constructor(
    private readonly records: Model<DirectoryRecord>,
    private readonly batches: Model<DirectoryImportBatchRecord>,
    private readonly accounts: Model<WhatsAppAccountRecord>,
    private readonly members: Model<AccountMemberRecord>,
    private readonly users: Model<UserRecord>,
    private readonly roles: Model<RoleRecord>,
    private readonly audit: AuditService,
    private readonly config: ConfigService
  ) {}

  protected abstract get directory(): DirectoryDefinition;

  private values(source: DirectoryValues): DirectoryValues {
    return Object.fromEntries(this.directory.fields.map(({ key }) => [key, source[key]])) as DirectoryValues;
  }

  private recordView(record: DirectoryDocument): DirectoryRecordView {
    return { _id: record._id.toString(), accountId: record.accountId.toString(), ...this.values(record),
      ownerUserId: record.ownerUserId?.toString(), ownerName: record.ownerName,
      sourceName: record.sourceName, canStartChat: Boolean(record.normalizedWhatsApp),
      createdAt: record.createdAt.toISOString(), updatedAt: record.updatedAt.toISOString() };
  }

  private candidateView(candidate: DirectorySnapshotRecord, imported: DirectoryImportRowRecord, accountId: string): DirectoryCandidateView {
    const record: DirectoryRecordView = { _id: candidate[this.directory.idKey]!.toString(), accountId, ...this.values(candidate),
      canStartChat: false, createdAt: '', updatedAt: candidate.updatedAt.toISOString() };
    const differences = this.directory.fields.filter(({ key }) => imported[key] && candidate[key] !== imported[key])
      .map(({ key, label }) => ({ field: label, current: candidate[key], imported: imported[key] }));
    return { [this.directory.viewKey]: record, differences };
  }

  private featureEnabled(principal: DirectoryPrincipal): boolean {
    const flags = this.config.get<FeatureFlags>('FEATURE_FLAGS_JSON') ?? {};
    return isFeatureEnabled(flags, this.directory.feature, { tenantId: principal.tenantId, userId: principal.id });
  }

  capabilities(principal: DirectoryPrincipal): { enabled: boolean } { return { enabled: this.featureEnabled(principal) }; }

  private requireFeature(principal: DirectoryPrincipal): void {
    if (!this.featureEnabled(principal)) throw new NotFoundException(this.directory.text.disabled);
  }

  private async assertAccount(principal: DirectoryPrincipal, accountId: string, action: 'read' | 'import' | 'assign' | 'update' | 'delete'): Promise<void> {
    const recordSubject = { tenantId: principal.tenantId, accountId,
      ...(action === 'read' ? { ownerUserId: principal.id } : {}) };
    if (!principal.ability.can(action, subject(this.directory.subject, recordSubject))) {
      throw new ForbiddenException('لا تملك الصلاحية أو الوصول إلى رقم واتساب المحدد');
    }
    if (!principal.ability.can('read', subject('WhatsAppAccount', { tenantId: principal.tenantId, _id: accountId }))) {
      throw new ForbiddenException('رقم واتساب غير متاح لهذا المستخدم');
    }
    const account = await this.accounts.findOne({ $and: [{ _id: new Types.ObjectId(accountId) },
      accessibleBy(principal.ability, 'read').ofType('WhatsAppAccount')] }).select('_id').lean();
    if (!account) throw new NotFoundException('رقم واتساب غير موجود أو غير متاح');
  }

  private listFilter(principal: DirectoryPrincipal, input: Pick<CompanyListQuery, 'q' | 'country' | 'owner'>): Record<string, unknown> {
    const filter: Record<string, unknown> = {};
    if (input.country) filter['normalizedCountry'] = normalizedText(input.country);
    if (input.owner === 'me') filter['ownerUserId'] = new Types.ObjectId(principal.id);
    if (input.owner === 'unassigned') filter['ownerUserId'] = null;
    if (input.q) {
      const pattern = new RegExp(input.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter['$or'] = [{ [this.directory.nameKey]: pattern }, { whatsapp: pattern }, { normalizedWhatsApp: pattern }, { email: pattern },
        { [this.directory.detailKey]: pattern }];
    }
    return filter;
  }

  protected async listRecords(principal: DirectoryPrincipal, input: CompanyListQuery): Promise<DirectoryListView> {
    this.requireFeature(principal);
    await this.assertAccount(principal, input.accountId, 'read');
    const scope = { $and: [accessibleBy(principal.ability, 'read').ofType(this.directory.subject), { accountId: new Types.ObjectId(input.accountId) }] };
    const filter = { $and: [scope, this.listFilter(principal, input)] };
    const [rows, total, countries] = await Promise.all([
      this.records.find(filter).sort({ updatedAt: -1, _id: -1 })
        .skip((input.page - 1) * COMPANY_PAGE_SIZE).limit(COMPANY_PAGE_SIZE).lean(),
      this.records.countDocuments(filter),
      this.records.distinct('country', scope)
    ]);
    const uniqueCountries = [...new Map((countries as string[]).map(country => [normalizedText(country), country])).values()];
    return { items: rows.map(row => this.recordView(row as DirectoryDocument)), total, page: input.page, pageSize: COMPANY_PAGE_SIZE,
      countries: uniqueCountries.sort((a, b) => a.localeCompare(b, 'ar')) };
  }

  protected async assignRecords(principal: DirectoryPrincipal, input: DirectorySelection & { ownerUserIds: string[] }): Promise<{ assigned: number }> {
    this.requireFeature(principal);
    await this.assertAccount(principal, input.accountId, 'assign');
    const owners: CompanyAssigneeView[] = [];
    for (const id of input.ownerUserIds) owners.push(await this.resolveOwner(principal, input.accountId, id));
    const scope = [accessibleBy(principal.ability, 'assign').ofType(this.directory.subject), { accountId: new Types.ObjectId(input.accountId) }];
    const selection = input.ids ? { _id: { $in: input.ids.map(id => new Types.ObjectId(id)) } }
      : this.listFilter(principal, input.filter ?? {});
    const rows = await this.records.find({ $and: [...scope, selection] }).select('_id country').sort({ updatedAt: -1, _id: -1 })
      .limit(MAX_BULK + 1).lean();
    if (rows.length > MAX_BULK) throw new BadRequestException(this.directory.text.bulkLimit);
    if (!rows.length || (input.ids && rows.length !== input.ids.length)) {
      throw new NotFoundException(this.directory.text.selectionMissing);
    }
    if (!owners.length) {
      await this.records.updateMany({ $and: [...scope, { _id: { $in: rows.map(row => row._id) } }] },
        { $unset: { ownerUserId: '', ownerName: '' } });
    }
    for (const [index, owner] of owners.entries()) {
      const ids = rows.filter((_row, position) => position % owners.length === index).map(row => row._id);
      if (ids.length) await this.records.updateMany({ $and: [...scope, { _id: { $in: ids } }] },
        { $set: { ownerUserId: new Types.ObjectId(owner._id), ownerName: owner.name } });
    }
    await this.audit.record(principal.id, `${this.directory.auditPrefix}.${owners.length ? 'assign' : 'unassign'}`, 'WhatsAppAccount', input.accountId, {
      accountId: input.accountId, count: rows.length, assignedToUserIds: owners.map(owner => owner._id),
      countries: [...new Set(rows.flatMap(row => row.country ? [row.country] : []))].slice(0, 50)
    });
    return { assigned: rows.length };
  }

  /** Removes directory records only; contacts and conversations are separate and stay. */
  protected async removeRecords(principal: DirectoryPrincipal, input: DirectorySelection & { expectedCount: number }): Promise<{ deleted: number }> {
    this.requireFeature(principal);
    await this.assertAccount(principal, input.accountId, 'read');
    await this.assertAccount(principal, input.accountId, 'delete');
    const scope = [accessibleBy(principal.ability, 'read').ofType(this.directory.subject), accessibleBy(principal.ability, 'delete').ofType(this.directory.subject),
      { accountId: new Types.ObjectId(input.accountId) }];
    const selection = input.ids ? { _id: { $in: input.ids.map(id => new Types.ObjectId(id)) } }
      : this.listFilter(principal, input.filter ?? {});
    const rows = await this.records.find({ $and: [...scope, selection] }).select(`_id ${this.directory.nameKey}`).limit(MAX_BULK + 1).lean();
    if (rows.length > MAX_BULK) throw new BadRequestException(this.directory.text.bulkLimit);
    if (rows.length !== input.expectedCount) throw new ConflictException(this.directory.text.listChanged);
    const { deletedCount } = await this.records.deleteMany({ $and: [...scope, { _id: { $in: rows.map(row => row._id) } }] });
    await this.audit.record(principal.id, `${this.directory.auditPrefix}.delete`, 'WhatsAppAccount', input.accountId, {
      accountId: input.accountId, count: deletedCount, [this.directory.auditNamesKey]: rows.slice(0, 50).map(row => row[this.directory.nameKey])
    });
    return { deleted: deletedCount };
  }

  async assignees(principal: DirectoryPrincipal, accountId: string): Promise<CompanyAssigneeView[]> {
    this.requireFeature(principal);
    await this.assertAccount(principal, accountId, 'assign');
    const possible = await this.users.find({ $and: [accessibleBy(principal.ability, 'read').ofType('User'), { status: 'active' }] })
      .select('_id name roleId').sort({ name: 1 }).limit(1000).lean();
    const userIds = possible.map(user => user._id);
    const [roles, memberships] = await Promise.all([
      this.roles.find({ _id: { $in: [...new Set(possible.map(user => user.roleId.toString()))].map(id => new Types.ObjectId(id)) } }).lean(),
      this.members.find({ accountId: new Types.ObjectId(accountId), userId: { $in: userIds } }).lean()
    ]);
    const roleMap = new Map(roles.map(role => [role._id.toString(), role]));
    const members = new Set(memberships.map(member => member.userId.toString()));
    return possible.filter(user => {
      const role = roleMap.get(user.roleId.toString());
      return Boolean(role && members.has(user._id.toString()) &&
        this.directory.readPermissions.some(permission => role.permissions.includes(permission)) &&
        principal.ability.can('read', subject('WhatsAppAccount', { tenantId: principal.tenantId, _id: accountId })));
    }).map(user => ({ _id: user._id.toString(), name: user.name }));
  }

  protected async previewImport(principal: DirectoryPrincipal, accountId: string, sourceName: string, file: Buffer,
    mapping?: Record<string, number>): Promise<DirectoryImportPreviewView | ImportHeaderPreview> {
    this.requireFeature(principal);
    if (file.length > IMPORT_MAX_BYTES) throw new BadRequestException('الحد الأقصى لحجم الملف 5 ميغابايت');
    await this.assertAccount(principal, accountId, 'import');
    const parsed = await parseImportFile(sourceName, file);
    if (!mapping) return { headers: parsed.headers, sampleRows: parsed.rows.slice(0, 10) };
    for (const field of this.directory.fields.filter(item => item.missing)) {
      const header = parsed.headers[mapping[field.key]!];
      if (!header || header.startsWith('عمود ')) throw new BadRequestException(`عمود ${field.label} مطلوب`);
    }
    const fingerprint = createHash('sha256').update(accountId).update('\0').update(JSON.stringify(mapping)).update('\0').update(file).digest('hex');
    let existing = await this.batches.findOne({ $and: [accessibleBy(principal.ability, 'import').ofType(this.directory.batchSubject),
      { accountId: new Types.ObjectId(accountId), fingerprint }] });
    if (existing?.status === 'committed' && await this.lostRecords(principal, existing as BatchDocument)) {
      // Some of its records were deleted or re-imported since, so the same file may be reviewed again as a new batch.
      existing.fingerprint = `${fingerprint}:${existing._id.toString()}`;
      await existing.save();
      existing = null;
    }
    if (existing && existing.status !== 'preview') return this.previewView(existing as BatchDocument);
    const rows = await this.matchRows(principal, accountId, parsed, mapping);
    let batch: BatchDocument;
    if (existing) {
      existing.sourceName = sourceName.slice(0, 255);
      existing.headers = parsed.headers;
      existing.mapping = mapping;
      existing.rows = rows;
      await existing.save();
      batch = existing as BatchDocument;
    } else {
      try {
      batch = await this.batches.create({ tenantId: new Types.ObjectId(principal.tenantId), accountId: new Types.ObjectId(accountId),
          fingerprint, sourceName: sourceName.slice(0, 255), createdByUserId: new Types.ObjectId(principal.id),
          headers: parsed.headers, mapping, status: 'preview', rows }) as BatchDocument;
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        const concurrent = await this.batches.findOne({ $and: [accessibleBy(principal.ability, 'import').ofType(this.directory.batchSubject),
          { accountId: new Types.ObjectId(accountId), fingerprint }] });
        if (!concurrent) throw error;
        return this.previewView(concurrent as BatchDocument);
      }
    }
    return this.previewView(batch);
  }

  private async lostRecords(principal: DirectoryPrincipal, batch: BatchDocument): Promise<boolean> {
    const present = await this.records.countDocuments({ $and: [accessibleBy(principal.ability, 'import').ofType(this.directory.subject),
      { accountId: batch.accountId, importBatchId: batch._id }] });
    return present < (batch.result?.created ?? 0) + (batch.result?.updated ?? 0);
  }

  private async matchRows(principal: DirectoryPrincipal, accountId: string, parsed: ParsedSheet,
    mapping: Record<string, number>): Promise<DirectoryImportRowRecord[]> {
    const mapped = parsed.rows.map(({ rowNumber, cells }): DirectoryImportRowRecord => {
      const values = Object.fromEntries(this.directory.fields.map(({ key }) => [key, valueAt(cells, mapping[key])])) as DirectoryValues;
      const { country, whatsapp, email } = values;
      const name = values[this.directory.nameKey];
      const phone = whatsapp ? parseDirectoryPhone(whatsapp) : undefined;
      const invalidReasons = this.directory.fields.flatMap(({ key, missing }) => missing && !values[key] ? [missing] : []);
      if (this.directory.missingContact && !whatsapp && !email) invalidReasons.push(this.directory.missingContact);
      if (phone && 'reason' in phone) invalidReasons.push(phone.reason);
      if (email && !emailIsValid(email)) invalidReasons.push('البريد الإلكتروني غير صالح');
      for (const { key, label, max } of this.directory.fields) {
        if ((values[key]?.length ?? 0) > max) invalidReasons.push(`${label} يتجاوز ${max} حرفًا`);
      }
      return { rowNumber, ...values, normalizedName: name ? normalizedText(name) : undefined,
        normalizedCountry: country ? normalizedText(country) : undefined,
        normalizedWhatsApp: phone && 'phone' in phone ? phone.phone : undefined,
        normalizedEmail: email?.toLocaleLowerCase('en'), status: invalidReasons.length ? 'invalid' : 'new',
        reason: invalidReasons.length ? invalidReasons.join('، ') : undefined, candidates: [] };
    });

    const nameKeyOf = (item: Pick<DirectoryRecord, 'normalizedName' | 'normalizedCountry'>): string | undefined =>
      this.directory.matchByNameAndCountry && item.normalizedName && item.normalizedCountry
        ? `${item.normalizedName}:${item.normalizedCountry}` : undefined;
    const priorRows = new Map<string, number>();
    for (const row of mapped) {
      if (row.status === 'invalid') continue;
      const keys = [row.normalizedWhatsApp && `phone:${row.normalizedWhatsApp}`, row.normalizedEmail && `email:${row.normalizedEmail}`,
        nameKeyOf(row) && `name:${nameKeyOf(row)}`].filter((key): key is string => Boolean(key));
      const duplicateKey = keys.find(key => priorRows.has(key));
      if (duplicateKey) {
        row.status = 'duplicate'; row.reason = `مكرر داخل الملف مع الصف ${priorRows.get(duplicateKey)}`;
        row.duplicateRowNumber = priorRows.get(duplicateKey);
      } else for (const key of keys) priorRows.set(key, row.rowNumber);
    }

    const active = mapped.filter(row => row.status === 'new');
    if (!active.length) return mapped;
    const filter: Record<string, unknown>[] = [];
    const phoneKeys = [...new Set(active.flatMap(row => row.normalizedWhatsApp ? [row.normalizedWhatsApp] : []))];
    const emailKeys = [...new Set(active.flatMap(row => row.normalizedEmail ? [row.normalizedEmail] : []))];
    const nameKeys = [...new Set(active.flatMap(row => row.normalizedName ? [row.normalizedName] : []))];
    const countryKeys = [...new Set(active.flatMap(row => row.normalizedCountry ? [row.normalizedCountry] : []))];
    if (phoneKeys.length) filter.push({ normalizedWhatsApp: { $in: phoneKeys } });
    if (emailKeys.length) filter.push({ normalizedEmail: { $in: emailKeys } });
    if (this.directory.matchByNameAndCountry && nameKeys.length && countryKeys.length) filter.push({ normalizedName: { $in: nameKeys }, normalizedCountry: { $in: countryKeys } });
    const candidates = await this.records.find({ $and: [accessibleBy(principal.ability, 'import').ofType(this.directory.subject),
      { accountId: new Types.ObjectId(accountId), $or: filter }] }).sort({ updatedAt: -1, _id: 1 }).limit(3000).lean();
    const phoneMap: CandidateMap = new Map(); const emailMap: CandidateMap = new Map(); const nameMap: CandidateMap = new Map();
    for (const item of candidates as DirectoryDocument[]) {
      const add = (map: CandidateMap, key: string | undefined) => {
        if (!key) return;
        const values = map.get(key) ?? []; values.push(item); map.set(key, values);
      };
      add(phoneMap, item.normalizedWhatsApp); add(emailMap, item.normalizedEmail);
      add(nameMap, nameKeyOf(item));
    }
    for (const row of active) {
      const found = (row.normalizedWhatsApp && phoneMap.get(row.normalizedWhatsApp)) ||
        (row.normalizedEmail && emailMap.get(row.normalizedEmail)) ||
        nameMap.get(nameKeyOf(row) ?? '') || [];
      const unique = [...new Map(found.map(item => [item._id.toString(), item])).values()];
      if (unique.length) {
        row.status = unique.length > 1 ? 'ambiguous' : 'duplicate';
        row.reason = unique.length > 10 ? 'توجد سجلات مطابقة كثيرة؛ عُرضت أحدث 10 سجلات للمراجعة أو تجاهل الصف' :
          unique.length > 1 ? this.directory.text.ambiguous : this.directory.text.duplicate;
        row.candidates = unique.slice(0, 10).map(item => ({ [this.directory.idKey]: item._id, updatedAt: item.updatedAt, ...this.values(item) }));
      }
    }
    return mapped;
  }

  private previewView(batch: BatchDocument): DirectoryImportPreviewView {
    const rows: DirectoryImportRowView[] = batch.rows.map(row => ({ rowNumber: row.rowNumber, ...this.values(row),
      status: row.status, reason: row.reason, duplicateRowNumber: row.duplicateRowNumber,
      candidates: row.candidates.map(candidate => this.candidateView(candidate, row, batch.accountId.toString())) }));
    const counts = rows.reduce((result, row) => ({ ...result, total: result.total + 1, [row.status]: result[row.status] + 1 }),
      { total: 0, new: 0, duplicate: 0, ambiguous: 0, invalid: 0 });
    return { batchId: batch._id.toString(), accountId: batch.accountId.toString(), fingerprint: batch.fingerprint,
      status: batch.status, headers: batch.headers, counts, rows,
      committedAt: batch.committedAt?.toISOString(), result: batch.result };
  }

  protected async commitImport(principal: DirectoryPrincipal, batchId: string, input: DirectoryImportDecisions): Promise<DirectoryImportPreviewView> {
    this.requireFeature(principal);
    const batch = await this.batches.findOne({ $and: [accessibleBy(principal.ability, 'import').ofType(this.directory.batchSubject),
      { _id: new Types.ObjectId(batchId) }] });
    if (!batch) throw new NotFoundException('دفعة الاستيراد غير موجودة');
    await this.assertAccount(principal, batch.accountId.toString(), 'import');
    await this.assertAccount(principal, batch.accountId.toString(), 'assign');
    if (batch.status === 'committed') return this.previewView(batch as BatchDocument);
    if (input.decisions.some(row => row.action === 'update') || batch.rows.some(row => row.action === 'update')) {
      await this.assertAccount(principal, batch.accountId.toString(), 'update');
    }
    if (batch.status === 'preview') await this.prepareCommit(principal, batch as BatchDocument, input);
    else await this.reconcileProcessingBatch(principal, batch as BatchDocument, input);
    return this.processBatch(principal, batch as BatchDocument);
  }

  private async resolveOwner(principal: DirectoryPrincipal, accountId: string, ownerId: string): Promise<CompanyAssigneeView> {
    const user = await this.users.findOne({ $and: [accessibleBy(principal.ability, 'read').ofType('User'),
      { _id: new Types.ObjectId(ownerId), status: 'active' }] }).select('_id name roleId').lean();
    if (!user) throw new BadRequestException('أحد الموظفين المحددين غير نشط أو غير متاح');
    const [role, membership] = await Promise.all([
      this.roles.findById(user.roleId).lean(),
      this.members.findOne({ accountId: new Types.ObjectId(accountId), userId: user._id }).lean()
    ]);
    if (!role || !membership || !this.directory.readPermissions.some(permission => role.permissions.includes(permission))) {
      throw new ForbiddenException(this.directory.text.ownerNotAllowed);
    }
    const ability = defineAbilityFor({ id: user._id.toString(), tenantId: principal.tenantId },
      { permissions: role.permissions.filter(isPermission) },
      [{ accountId: membership.accountId.toString(), level: membership.level }]);
    if (!ability.can('read', subject('WhatsAppAccount', { tenantId: principal.tenantId, _id: accountId }))) {
      throw new ForbiddenException('الموظف المحدد لا يملك وصولًا حاليًا إلى رقم واتساب');
    }
    return { _id: user._id.toString(), name: user.name };
  }

  private async prepareCommit(principal: DirectoryPrincipal, batch: BatchDocument, input: DirectoryImportDecisions): Promise<void> {
    const { idKey, matchKey } = this.directory;
    const decisionMap = new Map(input.decisions.map(decision => [decision.rowNumber, decision]));
    const rowNumbers = new Set(batch.rows.map(row => row.rowNumber));
    if (decisionMap.size !== rowNumbers.size || [...decisionMap.keys()].some(rowNumber => !rowNumbers.has(rowNumber))) {
      throw new BadRequestException('يجب إرسال قرار واضح لكل صف في المعاينة');
    }
    const accountId = batch.accountId.toString();
    const owners = new Map<string, CompanyAssigneeView>();
    for (const id of input.assignment.ownerUserIds) owners.set(id, await this.resolveOwner(principal, accountId, id));
    const selectedCountry = input.assignment.country ? normalizedText(input.assignment.country) : undefined;
    let roundRobin = 0;
    const selectedMatches = new Set<string>();
    for (const row of batch.rows) {
      const decision = decisionMap.get(row.rowNumber)!;
      if (row.status === 'invalid' && decision.action !== 'ignore') throw new BadRequestException(`الصف ${row.rowNumber} غير صالح ولا يمكن استيراده`);
      if (row.status === 'new' && decision.action === 'update') throw new BadRequestException(`الصف ${row.rowNumber} جديد ولا يملك سجلًا للتحديث`);
      if (decision.action === 'update') {
        const match = row.candidates.find(candidate => candidate[idKey]!.toString() === decision.matchId);
        if (!match) throw new BadRequestException(`الصف ${row.rowNumber} يحتاج اختيار سجل مطابق ظاهر في المعاينة`);
        if (selectedMatches.has(match[idKey]!.toString())) throw new BadRequestException(this.directory.text.repeatedMatch);
        selectedMatches.add(match[idKey]!.toString());
        row[matchKey] = match[idKey]!;
      } else row[matchKey] = undefined;
      row.action = decision.action;
      const shouldAssign = decision.action !== 'ignore' && (!selectedCountry || row.normalizedCountry === selectedCountry);
      if (shouldAssign) {
        const owner = owners.get(input.assignment.ownerUserIds[roundRobin % input.assignment.ownerUserIds.length]!);
        if (owner) { row.ownerUserId = new Types.ObjectId(owner._id); row.ownerName = owner.name; roundRobin++; }
      } else if (decision.action === 'create') {
        row.ownerUserId = undefined; row.ownerName = undefined;
      }
    }
    batch.status = 'processing';
    await batch.save();
    await this.audit.record(principal.id, `${this.directory.auditPrefix}.import.start`, this.directory.batchSubject, batch._id.toString(), {
      accountId, fingerprint: batch.fingerprint, rowCount: batch.rows.length,
      decisions: { create: batch.rows.filter(row => row.action === 'create').length,
        update: batch.rows.filter(row => row.action === 'update').length,
        ignore: batch.rows.filter(row => row.action === 'ignore').length },
      assignedToUserIds: [...new Set(batch.rows.flatMap(row => row.ownerUserId ? [row.ownerUserId.toString()] : []))],
      assignedCountries: [...new Set(batch.rows.flatMap(row => row.ownerUserId && row.country ? [row.country] : []))]
    });
  }

  private async reconcileProcessingBatch(principal: DirectoryPrincipal, batch: BatchDocument, input: DirectoryImportDecisions): Promise<void> {
    const { matchKey } = this.directory;
    const decisionMap = new Map(input.decisions.map(decision => [decision.rowNumber, decision]));
    if (decisionMap.size !== batch.rows.length || batch.rows.some(row => !decisionMap.has(row.rowNumber))) {
      throw new BadRequestException('يجب إعادة إرسال كل قرارات الصفوف عند استكمال الدفعة');
    }
    const touched = await this.records.find({ $and: [accessibleBy(principal.ability, 'import').ofType(this.directory.subject),
      { accountId: batch.accountId, importBatchId: batch._id, importRowNumber: { $in: batch.rows.map(row => row.rowNumber) } }] })
      .select('importRowNumber').lean();
    const completedRows = new Set(touched.map(record => record.importRowNumber));
    const ignoredRows: number[] = [];
    for (const row of batch.rows) {
      const decision = decisionMap.get(row.rowNumber)!;
      if (completedRows.has(row.rowNumber)) {
        if (decision.action !== row.action || decision.matchId !== row[matchKey]?.toString()) {
          throw new BadRequestException(`لا يمكن تغيير قرار الصف ${row.rowNumber} بعد حفظه`);
        }
        continue;
      }
      if (decision.action === row.action && decision.matchId === row[matchKey]?.toString()) continue;
      if (decision.action !== 'ignore' || row.action === 'ignore') {
        throw new BadRequestException(`يمكن استكمال الدفعة بتجاهل الصفوف غير المحفوظة فقط؛ الصف ${row.rowNumber} لم يتغير`);
      }
      row.action = 'ignore'; row[matchKey] = undefined; row.ownerUserId = undefined; row.ownerName = undefined;
      ignoredRows.push(row.rowNumber);
    }
    if (ignoredRows.length) {
      await batch.save();
      await this.audit.record(principal.id, `${this.directory.auditPrefix}.import.adjust`, this.directory.batchSubject, batch._id.toString(), {
        accountId: batch.accountId.toString(), ignoredRows
      });
    }
  }

  private async processBatch(principal: DirectoryPrincipal, batch: BatchDocument): Promise<DirectoryImportPreviewView> {
    const { idKey, matchKey } = this.directory;
    const alreadyWritten = await this.records.find({ $and: [accessibleBy(principal.ability, 'import').ofType(this.directory.subject),
      { accountId: batch.accountId, importBatchId: batch._id }] }).select('importRowNumber').lean();
    const completedRows = new Set(alreadyWritten.map(record => record.importRowNumber));
    const selectedOwners = [...new Set(batch.rows.flatMap(row => row.ownerUserId && !completedRows.has(row.rowNumber)
      ? [row.ownerUserId.toString()] : []))];
    for (const ownerId of selectedOwners) await this.resolveOwner(principal, batch.accountId.toString(), ownerId);
    for (const row of batch.rows) {
      if (row.action === 'ignore' || !row.action) continue;
      if (row.action === 'create') {
        const value = this.recordValues(row);
        try {
          // The unique tenant/account/batch/row index makes concurrent retries idempotent.
          await this.records.create({
            ...value, tenantId: batch.tenantId, accountId: batch.accountId, importBatchId: batch._id,
            sourceName: batch.sourceName, importRowNumber: row.rowNumber, ownerUserId: row.ownerUserId, ownerName: row.ownerName
          });
        } catch (error) {
          if ((error as { code?: number }).code !== 11000) throw error;
          const existing = await this.records.findOne({ $and: [accessibleBy(principal.ability, 'import').ofType(this.directory.subject),
            { accountId: batch.accountId, importBatchId: batch._id, importRowNumber: row.rowNumber }] });
          if (!existing) throw new ConflictException(`تعذرت متابعة الصف ${row.rowNumber} بسبب تعارض متزامن`);
        }
        continue;
      }
      const candidate = row.candidates.find(item => item[idKey]!.equals(row[matchKey]!));
      if (!candidate) throw new ConflictException(`معاينة الصف ${row.rowNumber} لم تعد صالحة؛ أعد رفع الملف لمعاينة التغييرات`);
      const current = await this.records.findOne({ $and: [accessibleBy(principal.ability, 'update').ofType(this.directory.subject),
        { _id: candidate[idKey], accountId: batch.accountId }] });
      if (current?.importBatchId.equals(batch._id) && current.importRowNumber === row.rowNumber) continue;
      if (!current || current.updatedAt.getTime() !== candidate.updatedAt.getTime()) {
        throw new ConflictException({ message: `تغير السجل المطابق للصف ${row.rowNumber} بعد المعاينة؛ غيّر قرار هذا الصف إلى «تجاهل» ثم استكمل الدفعة`,
          batchStatus: 'processing', rowNumber: row.rowNumber });
      }
      const values = this.recordValues(row);
      for (const [key, value] of Object.entries(values)) {
        if (value !== undefined) current.set(key, value);
      }
      if (row.ownerUserId) { current.ownerUserId = row.ownerUserId; current.ownerName = row.ownerName; }
      current.importBatchId = batch._id;
      current.sourceName = batch.sourceName;
      current.importRowNumber = row.rowNumber;
      await current.save();
    }
    const createdRows = batch.rows.filter(row => row.action === 'create');
    const updatedRows = batch.rows.filter(row => row.action === 'update' && row[matchKey]);
    const countImported = async (rows: DirectoryImportRowRecord[], type: 'created' | 'updated'): Promise<number> => {
      if (!rows.length) return 0;
      const markerFilters = rows.map(row => type === 'created'
        ? { importBatchId: batch._id, importRowNumber: row.rowNumber }
        : { _id: row[matchKey], importBatchId: batch._id, importRowNumber: row.rowNumber });
      return this.records.countDocuments({ $and: [accessibleBy(principal.ability, 'import').ofType(this.directory.subject),
        { accountId: batch.accountId, $or: markerFilters }] });
    };
    const [created, updated] = await Promise.all([countImported(createdRows, 'created'), countImported(updatedRows, 'updated')]);
    const result = { created, updated, ignored: batch.rows.length - createdRows.length - updatedRows.length,
      assigned: batch.rows.filter(row => row.action !== 'ignore' && Boolean(row.ownerUserId)).length };
    batch.status = 'committed'; batch.result = result; batch.committedAt = new Date();
    await batch.save();
    await this.audit.record(principal.id, `${this.directory.auditPrefix}.import.commit`, this.directory.batchSubject, batch._id.toString(), {
      accountId: batch.accountId.toString(), fingerprint: batch.fingerprint, ...result
    });
    return this.previewView(batch);
  }

  private recordValues(row: DirectoryImportRowRecord): ImportValues {
    return { ...this.values(row), normalizedName: row.normalizedName, normalizedCountry: row.normalizedCountry,
      normalizedWhatsApp: row.normalizedWhatsApp, normalizedEmail: row.normalizedEmail };
  }
}
