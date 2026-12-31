import { useRef, useState, type DragEvent } from 'react';
import { Download, FileSpreadsheet, Trash2, UploadCloud } from 'lucide-react';
import {
  bulkImportLeads,
  downloadLeadsTemplate,
  type BulkImportLeadsResult,
} from '../../../core/api/leads.api';
import { apiErrorMessage } from '../../../core/api/client';
import type { TeamUser } from '../../../core/api/users.api';
import { useDomains } from '../../../core/context/DomainContext';
import { Alert, Button, Divider, Modal, Select } from '../../../ui';
import { DomainSelect } from '../../domains/DomainSelect';

export interface BulkImportLeadsModalProps {
  open: boolean;
  users: TeamUser[];
  onClose: () => void;
  onSuccess: () => void;
}

function formatFileSize(bytes: number): string {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB'];
  const i = Math.min(2, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

export function BulkImportLeadsModal({
  open,
  users,
  onClose,
  onSuccess,
}: BulkImportLeadsModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { defaultId, canWork } = useDomains();
  const [chosenDomainId, setChosenDomainId] = useState<string | null>(null);
  const domainId = chosenDomainId ?? defaultId;
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [defaultAssignedTo, setDefaultAssignedTo] = useState('unassigned');
  const [defaultStage, setDefaultStage] = useState('new');
  const [isDownloading, setIsDownloading] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkImportLeadsResult | null>(null);

  const assignees = users.filter((u) => canWork(u, domainId));
  const assignedTo = assignees.some((u) => u.id === defaultAssignedTo) ? defaultAssignedTo : 'unassigned';

  const handleClose = () => {
    setSelectedFile(null);
    setChosenDomainId(null);
    setResult(null);
    setError(null);
    onClose();
  };

  const validateAndSetFile = (file: File) => {
    setError(null);
    const name = file.name.toLowerCase();
    if (!name.endsWith('.xlsx')) {
      setError('يرجى اختيار ملف إكسيل بصيغة .xlsx؛ الملف القديم .xls افتحه في إكسيل واحفظه بهذه الصيغة.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError('حجم الملف كبير جداً. الحد الأقصى 25 ميغابايت.');
      return;
    }
    setSelectedFile(file);
  };

  const handleDownloadTemplate = async () => {
    setIsDownloading(true);
    setError(null);
    try {
      const blob = await downloadLeadsTemplate();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'hala-leads-template.xlsx';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      setError('تعذّر تحميل القالب، حاول مرة أخرى.');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleImport = async () => {
    if (!selectedFile) return;
    setIsImporting(true);
    setError(null);

    const formData = new FormData();
    formData.append('file', selectedFile);
    if (domainId) formData.append('domain_id', domainId);
    if (assignedTo !== 'unassigned') {
      formData.append('default_assigned_to', assignedTo);
    }
    if (defaultStage) {
      formData.append('default_stage', defaultStage);
    }

    try {
      const res = await bulkImportLeads(formData);
      setResult(res);
      onSuccess();
    } catch (err) {
      setError(apiErrorMessage(err, 'فشل استيراد الملف. تأكد من مطابقة الأعمدة للقالب القياسي.'));
    } finally {
      setIsImporting(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files?.length) {
      validateAndSetFile(e.dataTransfer.files[0]);
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="استيراد عملاء من إكسيل"
      subtitle="رفع قائمة عملاء دفعة واحدة"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={handleClose}>
            {result ? 'إغلاق' : 'إلغاء'}
          </Button>
          {selectedFile && !result && (
            <Button
              variant="primary"
              size="sm"
              loading={isImporting}
              disabled={isImporting}
              onClick={handleImport}
            >
              {isImporting ? 'جاري الاستيراد...' : 'بدء الاستيراد'}
            </Button>
          )}
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {error && <Alert tone="critical">{error}</Alert>}

        {/* Step 1: Download Template */}
        <div className="import-template-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <FileSpreadsheet size={18} style={{ color: 'var(--stripe-brand)', flexShrink: 0 }} />
            <div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>قالب الإكسيل القياسي</div>
              <div style={{ fontSize: 12, color: 'var(--stripe-ink-muted)' }}>
                حمّل القالب واملأ البيانات بنفس الأعمدة؛ أسماء المجالات والخدمات في الورقة الثانية
              </div>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={isDownloading}
            onClick={handleDownloadTemplate}
            icon={<Download size={14} />}
          >
            تحميل القالب
          </Button>
        </div>

        {!result ? (
          <>
            <Divider />

            <DomainSelect
              label="المجال الافتراضي"
              noneLabel="كل صف يحدد مجاله"
              value={domainId}
              onChange={setChosenDomainId}
            />

            {/* Step 2: Default Options */}
            <div className="import-options-grid">
              <Select
                label="المسؤول الافتراضي"
                value={assignedTo}
                onChange={setDefaultAssignedTo}
                options={[
                  { value: 'unassigned', label: 'غير معيّن' },
                  ...assignees.map((u) => ({ value: u.id, label: u.name })),
                ]}
              />

              <Select
                label="المرحلة الأولية"
                value={defaultStage}
                onChange={setDefaultStage}
                options={[
                  { value: 'new', label: 'جديد' },
                  { value: 'interested', label: 'مهتم' },
                  { value: 'negotiation', label: 'تفاوض' },
                ]}
              />
            </div>

            {/* Step 3: File Dropzone */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) validateAndSetFile(file);
              }}
            />

            {!selectedFile ? (
              <div
                className="import-dropzone"
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                }}
              >
                <UploadCloud size={24} style={{ color: 'var(--stripe-brand)' }} />
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  اسحب ملف الإكسيل هنا أو انقر للاختيار
                </div>
                <div style={{ fontSize: 12, color: 'var(--stripe-ink-muted)' }}>
                  يدعم ملفات .xlsx حتى 25MB
                </div>
              </div>
            ) : (
              <div className="import-template-row">
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {selectedFile.name}
                  </div>
                  <div className="ltr tabular-nums" style={{ fontSize: 12, color: 'var(--stripe-ink-muted)', textAlign: 'start' }}>
                    {formatFileSize(selectedFile.size)}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isImporting}
                  onClick={() => {
                    setSelectedFile(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  icon={<Trash2 size={15} />}
                />
              </div>
            )}
          </>
        ) : (
          /* Step 4: Result Report */
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Alert tone="positive" title="اكتملت معالجة الملف">
              تم استيراد {result.importedCount} عميل من أصل {result.totalProcessed} سجل.
            </Alert>

            <div className="import-result-grid">
              <div className="import-stat">
                <span className="import-stat-num tabular-nums">{result.totalProcessed}</span>
                <span className="import-stat-label">الإجمالي</span>
              </div>
              <div className="import-stat">
                <span className="import-stat-num tabular-nums" style={{ color: 'var(--stripe-positive-fg)' }}>
                  {result.importedCount}
                </span>
                <span className="import-stat-label">تم الاستيراد</span>
              </div>
              <div className="import-stat">
                <span className="import-stat-num tabular-nums" style={{ color: 'var(--stripe-warning-fg)' }}>
                  {result.skippedCount}
                </span>
                <span className="import-stat-label">مكرر</span>
              </div>
              <div className="import-stat">
                <span className="import-stat-num tabular-nums" style={{ color: 'var(--stripe-critical-fg)' }}>
                  {result.failedCount}
                </span>
                <span className="import-stat-label">أخطاء</span>
              </div>
            </div>

            {result.errors?.length > 0 && (
              <div className="import-errors-box">
                {result.errors.map((err, i) => (
                  <div key={i}>• {err}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
