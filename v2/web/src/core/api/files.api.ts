import { apiDownloadBlob, apiRequest } from './client';

export interface UserFileItem {
  id: string;
  tenant_id: string;
  owner_id: string;
  uploaded_by_id: string;
  original_name: string;
  display_name: string;
  stored_name: string;
  mime_type: string;
  extension: string;
  size_bytes: number;
  is_excel: boolean;
  storage_rel_path?: string;
  created_at: string;
  updated_at: string;
  owner?: {
    id: string;
    name: string;
    email: string;
    role: string;
  };
  uploaded_by?: {
    id: string;
    name: string;
    email: string;
  };
}

export interface UserFileSummary {
  id: string;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  fileCount: number;
  totalSizeBytes: number;
}

export interface FileFilterParams {
  userId?: string;
  search?: string;
  isExcel?: boolean;
  extension?: string;
}

export type FileCategory = 'all' | 'excel' | 'pdf' | 'images' | 'other';
export type FileScopeTab = 'my' | 'admin';

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg']);

/**
 * Decodes Latin-1 mojibake Arabic filenames back to UTF-8 when needed.
 */
export function fixMojibakeFileName(name: string): string {
  if (!name) return '';
  for (let i = 0; i < name.length; i++) {
    if (name.charCodeAt(i) > 255) return name;
  }
  if (!/[\x80-\xFF]/.test(name)) return name;
  try {
    const bytes = Uint8Array.from(name, (c) => c.charCodeAt(0));
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    if (!decoded.includes('\uFFFD')) {
      return decoded;
    }
  } catch {
    // keep original name
  }
  return name;
}

export function normalizeUserFile(file: UserFileItem): UserFileItem {
  const fixedDisplay = fixMojibakeFileName(file.display_name);
  const fixedOriginal = fixMojibakeFileName(file.original_name);
  if (fixedDisplay !== file.display_name || fixedOriginal !== file.original_name) {
    return {
      ...file,
      display_name: fixedDisplay,
      original_name: fixedOriginal,
    };
  }
  return file;
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

export function categorizeFile(file: UserFileItem): Exclude<FileCategory, 'all'> {
  if (file.is_excel) return 'excel';
  const ext = (file.extension || '').toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (IMAGE_EXTENSIONS.has(ext)) return 'images';
  return 'other';
}

function buildFilterParams(filter?: FileFilterParams): Record<string, string | undefined> | undefined {
  if (!filter) return undefined;
  return {
    userId: filter.userId || undefined,
    search: filter.search || undefined,
    isExcel: filter.isExcel !== undefined ? String(filter.isExcel) : undefined,
    extension: filter.extension || undefined,
  };
}

export async function uploadUserFiles(
  files: File[],
  targetUserId?: string,
): Promise<UserFileItem[]> {
  const formData = new FormData();
  files.forEach((f) => formData.append('files', f));
  if (targetUserId) {
    formData.append('targetUserId', targetUserId);
  }
  const res = await apiRequest<UserFileItem[]>('/files/upload', {
    method: 'POST',
    body: formData,
  });
  return Array.isArray(res) ? res.map(normalizeUserFile) : [];
}

export async function createBlankExcelFile(
  name: string,
  targetUserId?: string,
): Promise<UserFileItem> {
  const res = await apiRequest<UserFileItem>('/files/create-excel', {
    method: 'POST',
    body: JSON.stringify({ name, targetUserId }),
  });
  return normalizeUserFile(res);
}

export async function getMyFiles(filter?: FileFilterParams): Promise<UserFileItem[]> {
  const res = await apiRequest<UserFileItem[]>('/files/my', {
    method: 'GET',
    params: buildFilterParams(filter),
  });
  return Array.isArray(res) ? res.map(normalizeUserFile) : [];
}

export async function getAdminAllFiles(filter?: FileFilterParams): Promise<UserFileItem[]> {
  const res = await apiRequest<UserFileItem[]>('/files/admin/all', {
    method: 'GET',
    params: buildFilterParams(filter),
  });
  return Array.isArray(res) ? res.map(normalizeUserFile) : [];
}

export async function getUsersFilesSummary(): Promise<UserFileSummary[]> {
  const res = await apiRequest<UserFileSummary[]>('/files/admin/users-summary', {
    method: 'GET',
  });
  return Array.isArray(res) ? res : [];
}

export async function downloadUserFileBlob(id: string): Promise<Blob> {
  return apiDownloadBlob(`/files/${id}/download`);
}

export async function renameUserFile(id: string, displayName: string): Promise<UserFileItem> {
  const res = await apiRequest<UserFileItem>(`/files/${id}/rename`, {
    method: 'PATCH',
    body: JSON.stringify({ displayName }),
  });
  return normalizeUserFile(res);
}

export async function deleteUserFile(
  id: string,
): Promise<{ success: boolean; message: string }> {
  return apiRequest<{ success: boolean; message: string }>(`/files/${id}`, {
    method: 'DELETE',
  });
}

export async function saveExcelWorkbookBlob(id: string, file: Blob): Promise<UserFileItem> {
  const formData = new FormData();
  formData.append('file', file, 'workbook.xlsx');
  const res = await apiRequest<UserFileItem>(`/files/${id}/excel-save`, {
    method: 'PUT',
    body: formData,
  });
  return normalizeUserFile(res);
}
