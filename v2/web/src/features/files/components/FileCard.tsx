import {
  Edit3,
  File,
  FileArchive,
  FileAudio,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Image as ImageIcon,
  Lock,
  MoreHorizontal,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import {
  categorizeFile,
  formatFileSize,
  type UserFileItem,
} from '../../../core/api/files.api';
import { formatArabicDate } from '../../../core/utils/format';
import { ActionMenu, Badge, Button, type ActionMenuItem } from '../../../ui';

export interface FileCardProps {
  file: UserFileItem;
  showOwner?: boolean;
  onOpenExcel: (file: UserFileItem) => void;
  onRename: (file: UserFileItem) => void;
  onDelete: (file: UserFileItem) => void;
}

function renderFileGlyph(file: UserFileItem) {
  const cat = categorizeFile(file);
  if (cat === 'excel') return <FileSpreadsheet size={20} />;
  if (cat === 'pdf') return <FileText size={20} />;
  if (cat === 'images') return <ImageIcon size={20} />;

  const ext = (file.extension || '').toLowerCase();
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return <FileArchive size={20} />;
  if (['mp3', 'wav', 'ogg', 'opus', 'm4a'].includes(ext)) return <FileAudio size={20} />;
  if (['mp4', 'mkv', 'mov', 'webm'].includes(ext)) return <FileVideo size={20} />;
  if (['doc', 'docx', 'txt', 'csv'].includes(ext)) return <FileText size={20} />;
  return <File size={20} />;
}

export function getFileKindToneClass(file: UserFileItem): string {
  const cat = categorizeFile(file);
  if (cat === 'excel') return 'is-excel';
  if (cat === 'pdf') return 'is-pdf';
  if (cat === 'images') return 'is-image';
  return 'is-other';
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'مدير',
  sales_supervisor: 'مشرف',
  sales_rep: 'مبيعات',
  tech_support: 'دعم فني',
};

export function buildFileMenuItems(
  file: UserFileItem,
  handlers: {
    onOpenExcel: (file: UserFileItem) => void;
    onRename: (file: UserFileItem) => void;
    onDelete: (file: UserFileItem) => void;
  },
): ActionMenuItem[] {
  return [
    ...(file.is_excel
      ? [
          {
            id: 'open-excel',
            label: 'تعديل في Luckysheet',
            icon: <FileSpreadsheet size={15} />,
            onSelect: () => handlers.onOpenExcel(file),
          },
        ]
      : []),
    {
      id: 'rename',
      label: 'إعادة التسمية',
      icon: <Edit3 size={15} />,
      onSelect: () => handlers.onRename(file),
    },
    {
      id: 'delete',
      label: 'حذف نهائي',
      icon: <Trash2 size={15} style={{ color: 'var(--stripe-critical-dot)' }} />,
      onSelect: () => handlers.onDelete(file),
    },
  ];
}

export function FileCard({
  file,
  showOwner = false,
  onOpenExcel,
  onRename,
  onDelete,
}: FileCardProps) {
  const menuItems = buildFileMenuItems(file, { onOpenExcel, onRename, onDelete });

  return (
    <article className={`file-card ${file.is_excel ? 'is-excel-card' : ''}`}>
      <div className="file-card-top">
        <div className="file-card-identity">
          <div className={`file-kind-badge ${getFileKindToneClass(file)}`} aria-hidden="true">
            {renderFileGlyph(file)}
          </div>
          <div className="file-card-title-wrap">
            <h3 className="file-card-name" title={file.display_name}>
              {file.display_name}
            </h3>
            <div className="file-card-meta">
              <span className="file-ext-chip" dir="ltr">
                {(file.extension || 'FILE').toUpperCase()}
              </span>
              <span aria-hidden="true">•</span>
              <span className="tabular-nums" dir="ltr">
                {formatFileSize(file.size_bytes)}
              </span>
            </div>
          </div>
        </div>

        <ActionMenu
          iconOnly
          size="sm"
          icon={<MoreHorizontal size={16} />}
          label="خيارات الملف"
          items={menuItems}
        />
      </div>

      {showOwner && file.owner && (
        <div className="file-card-owner">
          <UserIcon size={13} style={{ color: 'var(--stripe-brand)', flexShrink: 0 }} />
          <span className="file-card-owner-name">{file.owner.name}</span>
          <span className="file-card-owner-role">
            ({ROLE_LABELS[file.owner.role] || file.owner.role})
          </span>
        </div>
      )}

      <div className="file-card-footer">
        <span className="file-card-date tabular-nums">
          {formatArabicDate(file.created_at)}
        </span>

        {file.is_excel ? (
          <Button
            variant="secondary"
            size="sm"
            icon={<FileSpreadsheet size={14} style={{ color: 'var(--stripe-positive-dot)' }} />}
            onClick={() => onOpenExcel(file)}
          >
            محرر Excel
          </Button>
        ) : (
          <Badge tone="neutral" dot={false} icon={<Lock size={12} />}>
            سحابي محمي
          </Badge>
        )}
      </div>
    </article>
  );
}
