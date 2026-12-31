import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Save,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  downloadUserFileBlob,
  saveExcelWorkbookBlob,
  type UserFileItem,
} from '../../../core/api/files.api';
import { formatArabicDateTime } from '../../../core/utils/format';
import { Badge, Button } from '../../../ui';
import { loadLuckysheetAssets } from '../services/luckysheet-loader';
import {
  convertCsvBlobToXlsxBlob,
  convertOleOrXlsBlobToXlsxBlob,
  exportLuckysheetToXlsxBlob,
} from '../utils/luckysheet-export';

export type AutoSaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export interface ExcelEditorModalProps {
  file: UserFileItem;
  onUpdated: (updated: UserFileItem) => void;
  onClose: () => void;
}

export default function ExcelEditorModal({
  file,
  onUpdated,
  onClose,
}: ExcelEditorModalProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [loadingText, setLoadingText] = useState('جاري تحميل محرر الإكسيل...');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<AutoSaveState>('idle');
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [savedNotification, setSavedNotification] = useState(false);
  const [copySecurityWarning, setCopySecurityWarning] = useState<string | null>(null);
  const [currentFile, setCurrentFile] = useState<UserFileItem>(file);

  const fileRef = useRef<UserFileItem>(file);
  const onUpdatedRef = useRef(onUpdated);
  const hasUnsavedRef = useRef(false);
  const editRevisionRef = useRef(0);
  const savedRevisionRef = useRef(0);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);
  const isClosingRef = useRef(false);
  const autoSaveTimerRef = useRef<number | null>(null);
  const copyWarningTimerRef = useRef<number | null>(null);
  const savedNotifTimerRef = useRef<number | null>(null);

  useEffect(() => {
    fileRef.current = currentFile;
  }, [currentFile]);

  useEffect(() => {
    onUpdatedRef.current = onUpdated;
  }, [onUpdated]);

  const triggerSecurityWarning = useCallback((message: string) => {
    setCopySecurityWarning(message);
    if (copyWarningTimerRef.current) {
      window.clearTimeout(copyWarningTimerRef.current);
    }
    copyWarningTimerRef.current = window.setTimeout(() => {
      setCopySecurityWarning(null);
    }, 4000);
  }, []);

  const commitActiveCellEditor = useCallback(async () => {
    if (!window.luckysheet) return;
    const inputBox = document.getElementById('luckysheet-input-box');
    const isEditingCell =
      inputBox && window.getComputedStyle(inputBox).display !== 'none';

    if (typeof window.luckysheet.exitEditMode === 'function') {
      try {
        window.luckysheet.exitEditMode();
      } catch {
        // ignore if no cell is actively editing
      }
    }

    if (isEditingCell) {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
    }
  }, []);

  const executeAutoSave = useCallback(async (): Promise<boolean> => {
    if (inFlightSaveRef.current) return inFlightSaveRef.current;

    const runSaveLoop = async (): Promise<boolean> => {
      const active = fileRef.current;
      if (!active || !window.luckysheet) return false;

      setAutoSaveStatus('saving');
      setIsSaving(true);

      let lastOk = true;
      try {
        do {
          await commitActiveCellEditor();
          if (autoSaveTimerRef.current) {
            window.clearTimeout(autoSaveTimerRef.current);
            autoSaveTimerRef.current = null;
          }
          const targetRevision = editRevisionRef.current;
          const sheets = window.luckysheet.getAllSheets();
          if (!Array.isArray(sheets) || sheets.length === 0) {
            throw new Error('لا توجد أوراق عمل صالحة للحفظ');
          }
          const xlsxBlob = await exportLuckysheetToXlsxBlob(sheets);
          const updated = await saveExcelWorkbookBlob(active.id, xlsxBlob);

          savedRevisionRef.current = Math.max(savedRevisionRef.current, targetRevision);
          setCurrentFile(updated);
          onUpdatedRef.current(updated);
        } while (editRevisionRef.current > savedRevisionRef.current);

        hasUnsavedRef.current = false;
        const formatted = new Date().toLocaleTimeString('ar-EG', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        });
        setLastSavedTime(formatted);
        setAutoSaveStatus('saved');
        lastOk = true;
      } catch {
        setAutoSaveStatus('error');
        lastOk = false;
      } finally {
        setIsSaving(false);
        inFlightSaveRef.current = null;
      }
      return lastOk;
    };

    const promise = runSaveLoop();
    inFlightSaveRef.current = promise;
    return promise;
  }, [commitActiveCellEditor]);

  const scheduleAutoSave = useCallback(() => {
    editRevisionRef.current += 1;
    hasUnsavedRef.current = true;
    setAutoSaveStatus('pending');
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      void executeAutoSave();
    }, 2500);
  }, [executeAutoSave]);

  // Security & beforeunload listeners
  useEffect(() => {
    const onClipboardCopyCapture = (e: ClipboardEvent) => {
      if (!window.luckysheet) return;
      try {
        const selectSave = window.luckysheet.getluckysheet_select_save?.();
        if (!selectSave || selectSave.length === 0) return;

        const firstRange = selectSave[0];
        if (!firstRange?.row || !firstRange?.column) return;

        const rowCount = Math.abs(firstRange.row[1] - firstRange.row[0]) + 1;
        const colCount = Math.abs(firstRange.column[1] - firstRange.column[0]) + 1;
        const totalCells = rowCount * colCount;

        if (totalCells > 1 || selectSave.length > 1) {
          e.preventDefault();
          e.stopImmediatePropagation();

          const focusRow = firstRange.row_focus ?? firstRange.row[0];
          const focusCol = firstRange.column_focus ?? firstRange.column[0];
          const cell = window.luckysheet.getCellValue(focusRow, focusCol) as
            | { m?: unknown; v?: unknown }
            | string
            | number
            | null;

          let singleCellText = '';
          if (cell != null) {
            if (typeof cell === 'object') {
              singleCellText =
                cell.m != null ? String(cell.m) : cell.v != null ? String(cell.v) : '';
            } else {
              singleCellText = String(cell);
            }
          }

          if (e.clipboardData) {
            e.clipboardData.clearData();
            e.clipboardData.setData('text/plain', singleCellText);
          } else if (navigator.clipboard) {
            navigator.clipboard.writeText(singleCellText).catch(() => {});
          }

          triggerSecurityWarning(
            'تم نسخ خلية واحدة فقط. النسخ المتعدد للخلايا معطل لحماية بيانات العملاء والشركة.',
          );
        }
      } catch {
        // ignore clipboard inspection errors
      }
    };

    const onSpreadsheetKeydown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        const activeEl = document.activeElement;
        const isInput =
          activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement;
        if (!isInput) {
          e.preventDefault();
          e.stopPropagation();
          triggerSecurityWarning(
            'التحديد الشامل للجدول معطل لحماية بيانات النظام ومنع السحب الجماعي.',
          );
        }
      }
    };

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    document.addEventListener('copy', onClipboardCopyCapture, true);
    document.addEventListener('keydown', onSpreadsheetKeydown, true);
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      document.removeEventListener('copy', onClipboardCopyCapture, true);
      document.removeEventListener('keydown', onSpreadsheetKeydown, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [triggerSecurityWarning]);

  // Load Luckysheet & workbook on mount
  useEffect(() => {
    let cancelled = false;

    async function boot() {
      try {
        setLoadingText('جاري تحميل حزمة Luckysheet...');
        await loadLuckysheetAssets();
        if (cancelled) return;

        setLoadingText('جاري جلب محتوى ملف الإكسيل...');
        const rawBlob = await downloadUserFileBlob(file.id);
        if (cancelled) return;

        if (!rawBlob || rawBlob.size === 0) {
          throw new Error('الملف فارغ ولا يحتوي على بيانات.');
        }

        const head = new Uint8Array(await rawBlob.slice(0, 4).arrayBuffer());
        const isZipArchive = head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b;
        const isLegacyOleXls =
          head.length >= 4 &&
          head[0] === 0xd0 &&
          head[1] === 0xcf &&
          head[2] === 0x11 &&
          head[3] === 0xe0;

        let workbookBlob = rawBlob;
        if (!isZipArchive) {
          const previewText = (await rawBlob.slice(0, 1024).text()).trimStart();
          const mimeLow = (rawBlob.type || '').toLowerCase();
          const extLow = (file.extension || '').toLowerCase();

          if (isLegacyOleXls) {
            workbookBlob = await convertOleOrXlsBlobToXlsxBlob(rawBlob);
            if (cancelled) return;
          } else if (mimeLow.includes('application/json') || previewText.startsWith('{')) {
            let serverMsg = 'تعذر تحميل محتوى ملف الإكسيل من الخادم.';
            try {
              const parsed = JSON.parse(await rawBlob.text()) as { message?: string };
              if (parsed?.message) serverMsg = parsed.message;
            } catch {
              // keep default message
            }
            throw new Error(serverMsg);
          } else if (
            (previewText.startsWith('<!') || previewText.toLowerCase().startsWith('<html')) &&
            !previewText.toLowerCase().includes('<table')
          ) {
            throw new Error('تعذر تحميل ملف الإكسيل من الخادم (استجابة HTML غير صالحة).');
          } else if (extLow === 'csv' || mimeLow.includes('csv')) {
            workbookBlob = await convertCsvBlobToXlsxBlob(rawBlob);
            if (cancelled) return;
          } else {
            workbookBlob = await convertOleOrXlsBlobToXlsxBlob(rawBlob);
            if (cancelled) return;
          }
        }

        setLoadingText('جاري معالجة الجداول والخلايا...');
        if (!window.LuckyExcel || !window.luckysheet) {
          throw new Error('مكتبة LuckyExcel غير محملة بالشكل الصحيح');
        }

        const safeFileName = file.display_name.toLowerCase().endsWith('.xlsx')
          ? file.display_name
          : `${file.display_name}.xlsx`;
        const nativeFile = new File([workbookBlob], safeFileName, {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        });

        await new Promise<void>((resolve, reject) => {
          let finished = false;
          const failSafeTimer = window.setTimeout(() => {
            if (!finished) {
              finished = true;
              reject(new Error('تعذر تحليل ملف الإكسيل داخل المحرر (تأكد من سلامة صيغة .xlsx).'));
            }
          }, 15000);

          window.LuckyExcel!.transformExcelToLucky(
            nativeFile,
            (exportJson) => {
              if (finished) return;
              window.clearTimeout(failSafeTimer);
              if (cancelled) {
                finished = true;
                resolve();
                return;
              }
              if (!exportJson.sheets || exportJson.sheets.length === 0) {
                finished = true;
                reject(new Error('لم يتم العثور على أوراق عمل داخل ملف الإكسيل'));
                return;
              }

              try {
                window.luckysheet?.destroy?.();
              } catch {
                // safe destroy
              }
              const mountEl = document.getElementById('luckysheet-editor-container');
              if (mountEl) {
                mountEl.innerHTML = '';
              }

              const done = () => {
                if (!finished) {
                  finished = true;
                  resolve();
                }
              };

              window.luckysheet!.create({
                container: 'luckysheet-editor-container',
                title: file.display_name,
                lang: 'en',
                showinfobar: false,
                showtoolbar: true,
                showsheetbar: true,
                showstatisticBar: true,
                sheetFormulaBar: true,
                enableAddRow: true,
                enableAddBackTop: false,
                data: exportJson.sheets,
                userInfo: false,
                hook: {
                  workbookCreateAfter: done,
                  cellUpdated: scheduleAutoSave,
                  rowInsertAfter: scheduleAutoSave,
                  rowDeleteAfter: scheduleAutoSave,
                  columnInsertAfter: scheduleAutoSave,
                  columnDeleteAfter: scheduleAutoSave,
                  sheetDelete: scheduleAutoSave,
                  sheetCreateAfter: scheduleAutoSave,
                  sheetRenameAfter: scheduleAutoSave,
                  rangePasteBefore: () => window.setTimeout(scheduleAutoSave, 200),
                  userEdit: scheduleAutoSave,
                  updated: scheduleAutoSave,
                },
              });

              window.setTimeout(done, 300);
            },
            (err) => {
              if (finished) return;
              finished = true;
              window.clearTimeout(failSafeTimer);
              reject(new Error(`فشل تحويل ملف الإكسيل: ${String(err)}`));
            },
          );
        });

        if (!cancelled) {
          setIsLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setIsLoading(false);
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'حدث خطأ أثناء تحميل محرر الإكسيل أو قراءة الملف',
          );
        }
      }
    }

    void boot();

    return () => {
      cancelled = true;
      if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
      if (copyWarningTimerRef.current) window.clearTimeout(copyWarningTimerRef.current);
      if (savedNotifTimerRef.current) window.clearTimeout(savedNotifTimerRef.current);
      try {
        window.luckysheet?.destroy?.();
      } catch {
        // safe destroy
      }
    };
  }, [file.id, file.display_name, scheduleAutoSave]);

  const handleManualSave = async () => {
    await commitActiveCellEditor();
    editRevisionRef.current += 1;
    hasUnsavedRef.current = true;
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const ok = await executeAutoSave();
    if (ok) {
      setSavedNotification(true);
      if (savedNotifTimerRef.current) window.clearTimeout(savedNotifTimerRef.current);
      savedNotifTimerRef.current = window.setTimeout(() => {
        setSavedNotification(false);
      }, 3500);
    }
  };

  const handleSafeClose = async () => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    try {
      await commitActiveCellEditor();
      editRevisionRef.current += 1;
      hasUnsavedRef.current = true;
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (await executeAutoSave()) onClose();
    } finally {
      isClosingRef.current = false;
    }
  };

  return (
    <div className="files-editor-backdrop" dir="rtl" role="dialog" aria-modal="true" aria-label={currentFile.display_name}>
      <header className="files-editor-header">
        <div className="files-editor-meta">
          <div className="files-editor-icon" aria-hidden="true">
            <FileSpreadsheet size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="files-editor-title-row">
              <span className="files-editor-title">{currentFile.display_name}</span>
              <Badge tone="positive" dot={false}>
                محرر Luckysheet
              </Badge>
            </div>
            <div className="files-editor-subtitle">
              آخر تعديل: {formatArabicDateTime(currentFile.updated_at)}
            </div>
          </div>
        </div>

        <div className="files-editor-status">
          {autoSaveStatus === 'saving' && (
            <Badge tone="info">
              <Loader2 size={13} className="files-spin" />
              <span>جاري الحفظ تلقائياً...</span>
            </Badge>
          )}
          {autoSaveStatus === 'pending' && (
            <Badge tone="warning">تعديلات قيد الحفظ...</Badge>
          )}
          {autoSaveStatus === 'saved' && (
            <Badge tone="positive" dot={false}>
              <CheckCircle2 size={13} />
              <span>تم الحفظ تلقائياً ({lastSavedTime})</span>
            </Badge>
          )}
          {autoSaveStatus === 'error' && (
            <button
              type="button"
              className="files-autosave-retry"
              onClick={handleManualSave}
              title="انقر للمحاولة اليدوية فوراً"
            >
              <RefreshCw size={13} />
              <span>تعذر الحفظ التلقائي — أعد المحاولة</span>
            </button>
          )}
          {autoSaveStatus === 'idle' && lastSavedTime && (
            <Badge tone="neutral" dot={false}>
              <Cloud size={13} />
              <span>تم الحفظ تلقائياً ({lastSavedTime})</span>
            </Badge>
          )}
          {savedNotification && (
            <Badge tone="positive" dot={false}>
              <CheckCircle2 size={13} />
              <span>تم حفظ التعديلات في النظام!</span>
            </Badge>
          )}
        </div>

        <div className="files-editor-actions">
          <Button
            variant="primary"
            size="sm"
            icon={<Save size={15} />}
            loading={isSaving}
            disabled={isLoading || isSaving}
            onClick={handleManualSave}
          >
            حفظ في النظام
          </Button>
          <button
            type="button"
            className="stripe-icon-close"
            onClick={handleSafeClose}
            aria-label="إغلاق المحرر"
            title="إغلاق المحرر"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="files-editor-body" dir="ltr">
        {isLoading && (
          <div className="files-editor-overlay" dir="rtl">
            <div className="files-editor-state-icon is-loading">
              <Loader2 size={26} className="files-spin" />
            </div>
            <p className="files-editor-state-title">{loadingText}</p>
            <p className="files-editor-state-sub">
              يتم الآن تجهيز محرر Luckysheet وقراءة خلايا الإكسيل...
            </p>
          </div>
        )}

        {errorMessage && (
          <div className="files-editor-overlay" dir="rtl">
            <div className="files-editor-state-icon is-error">
              <AlertTriangle size={28} />
            </div>
            <h4 className="files-editor-state-title">تعذر تحميل أو قراءة الملف</h4>
            <p className="files-editor-state-sub">{errorMessage}</p>
            <Button variant="primary" size="md" onClick={onClose}>
              العودة إلى الملفات
            </Button>
          </div>
        )}

        <div id="luckysheet-editor-container" className="files-luckysheet-mount" />

        {copySecurityWarning && (
          <div className="files-security-toast" dir="rtl" role="status">
            <ShieldAlert size={18} className="files-security-toast-icon" />
            <div className="files-security-toast-text">
              <strong>حماية بيانات الشركة:</strong>
              <span>{copySecurityWarning}</span>
            </div>
            <button
              type="button"
              className="files-security-toast-close"
              onClick={() => setCopySecurityWarning(null)}
              aria-label="إغلاق التنبيه"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
