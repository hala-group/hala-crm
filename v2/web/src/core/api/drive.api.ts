import { apiDownloadBlob, apiRequest } from './client';

export type DriveProblem = 'access' | 'setup' | 'connection';
export type DriveLevel = 'view' | 'edit' | 'manage';

export interface DriveStatus {
  /** Whether the server is set up for Google Drive. */
  is_available: boolean;
  connection: {
    google_email?: string; problem: DriveProblem | null; is_listed: boolean; synced_at: string | null;
    /** Only for administrators. Null while customers are not put into the contacts of the account. */
    contacts?: { problem: DriveProblem | null; synced_at: string | null } | null;
  } | null;
}

export interface DriveItem {
  id: string;
  name: string;
  mime_type: string;
  is_folder: boolean;
  size: number | null;
  modified_at: string | null;
  can_open: boolean;
  can_add: boolean;
  can_rename: boolean;
  can_replace: boolean;
  can_move: boolean;
  can_delete: boolean;
  /** The form in which a document of Google is sent: `pdf` or `xlsx`. */
  export_as: string | null;
  /** Only for administrators. */
  has_own_access?: boolean;
  web_link?: string | null;
}

export interface DriveListing {
  folder: DriveItem | null;
  path: { id: string; name: string }[];
  items: DriveItem[];
  is_cut: boolean;
}

export interface DriveGrant {
  user_id?: string;
  role?: string;
  level: DriveLevel;
}

export interface DriveAccess {
  is_inherited: boolean;
  from: { id: string; name: string } | null;
  grants: DriveGrant[];
}

const send = <T>(path: string, method: string, body?: object) =>
  apiRequest<T>(`/drive${path}`, { method, ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}) });

export const getDriveStatus = () => send<DriveStatus>('/google', 'GET');
/** The address of the Google page on which the administrator allows the access. */
export const startDrive = (contacts: boolean) =>
  send<{ url: string }>('/google/start', 'POST', { origin: window.location.origin, contacts });
/** The contacts that are already at Google stay there. */
export const stopDriveContacts = () => send<DriveStatus>('/google/contacts', 'DELETE');
export const finishDrive = (code: string, state: string) => send<DriveStatus>('/google/finish', 'POST', { code, state });
export const disconnectDrive = () => send<{ is_revoked: boolean }>('/google', 'DELETE');

export const getDriveItems = (folder_id?: string, search?: string) =>
  apiRequest<DriveListing>('/drive/items', { params: { folder_id, search } });
export const createDriveFolder = (parent_id: string, name: string) => send<DriveItem>('/folders', 'POST', { parent_id, name });
export const changeDriveItem = (id: string, changes: { name?: string; parent_id?: string }) => send<DriveItem>(`/items/${id}`, 'PATCH', changes);
export const deleteDriveItem = (id: string) => send<{ success: true }>(`/items/${id}`, 'DELETE');
export const downloadDriveItem = (id: string) => apiDownloadBlob(`/drive/items/${id}/content`);

export function uploadToDrive(parentId: string, files: File[]): Promise<DriveItem[]> {
  const form = new FormData();
  // First, because the server reads the parts in their order.
  form.append('parent_id', parentId);
  files.forEach((file) => form.append('files', file));
  return send<DriveItem[]>('/upload', 'POST', form);
}

/** Refused when the file changed since `item` was loaded. */
export function replaceDriveFile(item: DriveItem, file: File): Promise<DriveItem> {
  const form = new FormData();
  form.append('modified_at', item.modified_at ?? '');
  form.append('file', file);
  return send<DriveItem>(`/items/${item.id}/content`, 'PUT', form);
}

export const getDriveAccess = (id: string) => send<DriveAccess>(`/items/${id}/access`, 'GET');
export const setDriveAccess = (id: string, access: Pick<DriveAccess, 'is_inherited' | 'grants'>) =>
  send<DriveAccess>(`/items/${id}/access`, 'PUT', access);
