import { useMemo, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { apiErrorMessage } from '../../../core/api/client';
import { createDistribution, readListFile, reviewList, type ListReview, type ListSheet } from '../../../core/api/lead-distributions.api';
import type { TeamUser } from '../../../core/api/users.api';
import { useDomains, useNewRecordDomain } from '../../../core/context/DomainContext';
import { batchSizeProblem, guessListColumns, LIST_FIELDS, listMappingProblem, shareText, type ListMapping } from '../../../core/utils/lead-distributions';
import { Alert, Button, PageModule, Select, TextField } from '../../../ui';
import { OwnerPicker } from '../../directory/OwnerPicker';
import { DomainSelect } from '../../domains/DomainSelect';

export interface DistributionFormProps {
  /** Employees who can receive numbers, in any domain. */
  users: TeamUser[];
  onStored: (count: number) => void;
  onClose: () => void;
}

const STEPS = ['اختيار الملف', 'مطابقة الأعمدة', 'التوزيع'];

/** From an Excel or CSV file to numbers that employees see in batches. */
export function DistributionForm({ users, onStored, onClose }: DistributionFormProps) {
  const { canWork } = useDomains();
  const { domainId, setDomainId, isMissing } = useNewRecordDomain();
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState<ListSheet | null>(null);
  const [mapping, setMapping] = useState<ListMapping>({});
  const [review, setReview] = useState<ListReview | null>(null);
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [size, setSize] = useState('20');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const candidates = useMemo(() => users.filter((user) => canWork(user, domainId)), [users, canWork, domainId]);
  const userIds = chosen.filter((id) => candidates.some((user) => user.id === id));
  const step = review ? 3 : sheet ? 2 : 1;
  const sizeProblem = batchSizeProblem(size);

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
      const read = await readListFile({ file: next, domain_id: domainId });
      setFile(next);
      setSheet(read);
      setMapping(guessListColumns(read.headers));
      setName(next.name.replace(/\.[^.]+$/, '').slice(0, 150));
      setReview(null);
    }, 'تعذرت قراءة الملف. تحقق من الاتصال ثم حاول مرة أخرى.');
  };
  const check = () => {
    const problem = listMappingProblem(mapping);
    if (problem) setError(problem);
    if (problem || !file) return;
    void run(async () => setReview(await reviewList({ file, domain_id: domainId, mapping })), 'تعذرت مراجعة الملف. حاول مرة أخرى.');
  };
  const store = () => {
    if (!file || !review) return;
    void run(async () => {
      const { created } = await createDistribution({
        file, domain_id: domainId, mapping, id: review.id, name: name.trim(), user_ids: userIds, batch_size: Number(size),
      });
      onStored(created);
    }, 'تعذر تأكيد التوزيع. اضغط «توزيع» مرة أخرى؛ لن يتكرر شيء.');
  };

  const fileInput = (
    <input type="file" accept=".csv,.xlsx" disabled={busy} onChange={(e) => { selectFile(e.target.files?.[0]); e.target.value = ''; }} />
  );

  return (
    <PageModule
      title="توزيع قائمة أرقام"
      subtitle={`الخطوة ${step} من 3 · ${STEPS[step - 1]}`}
      headerAction={<Button variant="ghost" disabled={busy} onClick={onClose}>إلغاء</Button>}
    >
      <div className="directory-import">
        {review ? (
          <>
            {review.ready > 0 && <Alert tone="positive">{review.ready} رقم جاهز للتوزيع.</Alert>}
            {review.refused > 0 && (
              <Alert tone="warning" title={`${review.refused} صف لن يُوزَّع`}>
                <details>
                  <summary>عرض الأسباب</summary>
                  <ul className="distribution-problems">
                    {review.problems.map(({ row, text, reason }) => (
                      <li key={row}>صف {row}{text && <> · <bdi dir="ltr">{text}</bdi></>}: {reason}</li>
                    ))}
                    {review.refused > review.problems.length && <li>و{review.refused - review.problems.length} صف آخر</li>}
                  </ul>
                </details>
              </Alert>
            )}
            <TextField label="اسم القائمة *" value={name} maxLength={150} onChange={(e) => setName(e.target.value)} />
            <div className="directory-import-assign">
              <span className="stripe-field-label">على من تُوزَّع؟</span>
              <OwnerPicker label="الموظفون" owners={candidates} selected={userIds} onChange={setChosen} />
            </div>
            <TextField
              className="distribution-size"
              label="عدد الأرقام في الدفعة *"
              type="number"
              min={1}
              max={100}
              value={size}
              onChange={(e) => setSize(e.target.value)}
              error={sizeProblem || undefined}
            />
            <div className="directory-import-footer">
              <span className="directory-hint">
                {userIds.length ? !sizeProblem && shareText(review.ready, userIds.length, Number(size)) : 'اختر موظفًا واحدًا على الأقل للمتابعة'}
              </span>
              <div className="directory-actions">
                <Button disabled={busy} onClick={() => { setReview(null); setError(''); }}>رجوع</Button>
                <Button variant="primary" loading={busy} disabled={!review.ready || !userIds.length || !name.trim() || Boolean(sizeProblem)} onClick={store}>
                  توزيع
                </Button>
              </div>
            </div>
          </>
        ) : sheet ? (
          <>
            <p className="directory-hint">حدد العمود المناسب من الملف لكل خانة. رقم الهاتف وحده مطلوب.</p>
            <div className="directory-import-mapping">
              {LIST_FIELDS.map(({ key, label }) => (
                <Select
                  key={key}
                  label={label}
                  value={mapping[key] === undefined ? '' : String(mapping[key])}
                  onChange={(value) => {
                    setError('');
                    setMapping(({ [key]: _previous, ...others }) => (value === '' ? others : { ...others, [key]: Number(value) }));
                  }}
                  options={[
                    { value: '', label: key === 'phone' ? 'اختر عمودًا' : 'بدون' },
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
                    {sheet.samples.map((cells, row) => (
                      <tr key={row}>{sheet.headers.map((_, index) => <td key={index}><bdi>{cells[index]}</bdi></td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="directory-import-footer">
              <label className="stripe-btn stripe-btn-secondary directory-file">تغيير الملف{fileInput}</label>
              <Button variant="primary" loading={busy} onClick={check}>متابعة</Button>
            </div>
          </>
        ) : (
          <>
            <DomainSelect value={domainId} onChange={(id) => { setDomainId(id); setError(''); }} />
            <label className="directory-file directory-drop">
              <FileSpreadsheet size={28} strokeWidth={1.5} aria-hidden="true" />
              <strong>{busy ? 'جاري قراءة الملف...' : 'اختر ملف Excel أو CSV'}</strong>
              <span className="directory-hint">حتى 5000 صف و5 ميغابايت. يكفي عمود واحد لرقم الهاتف، والصف الأول للعناوين.</span>
              {fileInput}
            </label>
          </>
        )}
        {error && <Alert tone="critical">{error}</Alert>}
      </div>
    </PageModule>
  );
}
