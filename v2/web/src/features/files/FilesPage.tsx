import { useCallback, useEffect, useMemo, useState, lazy, Suspense } from 'react';
import {
  FileSpreadsheet,
  FolderOpen,
  LayoutGrid,
  List,
  Lock,
  MoreHorizontal,
  UploadCloud,
} from 'lucide-react';
import {
  categorizeFile,
  createBlankExcelFile,
  deleteUserFile,
  formatFileSize,
  getAdminAllFiles,
  getMyFiles,
  getUsersFilesSummary,
  renameUserFile,
  uploadUserFiles,
  type FileCategory,
  type FileScopeTab,
  type UserFileItem,
  type UserFileSummary,
} from '../../core/api/files.api';
import { useAuth } from '../../core/context/AuthContext';
import { formatArabicDate, normalizeSearchText } from '../../core/utils/format';
import {
  ActionMenu,
  Alert,
  Avatar,
  Badge,
  Button,
  PageModule,
  SearchField,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../ui';
import { buildFileMenuItems, FileCard, getFileKindToneClass } from './components/FileCard';
import {
  CreateExcelModal,
  DeleteFileModal,
  RenameFileModal,
  UploadFilesModal,
} from './components/FileModals';

const ExcelEditorModal = lazy(() => import('./components/ExcelEditorModal'));

type ViewMode = 'grid' | 'table';

export function FilesPage() {
  const { user } = useAuth();
  const isAdmin = user?.role?.toLowerCase() === 'admin';

  const [files, setFiles] = useState<UserFileItem[]>([]);
  const [usersSummary, setUsersSummary] = useState<UserFileSummary[]>([]);
  const [activeTab, setActiveTab] = useState<FileScopeTab>('my');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<FileCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');

  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [isCreatingExcel, setIsCreatingExcel] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [createExcelOpen, setCreateExcelOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<UserFileItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserFileItem | null>(null);
  const [excelTarget, setExcelTarget] = useState<UserFileItem | null>(null);

  const loadFiles = useCallback(async (tab: FileScopeTab, targetUserId: string | null) => {
    setIsLoading(true);
    setError(null);
    try {
      const list =
        tab === 'admin'
          ? await getAdminAllFiles(targetUserId ? { userId: targetUserId } : undefined)
          : await getMyFiles();
      setFiles(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء تحميل الملفات');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadSummary = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const summary = await getUsersFilesSummary();
      setUsersSummary(summary);
    } catch {
      // summary is auxiliary for admin filter chips
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadFiles(activeTab, selectedUserId);
  }, [activeTab, selectedUserId, loadFiles]);

  useEffect(() => {
    if (isAdmin) {
      void loadSummary();
    }
  }, [isAdmin, loadSummary]);

  const stats = useMemo(() => {
    let excelCount = 0;
    let pdfCount = 0;
    let imagesCount = 0;
    let otherCount = 0;
    let totalBytes = 0;

    for (const f of files) {
      const cat = categorizeFile(f);
      if (cat === 'excel') excelCount++;
      else if (cat === 'pdf') pdfCount++;
      else if (cat === 'images') imagesCount++;
      else otherCount++;
      totalBytes += Number(f.size_bytes) || 0;
    }

    return {
      totalCount: files.length,
      excelCount,
      pdfCount,
      imagesCount,
      otherCount,
      totalSizeFormatted: formatFileSize(totalBytes),
    };
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = normalizeSearchText(searchQuery);
    return files.filter((f) => {
      if (selectedCategory !== 'all' && categorizeFile(f) !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        normalizeSearchText(f.display_name).includes(q) ||
        normalizeSearchText(f.original_name).includes(q) ||
        normalizeSearchText(f.owner?.name || '').includes(q)
      );
    });
  }, [files, selectedCategory, searchQuery]);

  const handleTabChange = (nextTab: FileScopeTab) => {
    setActiveTab(nextTab);
    setSelectedUserId(null);
    if (nextTab === 'admin') {
      void loadSummary();
    }
  };

  const handleUpload = async (incomingFiles: File[], targetUserId?: string): Promise<boolean> => {
    setIsUploading(true);
    setError(null);
    try {
      const created = await uploadUserFiles(incomingFiles, targetUserId);
      const shouldAppendToCurrentList =
        activeTab === 'my'
          ? !targetUserId || targetUserId === user?.id
          : !selectedUserId || !targetUserId || selectedUserId === targetUserId;

      if (shouldAppendToCurrentList) {
        setFiles((prev) => [...created, ...prev]);
      }
      setUploadOpen(false);
      if (activeTab === 'admin' || isAdmin) {
        void loadSummary();
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل رفع الملفات');
      return false;
    } finally {
      setIsUploading(false);
    }
  };

  const handleCreateExcel = async (name: string) => {
    setIsCreatingExcel(true);
    setError(null);
    try {
      const targetUserId = activeTab === 'admin' ? selectedUserId || undefined : undefined;
      const created = await createBlankExcelFile(name, targetUserId);
      setFiles((prev) => [created, ...prev]);
      setCreateExcelOpen(false);
      setExcelTarget(created);
      if (activeTab === 'admin') {
        void loadSummary();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل إنشاء ملف الإكسيل');
    } finally {
      setIsCreatingExcel(false);
    }
  };

  const handleRename = async (fileId: string, newName: string): Promise<boolean> => {
    setError(null);
    try {
      const updated = await renameUserFile(fileId, newName);
      setFiles((prev) => prev.map((f) => (f.id === fileId ? updated : f)));
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل تعديل اسم الملف');
      return false;
    }
  };

  const handleDelete = async (fileId: string): Promise<boolean> => {
    setError(null);
    try {
      await deleteUserFile(fileId);
      setFiles((prev) => prev.filter((f) => f.id !== fileId));
      if (activeTab === 'admin') {
        void loadSummary();
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل حذف الملف');
      return false;
    }
  };

  const categoryTabs: Array<{ id: FileCategory; label: string; count: number }> = [
    { id: 'all', label: 'الكل', count: stats.totalCount },
    { id: 'excel', label: 'Excel', count: stats.excelCount },
    { id: 'pdf', label: 'PDF', count: stats.pdfCount },
    { id: 'images', label: 'الصور', count: stats.imagesCount },
    { id: 'other', label: 'أخرى', count: stats.otherCount },
  ];

  return (
    <div className="files-page" dir="rtl">
      {/* Header */}
      <div className="dash-header">
        <div>
          <h1 className="dash-title">مدير الملفات</h1>
          <p className="dash-subtitle">
            مساحة التخزين السحابية لإدارة الملفات وجداول الإكسيل التفاعلية (Luckysheet)
          </p>
        </div>

        <div className="files-header-actions">
          <Button
            variant="secondary"
            size="md"
            icon={<FileSpreadsheet size={16} style={{ color: 'var(--stripe-positive-dot)' }} />}
            onClick={() => setCreateExcelOpen(true)}
          >
            إنشاء إكسيل جديد
          </Button>
          <Button
            variant="primary"
            size="md"
            icon={<UploadCloud size={16} />}
            onClick={() => setUploadOpen(true)}
          >
            رفع ملف جديد
          </Button>
        </div>
      </div>

      {/* Admin Scope Switcher */}
      {isAdmin && (
        <div className="files-admin-bar">
          <div className="segmented-tabs" role="tablist" aria-label="نطاق الملفات">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'my'}
              className={`segmented-tab ${activeTab === 'my' ? 'active' : ''}`}
              onClick={() => handleTabChange('my')}
            >
              ملفاتي الشخصية
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'admin'}
              className={`segmented-tab ${activeTab === 'admin' ? 'active' : ''}`}
              onClick={() => handleTabChange('admin')}
            >
              ملفات الفريق (إدارة الأدمن)
            </button>
          </div>
        </div>
      )}

      {/* Admin Users Filter Chips */}
      {isAdmin && activeTab === 'admin' && (
        <PageModule
          title="تصفية ملفات المستخدمين"
          subtitle="يمكنك استعراض وإدارة ورفع ملفات مباشرة لأي موظف في الفريق"
        >
          <div className="files-users-ribbon">
            <button
              type="button"
              className={`files-user-chip ${selectedUserId === null ? 'active' : ''}`}
              onClick={() => setSelectedUserId(null)}
            >
              <span>كافة المستخدمين</span>
              <span className="files-user-chip-count tabular-nums">{stats.totalCount}</span>
            </button>

            {usersSummary.map((u) => (
              <button
                key={u.id}
                type="button"
                className={`files-user-chip ${selectedUserId === u.id ? 'active' : ''}`}
                onClick={() => setSelectedUserId(u.id)}
              >
                <Avatar name={u.name} size="sm" />
                <span className="files-user-chip-name">{u.name}</span>
                <span className="files-user-chip-count tabular-nums">{u.fileCount}</span>
              </button>
            ))}
          </div>
        </PageModule>
      )}

      {/* KPI Strip */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">إجمالي الملفات</span>
          <span className="kpi-value tabular-nums">{stats.totalCount}</span>
          <span className="kpi-meta">ملف محفوظ سحابياً</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">ملفات Excel</span>
          <span className="kpi-value tabular-nums">{stats.excelCount}</span>
          <span className="kpi-meta">قابلة للتعديل في Luckysheet</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">مستندات PDF</span>
          <span className="kpi-value tabular-nums">{stats.pdfCount}</span>
          <span className="kpi-meta">مستندات وملفات عقود</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">المساحة المستخدمة</span>
          <span className="kpi-value tabular-nums" dir="ltr" style={{ textAlign: 'start' }}>
            {stats.totalSizeFormatted}
          </span>
          <span className="kpi-meta">الحد الأقصى للرفع 50MB للملف</span>
        </div>
      </div>

      {error && <Alert tone="critical">{error}</Alert>}

      {/* Main Content Module */}
      <PageModule
        noPadding={viewMode === 'table' && !isLoading && filteredFiles.length > 0}
        headerAction={
          <div className="files-toolbar">
            <div className="segmented-tabs" role="tablist" aria-label="تصنيف الملفات">
              {categoryTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selectedCategory === tab.id}
                  className={`segmented-tab ${selectedCategory === tab.id ? 'active' : ''}`}
                  onClick={() => setSelectedCategory(tab.id)}
                >
                  <span>{tab.label}</span>
                  <span className="files-tab-count tabular-nums">({tab.count})</span>
                </button>
              ))}
            </div>

            <div className="files-toolbar-end">
              <div className="files-search-wrap">
                <SearchField
                  value={searchQuery}
                  onChange={setSearchQuery}
                  placeholder={activeTab === 'admin' ? 'بحث باسم الملف أو الموظف...' : 'بحث باسم الملف...'}
                />
              </div>

              <div className="segmented-tabs" role="group" aria-label="طريقة العرض">
                <button
                  type="button"
                  className={`segmented-tab ${viewMode === 'grid' ? 'active' : ''}`}
                  onClick={() => setViewMode('grid')}
                  title="عرض كبطاقات"
                  aria-label="عرض كبطاقات"
                >
                  <LayoutGrid size={15} />
                </button>
                <button
                  type="button"
                  className={`segmented-tab ${viewMode === 'table' ? 'active' : ''}`}
                  onClick={() => setViewMode('table')}
                  title="عرض كجدول"
                  aria-label="عرض كجدول"
                >
                  <List size={15} />
                </button>
              </div>
            </div>
          </div>
        }
      >
        {isLoading ? (
          <div className="files-grid" aria-busy="true" aria-label="جاري تحميل الملفات">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="file-card file-card-skeleton">
                <div className="file-skel-top">
                  <div className="file-skel-icon" />
                  <div className="file-skel-lines">
                    <span className="file-skel-line is-w70" />
                    <span className="file-skel-line is-w45" />
                  </div>
                </div>
                <div className="file-skel-line is-w100" />
              </div>
            ))}
          </div>
        ) : filteredFiles.length === 0 ? (
          <div className="files-empty">
            <div className="files-empty-icon" aria-hidden="true">
              <FolderOpen size={28} />
            </div>
            <h3 className="files-empty-title">لا توجد ملفات متطابقة</h3>
            <p className="files-empty-sub">
              {files.length === 0
                ? 'ابدأ برفع ملفاتك أو إنشاء جدول إكسيل جديد من الأزرار أعلاه.'
                : 'لم يتم العثور على ملفات مطابقة للبحث أو التصنيف المحدد.'}
            </p>
            <div className="files-empty-actions">
              {(searchQuery || selectedCategory !== 'all') && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategory('all');
                  }}
                >
                  إعادة ضبط الفلاتر
                </Button>
              )}
              <Button
                variant="primary"
                size="sm"
                icon={<UploadCloud size={15} />}
                onClick={() => setUploadOpen(true)}
              >
                رفع ملف الآن
              </Button>
            </div>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="files-grid">
            {filteredFiles.map((file) => (
              <FileCard
                key={file.id}
                file={file}
                showOwner={activeTab === 'admin'}
                onOpenExcel={setExcelTarget}
                onRename={setRenameTarget}
                onDelete={setDeleteTarget}
              />
            ))}
          </div>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell>الملف</TableHeaderCell>
                <TableHeaderCell>النوع والحجم</TableHeaderCell>
                {activeTab === 'admin' && <TableHeaderCell>المالك</TableHeaderCell>}
                <TableHeaderCell>تاريخ الرفع</TableHeaderCell>
                <TableHeaderCell align="end">إجراءات</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {filteredFiles.map((file) => (
                <TableRow
                  key={file.id}
                  onClick={file.is_excel ? () => setExcelTarget(file) : undefined}
                >
                  <TableCell>
                    <div className="files-table-name-cell">
                      <span className={`file-kind-dot ${getFileKindToneClass(file)}`} />
                      <span className="files-table-title">{file.display_name}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="file-card-meta">
                      <span className="file-ext-chip" dir="ltr">
                        {(file.extension || 'FILE').toUpperCase()}
                      </span>
                      <span className="tabular-nums" dir="ltr">
                        {formatFileSize(file.size_bytes)}
                      </span>
                    </div>
                  </TableCell>
                  {activeTab === 'admin' && (
                    <TableCell>
                      {file.owner ? (
                        <span className="files-table-owner">{file.owner.name}</span>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  )}
                  <TableCell>
                    <span className="tabular-nums" style={{ color: 'var(--stripe-ink-muted)' }}>
                      {formatArabicDate(file.created_at)}
                    </span>
                  </TableCell>
                  <TableCell align="end">
                    <div className="files-table-actions" onClick={(e) => e.stopPropagation()}>
                      {file.is_excel ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<FileSpreadsheet size={14} style={{ color: 'var(--stripe-positive-dot)' }} />}
                          onClick={() => setExcelTarget(file)}
                        >
                          محرر Excel
                        </Button>
                      ) : (
                        <Badge tone="neutral" dot={false} icon={<Lock size={12} />}>
                          سحابي محمي
                        </Badge>
                      )}
                      <ActionMenu
                        iconOnly
                        size="sm"
                        icon={<MoreHorizontal size={16} />}
                        triggerClassName="stripe-row-action-btn"
                        ariaLabel="إجراءات"
                        items={buildFileMenuItems(file, {
                          onOpenExcel: setExcelTarget,
                          onRename: setRenameTarget,
                          onDelete: setDeleteTarget,
                        })}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </PageModule>

      {/* Dialogs */}
      <UploadFilesModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        isAdmin={isAdmin}
        usersSummary={usersSummary}
        initialTargetUserId={activeTab === 'admin' ? selectedUserId || '' : ''}
        isUploading={isUploading}
        onUpload={handleUpload}
      />

      <CreateExcelModal
        open={createExcelOpen}
        onClose={() => setCreateExcelOpen(false)}
        isCreating={isCreatingExcel}
        onCreate={handleCreateExcel}
      />

      <RenameFileModal
        file={renameTarget}
        onClose={() => setRenameTarget(null)}
        onSave={handleRename}
      />

      <DeleteFileModal
        file={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />

      {excelTarget && (
        <Suspense
          fallback={
            <div className="files-editor-backdrop" dir="rtl">
              <div className="files-editor-overlay">
                <p className="files-editor-state-title">جاري تجهيز محرر الإكسيل...</p>
              </div>
            </div>
          }
        >
          <ExcelEditorModal
            file={excelTarget}
            onUpdated={(updated) => {
              setFiles((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
              setExcelTarget(updated);
            }}
            onClose={() => setExcelTarget(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
