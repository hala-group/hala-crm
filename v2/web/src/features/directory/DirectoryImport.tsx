import { useMemo, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import {
  commitImport,
  readImportFile,
  reviewImport,
  type ImportResult,
  type ImportReview,
  type ImportRow,
  type ImportSheet,
} from '../../core/api/directory.api';
import type { TeamUser } from '../../core/api/users.api';
import { useDomains, useNewRecordDomain } from '../../core/context/DomainContext';
import {
  countriesOf,
  decisionOf,
  DIRECTORIES,
  groupOfRow,
  guessColumns,
  mappingProblem,
  ownersOfRows,
  type ColumnMapping,
  type DirectoryKind,
  type RowAction,
  type RowDecision,
  type RowGroup,
} from '../../core/utils/directory';
import { Alert, Button, PageModule, Select } from '../../ui';
import { DomainSelect } from '../domains/DomainSelect';
import { OwnerPicker } from './OwnerPicker';

const ROWS_PER_STEP = 50;
const STEPS = ['اختيار الملف', 'مطابقة الأعمدة', 'المراجعة والتوزيع'];
const GROUPS: { key: RowGroup; label: string }[] = [
  { key: 'new', label: 'جديدة' },
  { key: 'review', label: 'للمراجعة' },
  { key: 'invalid', label: 'غير صالحة' },
];

export interface DirectoryImportProps {
  kind: DirectoryKind;
  /** Employees the user may give records to, in any domain. */
  owners: TeamUser[];
  onImported: () => void;
  onClose: () => void;
}

export function DirectoryImport({ kind, owners: allOwners, onImported, onClose }: DirectoryImportProps) {
  const { fields, text } = DIRECTORIES[kind];
  const { canWork } = useDomains();
  const { domainId, setDomainId, isMissing } = useNewRecordDomain();
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState<ImportSheet | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [review, setReview] = useState<ImportReview | null>(null);
  const [decisions, setDecisions] = useState<Record<number, RowDecision>>({});
  const [group, setGroup] = useState<RowGroup>('new');
  const [limit, setLimit] = useState(ROWS_PER_STEP);
  const [chosenOwners, setOwnerIds] = useState<string[]>([]);
  const [country, setCountry] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const owners = useMemo(() => allOwners.filter((user) => canWork(user, domainId)), [allOwners, canWork, domainId]);
  const ownerIds = chosenOwners.filter((id) => owners.some((owner) => owner.id === id));
  const rows = review?.rows ?? [];
  const step = review ? 3 : sheet ? 2 : 1;
  const countries = useMemo(() => countriesOf(review?.rows ?? []), [review]);
  const rowOwners = ownersOfRows(rows, decisions, ownerIds, country);
  const groupRows = rows.filter((row) => groupOfRow(row) === group);
  const totals = { create: 0, update: 0, ignore: 0 };
  for (const row of rows) totals[decisionOf(row, decisions).action] += 1;

  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(apiErrorMessage(err, fallback));
    } finally {
      setBusy(false);
    }
  };
  const selectFile = (next: File | undefined) => {
    if (!next) return;
    if (isMissing) {
      setError('اختر المجال أولًا.');
      return;
    }
    void run(async () => {
      const read = await readImportFile({ kind, domain_id: domainId, file: next });
      setFile(next);
      setSheet(read);
      setMapping(guessColumns(kind, read.headers));
      setReview(null);
    }, 'تعذرت قراءة الملف. تحقق من الاتصال ثم حاول مرة أخرى.');
  };
  const compare = () => {
    const problem = mappingProblem(kind, mapping);
    if (problem) setError(problem);
    if (problem || !file) return;
    void run(async () => {
      const next = await reviewImport({ kind, domain_id: domainId, file, mapping });
      setReview(next);
      setDecisions({});
      setCountry('');
      setLimit(ROWS_PER_STEP);
      setGroup(next.rows.some((row) => groupOfRow(row) === 'review') ? 'review' : 'new');
    }, 'تعذرت مراجعة الملف. تحقق من الاتصال ثم حاول مرة أخرى.');
  };
  const store = () => {
    if (!file || !review) return;
    void run(async () => {
      const stored = await commitImport({
        kind, domain_id: domainId, file, mapping, owner_ids: ownerIds, country,
        import_id: review.import_id, review: review.review,
        decisions: review.rows.map((row) => ({ row: row.row, ...decisionOf(row, decisions) })),
      });
      setResult(stored);
      onImported();
    }, 'تعذر تأكيد الحفظ. اضغط «استيراد وتوزيع» مرة أخرى؛ لن يتكرر شيء.');
  };

  const decide = (row: ImportRow, action: RowAction) =>
    setDecisions((current) => ({
      ...current,
      [row.row]: { action, ...(action === 'update' ? { record_id: row.matches[0].id } : {}) },
    }));

  const renderRow = (row: ImportRow) => {
    const decision = decisionOf(row, decisions);
    const contact = row.whatsapp || row.email;
    const actions: { value: RowAction; label: string }[] =
      row.status === 'new'
        ? [{ value: 'create', label: 'إضافة' }, { value: 'ignore', label: 'تجاهل' }]
        : [
            { value: 'ignore', label: 'تجاهل' },
            ...(row.matches.length ? [{ value: 'update' as const, label: 'تحديث المحفوظ' }] : []),
            { value: 'create', label: text.createSeparate },
          ];
    const owner = owners.find(({ id }) => id === rowOwners.get(row.row));
    return (
      <li key={row.row} className="directory-import-row">
        <div className="directory-import-info">
          <strong>{row.name || 'اسم غير متوفر'}</strong>
          <span>
            صف {row.row}
            {row.country && ` · ${row.country}`}
            {contact && <> · <bdi dir="ltr">{contact}</bdi></>}
          </span>
          {row.reason && <span className="directory-import-reason">{row.reason}</span>}
          {owner && <span>المسؤول: {owner.name}</span>}
        </div>
        {row.status !== 'invalid' && (
          <div className="directory-import-choice">
            <Select ariaLabel={`قرار ${row.name}`} value={decision.action} onChange={(value) => decide(row, value as RowAction)} options={actions} />
            {decision.action === 'update' && row.matches.length > 1 && (
              <Select
                ariaLabel={`السجل الذي سيُحدَّث من الصف ${row.row}`}
                value={decision.record_id ?? ''}
                onChange={(record_id) => setDecisions((current) => ({ ...current, [row.row]: { action: 'update', record_id } }))}
                options={row.matches.map(({ id, name }, index) => ({ value: id, label: `${index + 1}. ${name}` }))}
              />
            )}
          </div>
        )}
        {row.matches.length > 0 && (
          <details>
            <summary>مقارنة مع المحفوظ</summary>
            {row.matches.map((match, index) => (
              <div key={match.id}>
                <strong>{row.matches.length > 1 && `${index + 1}. `}{match.name}</strong>
                <ul>
                  {match.differences.map(({ field, current, imported }) => (
                    <li key={field}>{field}: المحفوظ «{current || 'فارغ'}»، وفي الملف «{imported}»</li>
                  ))}
                  {!match.differences.length && <li>لا توجد فروق</li>}
                </ul>
              </div>
            ))}
          </details>
        )}
      </li>
    );
  };

  const fileInput = (
    <input type="file" accept=".csv,.xlsx" disabled={busy} onChange={(e) => { selectFile(e.target.files?.[0]); e.target.value = ''; }} />
  );

  return (
    <PageModule
      title={text.importTitle}
      subtitle={result ? undefined : `الخطوة ${step} من 3 · ${STEPS[step - 1]}`}
      headerAction={<Button variant="ghost" disabled={busy} onClick={onClose}>{result ? 'إغلاق' : 'إلغاء'}</Button>}
    >
      <div className="directory-import">
        {result ? (
          <Alert tone="positive" title="تم الاستيراد">
            {result.created} جديد، و{result.updated} محدّث، و{result.ignored} متجاهل. أُسند منها {result.assigned}.
          </Alert>
        ) : review ? (
          <>
            <div className="directory-import-assign">
              <span className="stripe-field-label">{text.importOwners}</span>
              <OwnerPicker label="الموظفون المسؤولون" owners={owners} selected={ownerIds} onChange={setOwnerIds} />
              {ownerIds.length > 1 && <span className="directory-hint">{text.importShared}</span>}
              {countries.length > 1 && (
                <div className="directory-import-country">
                  <Select
                    label={text.importCountry}
                    value={country}
                    onChange={setCountry}
                    options={[{ value: '', label: 'كل الدول' }, ...countries.map((name) => ({ value: name, label: name }))]}
                  />
                </div>
              )}
            </div>
            <div className="segmented-tabs" role="group" aria-label="صفوف الملف">
              {GROUPS.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={group === key}
                  className={`segmented-tab ${group === key ? 'active' : ''}`}
                  onClick={() => { setGroup(key); setLimit(ROWS_PER_STEP); }}
                >
                  {label} ({rows.filter((row) => groupOfRow(row) === key).length})
                </button>
              ))}
            </div>
            {group === 'review' && groupRows.length > 0 && <p className="directory-hint">{text.importReview}</p>}
            {groupRows.length ? (
              <ul className="directory-import-rows">{groupRows.slice(0, limit).map(renderRow)}</ul>
            ) : (
              <p className="directory-hint">لا توجد صفوف هنا</p>
            )}
            {groupRows.length > limit && (
              <Button onClick={() => setLimit(limit + ROWS_PER_STEP)}>عرض المزيد ({groupRows.length - limit})</Button>
            )}
            <div className="directory-import-footer">
              <span className="directory-hint">
                {totals.create} للإضافة · {totals.update} للتحديث · {totals.ignore} للتجاهل
                {!ownerIds.length && ' — اختر موظفًا واحدًا على الأقل للمتابعة'}
              </span>
              <div className="directory-actions">
                <Button disabled={busy} onClick={() => { setReview(null); setError(''); }}>رجوع</Button>
                <Button variant="primary" loading={busy} disabled={!ownerIds.length || totals.ignore === rows.length} onClick={store}>
                  استيراد وتوزيع
                </Button>
              </div>
            </div>
          </>
        ) : sheet ? (
          <>
            <p className="directory-hint">حدد العمود المناسب من الملف لكل خانة. اخترنا ما تعرّفنا عليه، فراجعه.</p>
            <div className="directory-import-mapping">
              {fields.map(({ key, label, required }) => (
                <Select
                  key={key}
                  label={required ? `${label} *` : label}
                  value={mapping[key] === undefined ? '' : String(mapping[key])}
                  onChange={(value) => {
                    setError('');
                    setMapping(({ [key]: _previous, ...others }) => (value === '' ? others : { ...others, [key]: Number(value) }));
                  }}
                  options={[
                    { value: '', label: required ? 'اختر عمودًا' : 'بدون' },
                    ...sheet.headers.map((header, index) => ({ value: String(index), label: header })),
                  ]}
                />
              ))}
            </div>
            {sheet.samples.length > 0 && (
              <div className="stripe-table-wrap directory-import-sample" tabIndex={0} role="region" aria-label="عينة من الملف">
                <table className="stripe-table">
                  <thead><tr>{sheet.headers.map((header, index) => <th key={index}>{header}</th>)}</tr></thead>
                  <tbody>
                    {sheet.samples.map(({ row, cells }) => (
                      <tr key={row}>{sheet.headers.map((_, index) => <td key={index}><bdi>{cells[index]}</bdi></td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="directory-import-footer">
              <label className="stripe-btn stripe-btn-secondary directory-file">تغيير الملف{fileInput}</label>
              <Button variant="primary" loading={busy} onClick={compare}>متابعة</Button>
            </div>
          </>
        ) : (
          <>
            <DomainSelect value={domainId} onChange={(id) => { setDomainId(id); setError(''); }} />
            <label className="directory-file directory-drop">
              <FileSpreadsheet size={28} strokeWidth={1.5} aria-hidden="true" />
              <strong>{busy ? 'جاري قراءة الملف...' : 'اختر ملف Excel أو CSV'}</strong>
              <span className="directory-hint">حتى 500 صف و5 ميغابايت. {text.importNeeds} لن تُرسل أي رسالة تلقائيًا.</span>
              {fileInput}
            </label>
          </>
        )}
        {error && <Alert tone="critical">{error}</Alert>}
      </div>
    </PageModule>
  );
}
