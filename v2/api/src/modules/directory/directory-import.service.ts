import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { InjectRepository, In, Repository, Where } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { DomainsService } from '../domains/domains.service';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import { DIRECTORIES, DirectoryValues } from './directory-kinds';
import { parseDirectoryPhone } from './directory-phone';
import { DirectoryService } from './directory.service';
import { ImportAction, ImportCommitDto, ImportFileDto } from './dto/directory.dto';
import { DirectoryImport, DirectoryKind, DirectoryRecord } from './entities/directory-record.entity';
import { ParsedSheet, parseImportFile } from './import-file';

const MAX_CANDIDATES = 10;

export interface ImportedFile {
  originalname: string;
  buffer: Buffer;
}

interface ImportRow extends DirectoryValues {
  row: number;
  status: 'new' | 'duplicate' | 'ambiguous' | 'invalid';
  reason: string | null;
  /** Stored records that this row could update. */
  matches: DirectoryRecord[];
}

type ImportResult = Pick<DirectoryImport, 'created' | 'updated' | 'ignored' | 'assigned'>;

/** The form in which two texts are compared, as the database does it. */
const keyOf = (text: string) => text.normalize('NFKC').toLowerCase();

/** The upload library reads Arabic names as Latin letters. */
const fileName = (name: string) => {
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? name : decoded;
};

@Injectable()
export class DirectoryImportService {
  constructor(
    @InjectRepository(DirectoryRecord) private readonly records: Repository<DirectoryRecord>,
    @InjectRepository(DirectoryImport) private readonly imports: Repository<DirectoryImport>,
    private readonly directory: DirectoryService,
    private readonly domains: DomainsService,
    private readonly auditLog: AuditLogService,
  ) {}

  /** Without a mapping the headers of the file, otherwise what each row would do. Stores nothing. */
  async preview(tenantId: string, dto: ImportFileDto, file: ImportedFile | undefined, user: SessionUser) {
    const domainId = await this.domains.forNewRecord(tenantId, dto.domain_id);
    const sheet = await this.read(file);
    if (!dto.mapping)
      return { headers: sheet.headers, samples: sheet.rows.slice(0, 10).map(({ rowNumber, cells }) => ({ row: rowNumber, cells })) };
    const rows = await this.compare(tenantId, domainId, dto.kind, sheet, dto.mapping, user);
    return {
      import_id: new Types.ObjectId().toHexString(),
      review: this.reviewOf(rows),
      rows: rows.map(({ matches, ...row }) => ({
        ...row,
        matches: matches.map((match) => ({
          id: match.id,
          name: match.name,
          differences: DIRECTORIES[dto.kind].fields
            .filter(({ key }) => row[key] && match[key] !== row[key])
            .map(({ key, label }) => ({ field: label, current: match[key], imported: row[key] })),
        })),
      })),
    };
  }

  /** Stores everything or nothing. */
  async commit(tenantId: string, dto: ImportCommitDto, file: ImportedFile | undefined, user: SessionUser): Promise<ImportResult> {
    const finished = await this.finished(tenantId, dto.import_id);
    if (finished) return finished;
    const domainId = await this.domains.forNewRecord(tenantId, dto.domain_id);
    const sheet = await this.read(file);
    const source = fileName(file!.originalname).slice(0, 255);
    let result: ImportResult;
    try {
      result = await this.records.transaction(async () => {
        // A repeated request may have been stored since the check above.
        const earlier = await this.finished(tenantId, dto.import_id);
        if (earlier) return earlier;
        await this.directory.assertOwners(tenantId, domainId, dto.owner_ids, user);
        const rows = await this.compare(tenantId, domainId, dto.kind, sheet, dto.mapping, user);
        if (this.reviewOf(rows) !== dto.review)
          throw new ConflictException('تغيّرت سجلات الدليل بعد المراجعة ولم يُستورد شيء. راجع الملف من جديد.');
        const { stored, ...counts } = this.apply(tenantId, domainId, dto, rows, source);
        // The ID is unique, so the same import cannot be stored a second time.
        await this.imports.save(this.imports.create({ id: dto.import_id, tenant_id: tenantId, domain_id: domainId, ...counts }));
        await this.records.save(stored);
        return counts;
      });
    } catch (error) {
      const stored = (error as { code?: unknown }).code === 11000 ? await this.finished(tenantId, dto.import_id) : null;
      if (stored) return stored;
      throw error;
    }
    const { title } = DIRECTORIES[dto.kind];
    void this.auditLog.log(tenantId, {
      user_id: user.userId, domain_id: domainId, module: 'directory', action: AuditLogAction.CREATE, entity_type: 'directory_import',
      entity_id: dto.import_id, entity_name: title, description: `استيراد ملف إلى ${title}: ${result.created} جديد و${result.updated} محدّث`,
      new_values: { ...result, file: source, owner_ids: dto.owner_ids, country: dto.country || null },
    });
    return result;
  }

  private async finished(tenantId: string, id: string): Promise<ImportResult | null> {
    const found = await this.imports.findOne({ where: { id, tenant_id: tenantId } });
    if (!found) return null;
    const { created, updated, ignored, assigned } = found;
    return { created, updated, ignored, assigned };
  }

  private read(file: ImportedFile | undefined): Promise<ParsedSheet> {
    if (!file?.buffer) throw new BadRequestException('يرجى إرفاق ملف Excel أو CSV');
    return parseImportFile(file.originalname, file.buffer);
  }

  private reviewOf(rows: ImportRow[]): string {
    const seen = rows.map(({ matches, ...row }) => [row, matches.map(({ id, updated_at }) => [id, updated_at.getTime()])]);
    return createHash('sha256').update(JSON.stringify(seen)).digest('hex');
  }

  private apply(tenantId: string, domainId: string, dto: ImportCommitDto, rows: ImportRow[], source_name: string) {
    const decisions = new Map(dto.decisions.map((decision) => [decision.row, decision]));
    if (decisions.size !== rows.length || rows.some(({ row }) => !decisions.has(row)))
      throw new BadRequestException('يجب اختيار قرار لكل صف في الملف');
    const { fields } = DIRECTORIES[dto.kind];
    const country = dto.country?.trim() ? keyOf(dto.country.trim()) : null;
    const counts = { created: 0, updated: 0, ignored: 0, assigned: 0 };
    const stored: DirectoryRecord[] = [];
    for (const row of rows) {
      const { action, record_id } = decisions.get(row.row)!;
      if (action === ImportAction.IGNORE) {
        counts.ignored += 1;
        continue;
      }
      if (row.status === 'invalid') throw new BadRequestException(`الصف ${row.row} غير صالح ولا يمكن استيراده`);
      const values = Object.fromEntries(fields.filter(({ key }) => row[key]).map(({ key }) => [key, row[key]]));
      let record: DirectoryRecord | undefined;
      if (action === ImportAction.UPDATE) {
        record = row.matches.find(({ id }) => id === record_id);
        if (!record) throw new BadRequestException(`الصف ${row.row} يحتاج اختيار سجل مطابق من المراجعة`);
        // The same stored record is one object for all rows that match it.
        if (stored.includes(record)) throw new BadRequestException('لا يمكن تحديث السجل نفسه من أكثر من صف؛ تجاهل الصف الزائد');
        counts.updated += 1;
      } else {
        record = this.records.create({ tenant_id: tenantId, domain_id: domainId, kind: dto.kind });
        counts.created += 1;
      }
      Object.assign(record, values, { source_name });
      if (!country || (row.country && keyOf(row.country) === country)) {
        record.owner_id = dto.owner_ids[counts.assigned % dto.owner_ids.length];
        counts.assigned += 1;
      }
      stored.push(record);
    }
    return { ...counts, stored };
  }

  /** Finds the rows that cannot be stored, that repeat another row, or that match stored records of the domain. */
  private async compare(
    tenantId: string, domainId: string, kind: DirectoryKind, sheet: ParsedSheet, mapping: Record<string, number>, user: SessionUser,
  ): Promise<ImportRow[]> {
    const rules = DIRECTORIES[kind];
    for (const { key, label, missing } of rules.fields)
      if (missing && !sheet.headers[mapping[key]]) throw new BadRequestException(`اختر عمود ${label}`);
    const rows = sheet.rows.map(({ rowNumber, cells }) => this.readRow(kind, rowNumber, cells, mapping));

    const keysOf = ({ name, country, whatsapp, email }: DirectoryValues): string[] => [
      ...(whatsapp ? [`phone:${whatsapp}`] : []),
      ...(email ? [`email:${keyOf(email)}`] : []),
      ...(rules.matchByNameAndCountry && country ? [`name:${keyOf(name)}:${keyOf(country)}`] : []),
    ];
    const firstRow = new Map<string, number>();
    for (const row of rows.filter(({ status }) => status === 'new')) {
      const repeated = keysOf(row).find((key) => firstRow.has(key));
      if (repeated) {
        row.status = 'duplicate';
        row.reason = `مكرر داخل الملف مع الصف ${firstRow.get(repeated)}`;
      } else for (const key of keysOf(row)) firstRow.set(key, row.row);
    }

    const fresh = rows.filter(({ status }) => status === 'new');
    const valuesOf = (key: 'name' | 'country' | 'whatsapp' | 'email') => fresh.map((row) => row[key]).filter((value) => value !== null);
    const similar: Where<DirectoryRecord>[] = [{ whatsapp: In(valuesOf('whatsapp')) }, { email: In(valuesOf('email')) }];
    if (rules.matchByNameAndCountry) similar.push({ name: In(valuesOf('name')), country: In(valuesOf('country')) });
    const found = await this.records.find({
      where: { tenant_id: tenantId, domain_id: domainId, kind, or: similar },
      order: { updated_at: 'DESC' },
    });
    const visible = await this.visible(tenantId, found, user);
    const byKey = new Map<string, DirectoryRecord[]>();
    for (const record of found) for (const key of keysOf(record)) byKey.set(key, [...(byKey.get(key) ?? []), record]);
    for (const row of fresh) {
      // A number says more than an address, and an address more than a name.
      const matches = keysOf(row).map((key) => byKey.get(key)).find(Boolean);
      if (!matches) continue;
      row.matches = matches.filter(({ id }) => visible.has(id)).slice(0, MAX_CANDIDATES);
      if (row.matches.length === 0) {
        row.status = 'invalid';
        row.reason = 'موجود بالفعل لدى موظف خارج فريقك';
      } else {
        row.status = matches.length > 1 ? 'ambiguous' : 'duplicate';
        row.reason = matches.length > 1 ? rules.ambiguous : rules.duplicate;
      }
    }
    return rows;
  }

  private async visible(tenantId: string, records: DirectoryRecord[], user: SessionUser): Promise<Set<string>> {
    const ids = records.map(({ id }) => id);
    if (user.role === UserRole.ADMIN || !ids.length) return new Set(ids);
    const where = { and: [await this.directory.visibleTo(tenantId, user), { id: In(ids) }] };
    return new Set((await this.records.find({ where, select: { id: true } })).map(({ id }) => id));
  }

  private readRow(kind: DirectoryKind, row: number, cells: string[], mapping: Record<string, number>): ImportRow {
    const { fields, missingContact } = DIRECTORIES[kind];
    const values = Object.fromEntries(
      fields.map(({ key }) => {
        const text = (cells[mapping[key]] ?? '').normalize('NFKC').trim();
        return [key, (key === 'notes' ? text : text.replace(/\s+/g, ' ')) || null];
      }),
    ) as unknown as DirectoryValues;
    const problems: string[] = [];
    for (const { key, label, max, missing } of fields) {
      if (missing && !values[key]) problems.push(missing);
      if ((values[key]?.length ?? 0) > max) problems.push(`${label} يتجاوز ${max} حرفًا`);
    }
    if (missingContact && !values.whatsapp && !values.email) problems.push(missingContact);
    if (values.whatsapp) {
      const phone = parseDirectoryPhone(values.whatsapp);
      if ('phone' in phone) values.whatsapp = phone.phone;
      else problems.push(phone.reason);
    }
    if (values.email) {
      values.email = values.email.toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) problems.push('البريد الإلكتروني غير صالح');
    }
    return { row, ...values, status: problems.length ? 'invalid' : 'new', reason: problems.join('، ') || null, matches: [] };
  }
}
