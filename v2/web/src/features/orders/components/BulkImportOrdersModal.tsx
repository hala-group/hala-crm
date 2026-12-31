import { useRef, useState, type DragEvent } from 'react';
import { Download, FileSpreadsheet, Trash2, UploadCloud } from 'lucide-react';
import {
  bulkImportHistoricalOrders,
  downloadHistoricalOrdersTemplate,
  type BulkImportOrdersResult,
} from '../../../core/api/orders.api';
import { apiErrorMessage } from '../../../core/api/client';
import { useNewRecordDomain } from '../../../core/context/DomainContext';
import { Alert, Button, Divider, Modal } from '../../../ui';
import { DomainSelect } from '../../domains/DomainSelect';

export interface BulkImportOrdersModalProps {
  open: boolean;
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

export function BulkImportOrdersModal({
  open,
  onClose,
  onSuccess,
}: BulkImportOrdersModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { domainId, setDomainId, isMissing: isDomainMissing } = useNewRecordDomain();
  const [domainTouched, setDomainTouched] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkImportOrdersResult | null>(null);

  const handleClose = () => {
    setSelectedFile(null);
    setDomainId('');
    setDomainTouched(false);
    setResult(null);
    setError(null);
    onClose();
  };

  const validateAndSetFile = (file: File) => {
    setError(null);
    const name = file.name.toLowerCase();
    if (!name.endsWith('.xlsx') && !name.endsWith('.xls')) {
      setError('يرجى اختيار ملف إكسيل صالح بصيغة (.xlsx أو .xls).');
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
      const blob = await downloadHistoricalOrdersTemplate();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'hala_historical_orders_template.xlsx';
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
    setDomainTouched(true);
    if (isDomainMissing) return;
    setIsImporting(true);
    setError(null);
    try {
      const res = await bulkImportHistoricalOrders(selectedFile, domainId);
      setResult(res);
      onSuccess();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر استيراد الملف. تأكد من مطابقة الأعمدة للقالب الرسمي.'));
    } finally {
      setIsImporting(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) validateAndSetFile(file);
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="استيراد الطلبات السابقة (Excel)"
      subtitle="رفع ملف الطلبات القديمة لمتابعتها وتجديد خدماتها"
      footer={
        result ? (
          <Button variant="primary" onClick={handleClose}>
            تم
          </Button>
        ) : (
          <>
            <Button variant="secondary" onClick={handleClose}>
              إلغاء
            </Button>
            <Button
              variant="primary"
              disabled={!selectedFile}
              loading={isImporting}
              onClick={handleImport}
            >
              بدء الاستيراد
            </Button>
          </>
        )
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {error && <Alert tone="critical">{error}</Alert>}

        {result ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Alert tone="positive">
              تمت معالجة {result.totalProcessed} سجل — نجح {result.importedCount}، وفشل{' '}
              {result.failedCount}.
            </Alert>
            {result.errors?.length > 0 && (
              <div className="import-errors-box">
                <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 6 }}>
                  ملاحظات الصفوف المتخطاة:
                </div>
                <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 12 }}>
                  {result.errors.slice(0, 8).map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="import-template-row">
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--stripe-ink)' }}>
                  القالب الرسمي للطلبات السابقة
                </div>
                <div style={{ fontSize: 12, color: 'var(--stripe-ink-muted)' }}>
                  قم بتحميل القالب وتعبئته قبل الرفع لضمان التوافق. تُكتب الخدمات بأسمائها كما هي في الإعدادات.
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                loading={isDownloading}
                onClick={handleDownloadTemplate}
              >
                <Download size={14} />
                <span>تحميل القالب</span>
              </Button>
            </div>

            <Divider />

            <DomainSelect value={domainId} onChange={setDomainId} showError={domainTouched} />

            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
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
                <UploadCloud size={26} style={{ color: 'var(--stripe-brand)' }} />
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  اسحب ملف الإكسيل هنا أو انقر للاختيار
                </div>
                <div style={{ fontSize: 12, color: 'var(--stripe-ink-muted)' }}>
                  يدعم صيغ .xlsx و .xls (حتى 25MB)
                </div>
              </div>
            ) : (
              <div className="import-file-pill">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <FileSpreadsheet size={18} style={{ color: 'var(--stripe-positive-fg)' }} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{selectedFile.name}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--stripe-ink-muted)' }}>
                      {formatFileSize(selectedFile.size)}
                    </div>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedFile(null)}
                  aria-label="إزالة الملف"
                  title="إزالة الملف"
                >
                  <Trash2 size={14} />
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
