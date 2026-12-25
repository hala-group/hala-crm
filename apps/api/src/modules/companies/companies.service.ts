import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { accessibleBy } from '@casl/mongoose';
import { createHash } from 'node:crypto';
import { type HydratedDocument, type Model, Types } from 'mongoose';
import { COMPANY_PAGE_SIZE, companyAssignSchema, companyDeleteSchema, companyImportCommitSchema, companyImportMappingSchema, companyListQuerySchema,
  type CompanyAssigneeView, type CompanyListQuery, type CompanyListView,
  type CompanyImportCandidateView, type CompanyImportCommitInput, type CompanyImportPreviewView,
  type CompanyImportRowView, type CompanyView, defineAbilityFor, isFeatureEnabled, isPermission, subject, type FeatureFlags } from '@hala/shared';
import { type Principal } from '../../common/auth.types.js';
import { AuditService } from '../audit/audit.service.js';
import { type AccountMemberRecord, type WhatsAppAccountRecord } from '../whatsapp-accounts/account.schema.js';
import { type RoleRecord } from '../roles/role.schema.js';
import { type UserRecord } from '../users/user.schema.js';
import { parseCompanyPhone } from './company-phone.js';
import { COMPANY_IMPORT_MAX_BYTES, parseCompanyFile, type ParsedSheet } from './company-import-parser.js';
import { type CompanyImportBatchRecord, type CompanyImportRowRecord,
  type CompanyRecord, type CompanySnapshotRecord } from './company.schema.js';

type CompanyPrincipal = Pick<Principal, 'id' | 'tenantId' | 'ability'>;
type CompanyDocument = CompanyRecord & { _id: Types.ObjectId };
type BatchDocument = HydratedDocument<CompanyImportBatchRecord> & { _id: Types.ObjectId };
type CandidateMap = Map<string, CompanyDocument[]>;
type ImportValues = Pick<CompanyImportRowRecord,
  'companyName' | 'normalizedName' | 'country' | 'normalizedCountry' | 'sector' | 'whatsapp' | 'normalizedWhatsApp' | 'email' | 'normalizedEmail' | 'notes'>;

const importFields: Array<keyof ImportValues> = ['companyName', 'country', 'sector', 'whatsapp', 'email', 'notes'];
const displayField: Record<string, string> = {
  companyName: 'اسم الشركة', country: 'الدولة', sector: 'القطاع', whatsapp: 'واتساب', email: 'البريد', notes: 'ملاحظات'
};

function normalizedText(value: string): string { return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en'); }
const MAX_BULK = 5000;
function emailIsValid(value: string): boolean { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }
function valueAt(cells: string[], index: number | undefined): string | undefined {
  if (index === undefined) return undefined;
  const value = cells[index]?.trim();
  return value || undefined;
}
function companyView(record: CompanyDocument): CompanyView {
  return { _id: record._id.toString(), accountId: record.accountId.toString(), companyName: record.companyName,
    country: record.country, sector: record.sector, whatsapp: record.whatsapp, email: record.email, notes: record.notes,
    ownerUserId: record.ownerUserId?.toString(), ownerName: record.ownerName,
    sourceName: record.sourceName, canStartChat: Boolean(record.normalizedWhatsApp),
    createdAt: record.createdAt.toISOString(), updatedAt: record.updatedAt.toISOString() };
}
function snapshot(record: CompanyDocument): CompanySnapshotRecord {
  return { companyId: record._id, updatedAt: record.updatedAt, companyName: record.companyName, country: record.country,
    sector: record.sector, whatsapp: record.whatsapp, email: record.email, notes: record.notes };
}
function candidateView(candidate: CompanySnapshotRecord, imported: CompanyImportRowRecord, accountId: string): CompanyImportCandidateView {
  const company: CompanyView = { _id: candidate.companyId.toString(), accountId, companyName: candidate.companyName,
    country: candidate.country, sector: candidate.sector, whatsapp: candidate.whatsapp, email: candidate.email,
    notes: candidate.notes, canStartChat: false, createdAt: '', updatedAt: candidate.updatedAt.toISOString() };
  const current: Record<string, string | undefined> = { companyName: candidate.companyName, country: candidate.country,
    sector: candidate.sector, whatsapp: candidate.whatsapp, email: candidate.email, notes: candidate.notes };
  const next: Record<string, string | undefined> = { companyName: imported.companyName, country: imported.country,
    sector: imported.sector, whatsapp: imported.whatsapp, email: imported.email, notes: imported.notes };
  const differences = importFields.filter(field => next[field] && current[field] !== next[field])
    .map(field => ({ field: displayField[field]!, current: current[field], imported: next[field] }));
  return { company, differences };
}

@Injectable()
export class CompaniesService {
  constructor(
    @InjectModel('Company') private readonly companies: Model<CompanyRecord>,
    @InjectModel('CompanyImportBatch') private readonly batches: Model<CompanyImportBatchRecord>,
    @InjectModel('WhatsAppAccount') private readonly accounts: Model<WhatsAppAccountRecord>,
    @InjectModel('AccountMember') private readonly members: Model<AccountMemberRecord>,
    @InjectModel('User') private readonly users: Model<UserRecord>,
    @InjectModel('Role') private readonly roles: Model<RoleRecord>,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConfigService) private readonly config: ConfigService
  ) {}

  private featureEnabled(principal: CompanyPrincipal): boolean {
    const flags = this.config.get<FeatureFlags>('FEATURE_FLAGS_JSON') ?? {};
    return isFeatureEnabled(flags, 'companies-import', { tenantId: principal.tenantId, userId: principal.id });
  }

  capabilities(principal: CompanyPrincipal): { enabled: boolean } { return { enabled: this.featureEnabled(principal) }; }

  private requireFeature(principal: CompanyPrincipal): void {
    if (!this.featureEnabled(principal)) throw new NotFoundException('ميزة الشركات غير مفعلة لهذا المستخدم');
  }

  private async assertAccount(principal: CompanyPrincipal, accountId: string, action: 'read' | 'import' | 'assign' | 'update' | 'delete'): Promise<void> {
    const companySubject = { tenantId: principal.tenantId, accountId,
      ...(action === 'read' ? { ownerUserId: principal.id } : {}) };
    if (!principal.ability.can(action, subject('Company', companySubject))) {
      throw new ForbiddenException('لا تملك الصلاحية أو الوصول إلى رقم واتساب المحدد');
    }
    if (!principal.ability.can('read', subject('WhatsAppAccount', { tenantId: principal.tenantId, _id: accountId }))) {
      throw new ForbiddenException('رقم واتساب غير متاح لهذا المستخدم');
    }
    const account = await this.accounts.findOne({ $and: [{ _id: new Types.ObjectId(accountId) },
      accessibleBy(principal.ability, 'read').ofType('WhatsAppAccount')] }).select('_id').lean();
    if (!account) throw new NotFoundException('رقم واتساب غير موجود أو غير متاح');
  }

  private listFilter(principal: CompanyPrincipal, input: Pick<CompanyListQuery, 'q' | 'country' | 'owner'>): Record<string, unknown> {
    const filter: Record<string, unknown> = {};
    if (input.country) filter['normalizedCountry'] = normalizedText(input.country);
    if (input.owner === 'me') filter['ownerUserId'] = new Types.ObjectId(principal.id);
    if (input.owner === 'unassigned') filter['ownerUserId'] = null;
    if (input.q) {
      const pattern = new RegExp(input.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter['$or'] = [{ companyName: pattern }, { whatsapp: pattern }, { normalizedWhatsApp: pattern }, { email: pattern }, { sector: pattern }];
    }
    return filter;
  }

  async list(principal: CompanyPrincipal, raw: unknown): Promise<CompanyListView> {
    this.requireFeature(principal);
    const input = companyListQuerySchema.parse(raw);
    await this.assertAccount(principal, input.accountId, 'read');
    const scope = { $and: [accessibleBy(principal.ability, 'read').ofType('Company'), { accountId: new Types.ObjectId(input.accountId) }] };
    const filter = { $and: [scope, this.listFilter(principal, input)] };
    const [rows, total, countries] = await Promise.all([
      this.companies.find(filter).sort({ updatedAt: -1, _id: -1 })
        .skip((input.page - 1) * COMPANY_PAGE_SIZE).limit(COMPANY_PAGE_SIZE).lean(),
      this.companies.countDocuments(filter),
      this.companies.distinct('country', scope)
    ]);
    const uniqueCountries = [...new Map((countries as string[]).map(country => [normalizedText(country), country])).values()];
    return { items: rows.map(row => companyView(row as CompanyDocument)), total, page: input.page, pageSize: COMPANY_PAGE_SIZE,
      countries: uniqueCountries.sort((a, b) => a.localeCompare(b, 'ar')) };
  }

  async assign(principal: CompanyPrincipal, raw: unknown): Promise<{ assigned: number }> {
    this.requireFeature(principal);
    const input = companyAssignSchema.parse(raw);
    await this.assertAccount(principal, input.accountId, 'assign');
    const owners: CompanyAssigneeView[] = [];
    for (const id of input.ownerUserIds) owners.push(await this.resolveOwner(principal, input.accountId, id));
    const scope = [accessibleBy(principal.ability, 'assign').ofType('Company'), { accountId: new Types.ObjectId(input.accountId) }];
    const selection = input.companyIds ? { _id: { $in: input.companyIds.map(id => new Types.ObjectId(id)) } }
      : this.listFilter(principal, input.filter ?? {});
    const rows = await this.companies.find({ $and: [...scope, selection] }).select('_id country').sort({ updatedAt: -1, _id: -1 })
      .limit(MAX_BULK + 1).lean();
    if (rows.length > MAX_BULK) throw new BadRequestException(`الحد الأقصى ${MAX_BULK} شركة في العملية الواحدة؛ ضيّق نطاق التصفية`);
    if (!rows.length || (input.companyIds && rows.length !== input.companyIds.length)) {
      throw new NotFoundException('بعض الشركات المحددة غير موجودة أو غير متاحة');
    }
    if (!owners.length) {
      await this.companies.updateMany({ $and: [...scope, { _id: { $in: rows.map(row => row._id) } }] },
        { $unset: { ownerUserId: '', ownerName: '' } });
    }
    for (const [index, owner] of owners.entries()) {
      const ids = rows.filter((_row, position) => position % owners.length === index).map(row => row._id);
      if (ids.length) await this.companies.updateMany({ $and: [...scope, { _id: { $in: ids } }] },
        { $set: { ownerUserId: new Types.ObjectId(owner._id), ownerName: owner.name } });
    }
    await this.audit.record(principal.id, owners.length ? 'company.assign' : 'company.unassign', 'WhatsAppAccount', input.accountId, {
      accountId: input.accountId, count: rows.length, assignedToUserIds: owners.map(owner => owner._id),
      countries: [...new Set(rows.map(row => row.country))].slice(0, 50)
    });
    return { assigned: rows.length };
  }

  /** Removes directory records only; contacts and conversations are separate and stay. */
  async remove(principal: CompanyPrincipal, raw: unknown): Promise<{ deleted: number }> {
    this.requireFeature(principal);
    const input = companyDeleteSchema.parse(raw);
    await this.assertAccount(principal, input.accountId, 'read');
    await this.assertAccount(principal, input.accountId, 'delete');
    const scope = [accessibleBy(principal.ability, 'read').ofType('Company'), accessibleBy(principal.ability, 'delete').ofType('Company'),
      { accountId: new Types.ObjectId(input.accountId) }];
    const selection = input.companyIds ? { _id: { $in: input.companyIds.map(id => new Types.ObjectId(id)) } }
      : this.listFilter(principal, input.filter ?? {});
    const rows = await this.companies.find({ $and: [...scope, selection] }).select('_id companyName').limit(MAX_BULK + 1).lean();
    if (rows.length > MAX_BULK) throw new BadRequestException(`الحد الأقصى ${MAX_BULK} شركة في العملية الواحدة؛ ضيّق نطاق التصفية`);
    if (rows.length !== input.expectedCount) throw new ConflictException('تغيّرت قائمة الشركات، ولم يُحذف شيء. راجع القائمة ثم حدد من جديد.');
    const { deletedCount } = await this.companies.deleteMany({ $and: [...scope, { _id: { $in: rows.map(row => row._id) } }] });
    await this.audit.record(principal.id, 'company.delete', 'WhatsAppAccount', input.accountId, {
      accountId: input.accountId, count: deletedCount, companyNames: rows.slice(0, 50).map(row => row.companyName)
    });
    return { deleted: deletedCount };
  }

  async assignees(principal: CompanyPrincipal, accountId: string): Promise<CompanyAssigneeView[]> {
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
        (role.permissions.includes('companies:read') || role.permissions.includes('companies:read_all')) &&
        principal.ability.can('read', subject('WhatsAppAccount', { tenantId: principal.tenantId, _id: accountId })));
    }).map(user => ({ _id: user._id.toString(), name: user.name }));
  }

  async preview(principal: CompanyPrincipal, accountId: string, sourceName: string, file: Buffer,
    rawMapping?: unknown): Promise<CompanyImportPreviewView | { headers: string[]; sampleRows: Array<{ rowNumber: number; cells: string[] }> }> {
    this.requireFeature(principal);
    if (file.length > COMPANY_IMPORT_MAX_BYTES) throw new BadRequestException('الحد الأقصى لحجم الملف 5 ميغابايت');
    await this.assertAccount(principal, accountId, 'import');
    const parsed = await parseCompanyFile(sourceName, file);
    if (!rawMapping) return { headers: parsed.headers, sampleRows: parsed.rows.slice(0, 10) };
    const mapping = companyImportMappingSchema.parse(rawMapping);
    for (const field of ['companyName', 'country'] as const) {
      const header = parsed.headers[mapping[field]];
      if (!header || header.startsWith('عمود ')) throw new BadRequestException(`عمود ${field === 'companyName' ? 'اسم الشركة' : 'الدولة'} مطلوب`);
    }
    const fingerprint = createHash('sha256').update(accountId).update('\0').update(JSON.stringify(mapping)).update('\0').update(file).digest('hex');
    let existing = await this.batches.findOne({ $and: [accessibleBy(principal.ability, 'import').ofType('CompanyImportBatch'),
      { accountId: new Types.ObjectId(accountId), fingerprint }] });
    if (existing?.status === 'committed' && await this.lostCompanies(principal, existing as BatchDocument)) {
      // Some of its companies were deleted or re-imported since, so the same file may be reviewed again as a new batch.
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
        const concurrent = await this.batches.findOne({ $and: [accessibleBy(principal.ability, 'import').ofType('CompanyImportBatch'),
          { accountId: new Types.ObjectId(accountId), fingerprint }] });
        if (!concurrent) throw error;
        return this.previewView(concurrent as BatchDocument);
      }
    }
    return this.previewView(batch);
  }

  private async lostCompanies(principal: CompanyPrincipal, batch: BatchDocument): Promise<boolean> {
    const present = await this.companies.countDocuments({ $and: [accessibleBy(principal.ability, 'import').ofType('Company'),
      { accountId: batch.accountId, importBatchId: batch._id }] });
    return present < (batch.result?.created ?? 0) + (batch.result?.updated ?? 0);
  }

  private async matchRows(principal: CompanyPrincipal, accountId: string, parsed: ParsedSheet,
    mapping: Record<string, number>): Promise<CompanyImportRowRecord[]> {
    const mapped = parsed.rows.map(({ rowNumber, cells }): CompanyImportRowRecord => {
      const companyName = valueAt(cells, mapping.companyName);
      const country = valueAt(cells, mapping.country);
      const sector = valueAt(cells, mapping.sector);
      const whatsapp = valueAt(cells, mapping.whatsapp);
      const email = valueAt(cells, mapping.email);
      const notes = valueAt(cells, mapping.notes);
      const normalizedEmail = email?.toLocaleLowerCase('en');
      const phone = whatsapp ? parseCompanyPhone(whatsapp) : undefined;
      const normalizedWhatsApp = phone && 'phone' in phone ? phone.phone : undefined;
      const normalizedName = companyName ? normalizedText(companyName) : undefined;
      const normalizedCountry = country ? normalizedText(country) : undefined;
      const invalidReasons: string[] = [];
      if (!companyName) invalidReasons.push('اسم الشركة مفقود');
      if (!country) invalidReasons.push('الدولة مفقودة');
      if (phone && 'reason' in phone) invalidReasons.push(phone.reason);
      if (email && !emailIsValid(email)) invalidReasons.push('البريد الإلكتروني غير صالح');
      for (const [label, value, max] of [['اسم الشركة', companyName, 160], ['الدولة', country, 100], ['القطاع', sector, 120],
        ['واتساب', whatsapp, 50], ['البريد', email, 254], ['الملاحظات', notes, 1000]] as Array<[string, string | undefined, number]>) {
        if (value && value.length > max) invalidReasons.push(`${label} يتجاوز ${max} حرفًا`);
      }
      return { rowNumber, companyName, normalizedName, country, normalizedCountry, sector, whatsapp, normalizedWhatsApp,
        email, normalizedEmail, notes, status: invalidReasons.length ? 'invalid' : 'new',
        reason: invalidReasons.length ? invalidReasons.join('، ') : undefined, candidates: [] };
    });

    const priorRows = new Map<string, number>();
    for (const row of mapped) {
      if (row.status === 'invalid') continue;
      const keys = [row.normalizedWhatsApp && `phone:${row.normalizedWhatsApp}`, row.normalizedEmail && `email:${row.normalizedEmail}`,
        row.normalizedName && row.normalizedCountry && `name:${row.normalizedName}:${row.normalizedCountry}`].filter((key): key is string => Boolean(key));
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
    if (nameKeys.length && countryKeys.length) filter.push({ normalizedName: { $in: nameKeys }, normalizedCountry: { $in: countryKeys } });
    const candidates = await this.companies.find({ $and: [accessibleBy(principal.ability, 'import').ofType('Company'),
      { accountId: new Types.ObjectId(accountId), $or: filter }] }).sort({ updatedAt: -1, _id: 1 }).limit(3000).lean();
    const phoneMap: CandidateMap = new Map(); const emailMap: CandidateMap = new Map(); const nameMap: CandidateMap = new Map();
    for (const item of candidates as CompanyDocument[]) {
      const add = (map: CandidateMap, key: string | undefined) => {
        if (!key) return;
        const values = map.get(key) ?? []; values.push(item); map.set(key, values);
      };
      add(phoneMap, item.normalizedWhatsApp); add(emailMap, item.normalizedEmail);
      add(nameMap, item.normalizedName && item.normalizedCountry ? `${item.normalizedName}:${item.normalizedCountry}` : undefined);
    }
    for (const row of active) {
      const found = (row.normalizedWhatsApp && phoneMap.get(row.normalizedWhatsApp)) ||
        (row.normalizedEmail && emailMap.get(row.normalizedEmail)) ||
        (row.normalizedName && row.normalizedCountry && nameMap.get(`${row.normalizedName}:${row.normalizedCountry}`)) || [];
      const unique = [...new Map(found.map(item => [item._id.toString(), item])).values()];
      if (unique.length) {
        row.status = unique.length > 1 ? 'ambiguous' : 'duplicate';
        row.reason = unique.length > 10 ? 'توجد سجلات مطابقة كثيرة؛ عُرضت أحدث 10 سجلات للمراجعة أو تجاهل الصف' :
          unique.length > 1 ? 'توجد أكثر من شركة مطابقة؛ اختر سجلًا للمراجعة أو تجاهل الصف' : 'الشركة موجودة مسبقًا؛ راجع الفروق قبل التحديث';
        row.candidates = unique.slice(0, 10).map(item => snapshot(item));
      }
    }
    return mapped;
  }

  private previewView(batch: BatchDocument): CompanyImportPreviewView {
    const rows: CompanyImportRowView[] = batch.rows.map(row => ({ rowNumber: row.rowNumber, companyName: row.companyName,
      country: row.country, sector: row.sector, whatsapp: row.whatsapp, email: row.email, notes: row.notes,
      status: row.status, reason: row.reason, duplicateRowNumber: row.duplicateRowNumber,
      candidates: row.candidates.map(candidate => candidateView(candidate, row, batch.accountId.toString())) }));
    const counts = rows.reduce((result, row) => ({ ...result, total: result.total + 1, [row.status]: result[row.status] + 1 }),
      { total: 0, new: 0, duplicate: 0, ambiguous: 0, invalid: 0 });
    return { batchId: batch._id.toString(), accountId: batch.accountId.toString(), fingerprint: batch.fingerprint,
      status: batch.status, headers: batch.headers, counts, rows,
      committedAt: batch.committedAt?.toISOString(), result: batch.result };
  }

  async commit(principal: CompanyPrincipal, batchId: string, rawInput: unknown): Promise<CompanyImportPreviewView> {
    this.requireFeature(principal);
    const input = companyImportCommitSchema.parse(rawInput);
    const batch = await this.batches.findOne({ $and: [accessibleBy(principal.ability, 'import').ofType('CompanyImportBatch'),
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

  private async resolveOwner(principal: CompanyPrincipal, accountId: string, ownerId: string): Promise<CompanyAssigneeView> {
    const user = await this.users.findOne({ $and: [accessibleBy(principal.ability, 'read').ofType('User'),
      { _id: new Types.ObjectId(ownerId), status: 'active' }] }).select('_id name roleId').lean();
    if (!user) throw new BadRequestException('أحد الموظفين المحددين غير نشط أو غير متاح');
    const [role, membership] = await Promise.all([
      this.roles.findById(user.roleId).lean(),
      this.members.findOne({ accountId: new Types.ObjectId(accountId), userId: user._id }).lean()
    ]);
    if (!role || !membership || (!role.permissions.includes('companies:read') && !role.permissions.includes('companies:read_all'))) {
      throw new ForbiddenException('يجب أن يكون الموظف نشطًا ومخولًا برؤية سجلات الشركات على رقم واتساب المحدد');
    }
    const ability = defineAbilityFor({ id: user._id.toString(), tenantId: principal.tenantId },
      { permissions: role.permissions.filter(isPermission) },
      [{ accountId: membership.accountId.toString(), level: membership.level }]);
    if (!ability.can('read', subject('WhatsAppAccount', { tenantId: principal.tenantId, _id: accountId }))) {
      throw new ForbiddenException('الموظف المحدد لا يملك وصولًا حاليًا إلى رقم واتساب');
    }
    return { _id: user._id.toString(), name: user.name };
  }

  private async prepareCommit(principal: CompanyPrincipal, batch: BatchDocument, input: CompanyImportCommitInput): Promise<void> {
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
        const match = row.candidates.find(candidate => candidate.companyId.toString() === decision.matchCompanyId);
        if (!match) throw new BadRequestException(`الصف ${row.rowNumber} يحتاج اختيار سجل مطابق ظاهر في المعاينة`);
        if (selectedMatches.has(match.companyId.toString())) throw new BadRequestException('لا يمكن تحديث الشركة نفسها من أكثر من صف في الدفعة؛ تجاهل الصف الزائد');
        selectedMatches.add(match.companyId.toString());
        row.matchCompanyId = match.companyId;
      } else row.matchCompanyId = undefined;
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
    await this.audit.record(principal.id, 'company.import.start', 'CompanyImportBatch', batch._id.toString(), {
      accountId, fingerprint: batch.fingerprint, rowCount: batch.rows.length,
      decisions: { create: batch.rows.filter(row => row.action === 'create').length,
        update: batch.rows.filter(row => row.action === 'update').length,
        ignore: batch.rows.filter(row => row.action === 'ignore').length },
      assignedToUserIds: [...new Set(batch.rows.flatMap(row => row.ownerUserId ? [row.ownerUserId.toString()] : []))],
      assignedCountries: [...new Set(batch.rows.flatMap(row => row.ownerUserId && row.country ? [row.country] : []))]
    });
  }

  private async reconcileProcessingBatch(principal: CompanyPrincipal, batch: BatchDocument, input: CompanyImportCommitInput): Promise<void> {
    const decisionMap = new Map(input.decisions.map(decision => [decision.rowNumber, decision]));
    if (decisionMap.size !== batch.rows.length || batch.rows.some(row => !decisionMap.has(row.rowNumber))) {
      throw new BadRequestException('يجب إعادة إرسال كل قرارات الصفوف عند استكمال الدفعة');
    }
    const touched = await this.companies.find({ $and: [accessibleBy(principal.ability, 'import').ofType('Company'),
      { accountId: batch.accountId, importBatchId: batch._id, importRowNumber: { $in: batch.rows.map(row => row.rowNumber) } }] })
      .select('importRowNumber').lean();
    const completedRows = new Set(touched.map(company => company.importRowNumber));
    const ignoredRows: number[] = [];
    for (const row of batch.rows) {
      const decision = decisionMap.get(row.rowNumber)!;
      if (completedRows.has(row.rowNumber)) {
        if (decision.action !== row.action || decision.matchCompanyId !== row.matchCompanyId?.toString()) {
          throw new BadRequestException(`لا يمكن تغيير قرار الصف ${row.rowNumber} بعد حفظه`);
        }
        continue;
      }
      if (decision.action === row.action && decision.matchCompanyId === row.matchCompanyId?.toString()) continue;
      if (decision.action !== 'ignore' || row.action === 'ignore') {
        throw new BadRequestException(`يمكن استكمال الدفعة بتجاهل الصفوف غير المحفوظة فقط؛ الصف ${row.rowNumber} لم يتغير`);
      }
      row.action = 'ignore'; row.matchCompanyId = undefined; row.ownerUserId = undefined; row.ownerName = undefined;
      ignoredRows.push(row.rowNumber);
    }
    if (ignoredRows.length) {
      await batch.save();
      await this.audit.record(principal.id, 'company.import.adjust', 'CompanyImportBatch', batch._id.toString(), {
        accountId: batch.accountId.toString(), ignoredRows
      });
    }
  }

  private async processBatch(principal: CompanyPrincipal, batch: BatchDocument): Promise<CompanyImportPreviewView> {
    const alreadyWritten = await this.companies.find({ $and: [accessibleBy(principal.ability, 'import').ofType('Company'),
      { accountId: batch.accountId, importBatchId: batch._id }] }).select('importRowNumber').lean();
    const completedRows = new Set(alreadyWritten.map(company => company.importRowNumber));
    const selectedOwners = [...new Set(batch.rows.flatMap(row => row.ownerUserId && !completedRows.has(row.rowNumber)
      ? [row.ownerUserId.toString()] : []))];
    for (const ownerId of selectedOwners) await this.resolveOwner(principal, batch.accountId.toString(), ownerId);
    for (const row of batch.rows) {
      if (row.action === 'ignore' || !row.action) continue;
      if (row.action === 'create') {
        const value = this.companyValues(row);
        try {
          // The unique tenant/account/batch/row index makes concurrent retries idempotent.
          await this.companies.create({
            ...value, tenantId: batch.tenantId, accountId: batch.accountId, importBatchId: batch._id,
            sourceName: batch.sourceName, importRowNumber: row.rowNumber, ownerUserId: row.ownerUserId, ownerName: row.ownerName
          });
        } catch (error) {
          if ((error as { code?: number }).code !== 11000) throw error;
          const existing = await this.companies.findOne({ $and: [accessibleBy(principal.ability, 'import').ofType('Company'),
            { accountId: batch.accountId, importBatchId: batch._id, importRowNumber: row.rowNumber }] });
          if (!existing) throw new ConflictException(`تعذرت متابعة الصف ${row.rowNumber} بسبب تعارض متزامن`);
        }
        continue;
      }
      const candidate = row.candidates.find(item => item.companyId.equals(row.matchCompanyId));
      if (!candidate) throw new ConflictException(`معاينة الصف ${row.rowNumber} لم تعد صالحة؛ أعد رفع الملف لمعاينة التغييرات`);
      const current = await this.companies.findOne({ $and: [accessibleBy(principal.ability, 'update').ofType('Company'),
        { _id: candidate.companyId, accountId: batch.accountId }] });
      if (current?.importBatchId.equals(batch._id) && current.importRowNumber === row.rowNumber) continue;
      if (!current || current.updatedAt.getTime() !== candidate.updatedAt.getTime()) {
        throw new ConflictException({ message: `تغير السجل المطابق للصف ${row.rowNumber} بعد المعاينة؛ غيّر قرار هذا الصف إلى «تجاهل» ثم استكمل الدفعة`,
          batchStatus: 'processing', rowNumber: row.rowNumber });
      }
      const values = this.companyValues(row);
      for (const key of ['companyName', 'normalizedName', 'country', 'normalizedCountry', 'sector', 'whatsapp',
        'normalizedWhatsApp', 'email', 'normalizedEmail', 'notes'] as const) {
        const value = values[key];
        if (value !== undefined) current.set(key, value);
      }
      if (row.ownerUserId) { current.ownerUserId = row.ownerUserId; current.ownerName = row.ownerName; }
      current.importBatchId = batch._id;
      current.sourceName = batch.sourceName;
      current.importRowNumber = row.rowNumber;
      await current.save();
    }
    const createdRows = batch.rows.filter(row => row.action === 'create');
    const updatedRows = batch.rows.filter(row => row.action === 'update' && row.matchCompanyId);
    const countImported = async (rows: CompanyImportRowRecord[], type: 'created' | 'updated'): Promise<number> => {
      if (!rows.length) return 0;
      const markerFilters = rows.map(row => type === 'created'
        ? { importBatchId: batch._id, importRowNumber: row.rowNumber }
        : { _id: row.matchCompanyId, importBatchId: batch._id, importRowNumber: row.rowNumber });
      return this.companies.countDocuments({ $and: [accessibleBy(principal.ability, 'import').ofType('Company'),
        { accountId: batch.accountId, $or: markerFilters }] });
    };
    const [created, updated] = await Promise.all([countImported(createdRows, 'created'), countImported(updatedRows, 'updated')]);
    const result = { created, updated, ignored: batch.rows.length - createdRows.length - updatedRows.length,
      assigned: batch.rows.filter(row => row.action !== 'ignore' && Boolean(row.ownerUserId)).length };
    batch.status = 'committed'; batch.result = result; batch.committedAt = new Date();
    await batch.save();
    await this.audit.record(principal.id, 'company.import.commit', 'CompanyImportBatch', batch._id.toString(), {
      accountId: batch.accountId.toString(), fingerprint: batch.fingerprint, ...result
    });
    return this.previewView(batch);
  }

  private companyValues(row: CompanyImportRowRecord): Partial<CompanyRecord> {
    return { companyName: row.companyName!, normalizedName: row.normalizedName!, country: row.country!,
      normalizedCountry: row.normalizedCountry!, sector: row.sector, whatsapp: row.whatsapp,
      normalizedWhatsApp: row.normalizedWhatsApp, email: row.email, normalizedEmail: row.normalizedEmail, notes: row.notes };
  }
}
