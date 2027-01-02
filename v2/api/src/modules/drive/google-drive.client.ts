import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { GoogleClient, GoogleError } from '../../common/google/google-client';

/** All files of the account. Google calls this scope restricted. */
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const CONTENT_TIMEOUT_MS = 5 * 60_000;
export const FOLDER_TYPE = 'application/vnd.google-apps.folder';

const FIELDS = 'id,name,mimeType,parents,size,modifiedTime,trashed,webViewLink,capabilities(canEdit,canAddChildren,canTrash)';

/** A file or folder as Google sends it. */
export interface GoogleFile {
  id: string;
  name?: string;
  mimeType?: string;
  /** Missing when the account cannot open the folder, as with files that were shared alone. */
  parents?: string[];
  size?: string;
  modifiedTime?: string;
  trashed?: boolean;
  webViewLink?: string;
  capabilities?: { canEdit?: boolean; canAddChildren?: boolean; canTrash?: boolean };
}

export interface DriveChange {
  fileId: string;
  removed?: boolean;
  file?: GoogleFile;
}

const quoted = (id: string) => `'${id.replace(/[\\']/g, '\\$&')}'`;

/** The requests to Google Drive. Nothing outside this class knows its addresses. */
@Injectable()
export class GoogleDriveClient extends GoogleClient {
  protected apiUrl = 'https://www.googleapis.com/drive/v3';
  protected uploadUrl = 'https://www.googleapis.com/upload/drive/v3';

  constructor(config: ConfigService) {
    super(config, { id: 'GOOGLE_DRIVE_CLIENT_ID', secret: 'GOOGLE_DRIVE_CLIENT_SECRET', scope: DRIVE_SCOPE });
  }

  /** `root` stands for the Drive itself. */
  file(access: string, id: string): Promise<GoogleFile> {
    return this.call(access, 'GET', `/files/${encodeURIComponent(id)}?${new URLSearchParams({ fields: FIELDS })}`);
  }

  /** A page of everything that is not in the trash, or of what is directly in one folder. */
  async list(access: string, pageToken: string | null, folderId?: string): Promise<{ files: GoogleFile[]; next: string | null }> {
    const query = new URLSearchParams({
      q: `trashed = false${folderId ? ` and ${quoted(folderId)} in parents` : ''}`,
      pageSize: '1000', fields: `nextPageToken,files(${FIELDS})`, ...(pageToken ? { pageToken } : {}),
    });
    const page = await this.call(access, 'GET', `/files?${query}`);
    return { files: page.files ?? [], next: page.nextPageToken ?? null };
  }

  /** The place in the list of changes at which it ends now. */
  async changeToken(access: string): Promise<string> {
    return (await this.call(access, 'GET', '/changes/startPageToken')).startPageToken;
  }

  /** A page of changes. `next` is where to go on; `isEnd` when there are no more for now. */
  async changes(access: string, pageToken: string): Promise<{ changes: DriveChange[]; next: string; isEnd: boolean }> {
    const query = new URLSearchParams({
      pageToken, pageSize: '1000', fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${FIELDS}))`,
    });
    const page = await this.call(access, 'GET', `/changes?${query}`);
    const next = page.nextPageToken ?? page.newStartPageToken;
    if (!next) throw new GoogleError('connection', 'the list has no end');
    return { changes: page.changes ?? [], next, isEnd: !page.nextPageToken };
  }

  createFolder(access: string, name: string, parentId: string): Promise<GoogleFile> {
    return this.call(access, 'POST', `/files?${new URLSearchParams({ fields: FIELDS })}`, { name, mimeType: FOLDER_TYPE, parents: [parentId] });
  }

  /** Renames, moves from one folder to another, or puts into the trash. */
  change(access: string, id: string, values: { name?: string; trashed?: true }, move?: { from: string; to: string }): Promise<GoogleFile> {
    const query = new URLSearchParams({ fields: FIELDS, ...(move ? { addParents: move.to, removeParents: move.from } : {}) });
    return this.call(access, 'PATCH', `/files/${encodeURIComponent(id)}?${query}`, values);
  }

  /** Makes a new file, or a new version of the one with `id`. */
  async upload(access: string, bytes: Buffer, mimeType: string, target: { name: string; parentId: string } | { id: string }): Promise<GoogleFile> {
    const isNew = 'parentId' in target;
    const query = new URLSearchParams({ uploadType: 'resumable', fields: FIELDS });
    const start = await this.open(`${this.uploadUrl}/files${isNew ? '' : `/${encodeURIComponent(target.id)}`}?${query}`, {
      method: isNew ? 'POST' : 'PATCH',
      headers: {
        authorization: `Bearer ${access}`, 'content-type': 'application/json',
        'x-upload-content-type': mimeType, 'x-upload-content-length': String(bytes.length),
      },
      body: JSON.stringify(isNew ? { name: target.name, parents: [target.parentId] } : {}),
    });
    await start.body?.cancel();
    const address = start.headers.get('location');
    if (!address) throw new GoogleError('connection', 'no address for the upload');
    const done = await this.open(address, {
      method: 'PUT', headers: { 'content-type': mimeType }, body: bytes as Uint8Array<ArrayBuffer>,
    });
    return this.bodyOf(done);
  }

  /** The file itself or, with `exportType`, a document of Google in that form. */
  async content(access: string, id: string, exportType?: string): Promise<Readable> {
    const path = exportType ? `/export?${new URLSearchParams({ mimeType: exportType })}` : '?alt=media';
    const response = await this.open(`${this.apiUrl}/files/${encodeURIComponent(id)}${path}`, { headers: { authorization: `Bearer ${access}` } });
    return response.body ? Readable.fromWeb(response.body as ReadableStream) : Readable.from([]);
  }

  /** Other refusals concern one file, for example one that its owner protects. They do not stop the connection. */
  protected override errorOf(status: number, body: any): GoogleError {
    const error = super.errorOf(status, body);
    const isBusy = /rate|limit|quota/i.test(error.detail) && !error.detail.includes('storageQuotaExceeded');
    return status === 403 && error.kind === 'connection' && !isBusy ? new GoogleError('refused', error.detail) : error;
  }

  /** For contents, which take longer and are not JSON. */
  private async open(url: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(CONTENT_TIMEOUT_MS) });
    } catch (error) {
      throw new GoogleError('connection', error instanceof Error ? error.name : 'no answer');
    }
    if (!response.ok) throw this.errorOf(response.status, await this.bodyOf(response));
    return response;
  }
}
