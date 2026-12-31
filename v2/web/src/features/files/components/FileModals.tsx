import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  FileSpreadsheet,
  Paperclip,
  Plus,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  formatFileSize,
  type UserFileItem,
  type UserFileSummary,
} from '../../../core/api/files.api';
import { Alert, Button, Modal, Select, TextField } from '../../../ui';

const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024;

export interface UploadFilesModalProps {
  open: boolean;
  onClose: () => void;
  isAdmin: boolean;
  usersSummary: UserFileSummary[];
  initialTargetUserId?: string;
  isUploading: boolean;
  onUpload: (files: File[], targetUserId?: string) => Promise<boolean>;
}

export function UploadFilesModal({
  open,
  onClose,
  isAdmin,
  usersSummary,
  initialTargetUserId = '',
  isUploading,
  onUpload,
}: UploadFilesModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [targetUserId, setTargetUserId] = useState(initialTargetUserId);

  useEffect(() => {
    if (open) {
      setTargetUserId(initialTargetUserId);
      setErrorMessage(null);
    }
  }, [open, initialTargetUserId]);

  const userOptions = useMemo(
    () => [
      { value: '', label: 'ملفاتي الشخصية' },
      ...usersSummary.map((u) => ({
        value: u.id,
        label: `${u.name} — ${u.email}`,
      })),
    ],
    [usersSummary],
  );

  const handleIncomingFiles = (files: File[]) => {
    setErrorMessage(null);
    const valid: File[] = [];
    for (const f of files) {
      if (f.size > MAX_FILE_SIZE_BYTES) {
        setErrorMessage(`الملف "${f.name}" يتجاوز الحد الأقصى المسموح (50 ميجابايت).`);
        return;
      }
      valid.push(f);
    }
    setSelectedFiles((prev) => [...prev, ...valid]);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer?.files?.length) {
      handleIncomingFiles(Array.from(e.dataTransfer.files));
    }
  };

  const handleSubmit = async () => {
    if (selectedFiles.length === 0 || isUploading) return;
    const ok = await onUpload(selectedFiles, targetUserId || undefined);
    if (ok) {
      setSelectedFiles([]);
    }
  };

  const handleSafeClose = () => {
    if (!isUploading) {
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleSafeClose}
      title="رفع ملفات جديدة"
      subtitle="الحد الأقصى للملف الواحد: 50 ميجابايت"
      footer={
        <>
          <Button variant="secondary" onClick={handleSafeClose} disabled={isUploading}>
            إلغاء
          </Button>
          <Button
            variant="primary"
            icon={<Upload size={15} />}
            loading={isUploading}
            disabled={selectedFiles.length === 0 || isUploading}
            onClick={handleSubmit}
          >
            بدء الرفع ({selectedFiles.length})
          </Button>
        </>
      }
    >
      <div className="files-modal-stack">
        {isAdmin && usersSummary.length > 0 && (
          <Select
            label="تحديد المستخدم المستهدف (اختياري للأدمن)"
            value={targetUserId}
            onChange={setTargetUserId}
            options={userOptions}
            searchable={usersSummary.length > 6}
            searchPlaceholder="ابحث عن موظف..."
          />
        )}

        <div
          className={`files-dropzone ${isDragging ? 'is-dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDragging(false);
          }}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) {
                handleIncomingFiles(Array.from(e.target.files));
                e.target.value = '';
              }
            }}
          />
          <div className="files-dropzone-icon" aria-hidden="true">
            <UploadCloud size={24} />
          </div>
          <p className="files-dropzone-title">
            اسحب وأفلت الملفات هنا، أو <span className="files-dropzone-link">تصفح من جهازك</span>
          </p>
          <p className="files-dropzone-sub">
            يدعم كافة أنواع الملفات: إكسيل (xlsx, csv)، مستندات PDF، صور، وغيرها
          </p>
        </div>

        {selectedFiles.length > 0 && (
          <div className="files-selected-box">
            <div className="files-selected-head">
              <span>الملفات المحددة ({selectedFiles.length})</span>
              <button
                type="button"
                className="files-clear-all-btn"
                onClick={() => {
                  setSelectedFiles([]);
                  setErrorMessage(null);
                }}
              >
                إلغاء الكل
              </button>
            </div>
            <div className="files-selected-list">
              {selectedFiles.map((f, idx) => {
                const isSpreadsheet = /\.(xlsx?|csv)$/i.test(f.name);
                return (
                  <div key={`${f.name}-${idx}`} className="files-selected-row">
                    <div className="files-selected-info">
                      {isSpreadsheet ? (
                        <FileSpreadsheet size={16} style={{ color: 'var(--stripe-positive-dot)' }} />
                      ) : (
                        <Paperclip size={16} style={{ color: 'var(--stripe-brand)' }} />
                      )}
                      <span className="files-selected-name">{f.name}</span>
                      <span className="files-selected-size tabular-nums" dir="ltr">
                        {formatFileSize(f.size)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="stripe-clear-btn"
                      aria-label={`إزالة ${f.name}`}
                      onClick={() =>
                        setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {errorMessage && <Alert tone="critical">{errorMessage}</Alert>}
      </div>
    </Modal>
  );
}

export interface CreateExcelModalProps {
  open: boolean;
  onClose: () => void;
  isCreating: boolean;
  onCreate: (name: string) => Promise<void>;
}

export function CreateExcelModal({
  open,
  onClose,
  isCreating,
  onCreate,
}: CreateExcelModalProps) {
  const [name, setName] = useState('جدول بيانات جديد');

  useEffect(() => {
    if (open) {
      setName('جدول بيانات جديد');
    }
  }, [open]);

  const trimmed = name.trim();

  const handleSubmit = async () => {
    if (!trimmed || isCreating) return;
    await onCreate(trimmed);
  };

  return (
    <Modal
      open={open}
      onClose={isCreating ? () => {} : onClose}
      title="إنشاء جدول إكسيل جديد"
      subtitle="سيتم إنشاء ملف .xlsx فارغ ومزود بورقة عمل جاهزة في محرر Luckysheet"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isCreating}>
            إلغاء
          </Button>
          <Button
            variant="primary"
            icon={<Plus size={15} />}
            loading={isCreating}
            disabled={!trimmed || isCreating}
            onClick={handleSubmit}
          >
            إنشاء وفتح في المحرر
          </Button>
        </>
      }
    >
      <TextField
        label="اسم الملف"
        placeholder="مثال: مبيعات_شهر_نوفمبر"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void handleSubmit();
          }
        }}
        suffixAction={<span className="files-xlsx-suffix" dir="ltr">.xlsx</span>}
        autoFocus
      />
    </Modal>
  );
}

export interface RenameFileModalProps {
  file: UserFileItem | null;
  onClose: () => void;
  onSave: (fileId: string, newName: string) => Promise<boolean>;
}

export function RenameFileModal({ file, onClose, onSave }: RenameFileModalProps) {
  const [newName, setNewName] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (file) {
      setNewName(file.display_name);
    }
  }, [file]);

  const trimmed = newName.trim();

  const handleSave = async () => {
    if (!file || !trimmed || isSaving) return;
    setIsSaving(true);
    const ok = await onSave(file.id, trimmed);
    setIsSaving(false);
    if (ok) onClose();
  };

  return (
    <Modal
      open={Boolean(file)}
      onClose={isSaving ? () => {} : onClose}
      title="إعادة تسمية الملف"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSaving}>
            إلغاء
          </Button>
          <Button
            variant="primary"
            loading={isSaving}
            disabled={!trimmed || isSaving}
            onClick={handleSave}
          >
            حفظ التعديل
          </Button>
        </>
      }
    >
      <TextField
        label="الاسم الظاهر للملف"
        placeholder="أدخل الاسم الجديد..."
        value={newName}
        onChange={(e) => setNewName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void handleSave();
          }
        }}
        autoFocus
      />
    </Modal>
  );
}

export interface DeleteFileModalProps {
  file: UserFileItem | null;
  onClose: () => void;
  onConfirm: (fileId: string) => Promise<boolean>;
}

export function DeleteFileModal({ file, onClose, onConfirm }: DeleteFileModalProps) {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleConfirm = async () => {
    if (!file || isDeleting) return;
    setIsDeleting(true);
    const ok = await onConfirm(file.id);
    setIsDeleting(false);
    if (ok) onClose();
  };

  return (
    <Modal
      open={Boolean(file)}
      onClose={isDeleting ? () => {} : onClose}
      title="حذف الملف نهائياً"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isDeleting}>
            إلغاء
          </Button>
          <Button
            variant="destructive"
            icon={<Trash2 size={15} />}
            loading={isDeleting}
            disabled={isDeleting}
            onClick={handleConfirm}
          >
            حذف الملف
          </Button>
        </>
      }
    >
      <p style={{ margin: 0, color: 'var(--stripe-ink-secondary)', lineHeight: 1.7 }}>
        هل أنت متأكد من رغبتك في حذف الملف{' '}
        <strong style={{ color: 'var(--stripe-ink)' }}>"{file?.display_name}"</strong> نهائياً من
        النظام؟ لا يمكن التراجع عن هذا الإجراء.
      </p>
    </Modal>
  );
}
