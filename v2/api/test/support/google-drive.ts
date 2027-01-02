import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ConfigService } from '@nestjs/config';
import { FOLDER_TYPE, GoogleDriveClient } from '../../src/modules/drive/google-drive.client';

const SCOPE = 'https://www.googleapis.com/auth/drive';
export const ROOT = 'root-id';

interface StoredFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  modifiedTime: string;
  trashed: boolean;
  content: Buffer;
  capabilities: { canEdit: boolean; canAddChildren: boolean; canTrash: boolean };
}

const bytesOf = async (request: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
};

/** Behaves like the parts of Google Drive that the CRM uses, with two files a page. */
export async function googleDriveServer() {
  const all = { canEdit: true, canAddChildren: true, canTrash: true };
  const files = new Map<string, StoredFile>();
  const changes: string[] = [];
  const state = {
    requests: [] as string[],
    isRevoked: false,
    withoutDrive: false,
    withContacts: false,
    /** Earlier places in the list of changes are no longer known. */
    forgotten: 0,
    /** Answers the next request that contains `match` with this. */
    fail: null as { status: number; reason: string; match: string } | null,
  };
  let count = 0;
  let clock = Date.parse('2027-01-01T00:00:00Z');
  const touch = (file: StoredFile) => {
    file.modifiedTime = new Date((clock += 1000)).toISOString();
    changes.push(file.id);
    return file;
  };
  const isTrashed = (file: StoredFile): boolean => file.trashed || (file.parents ?? []).some((id) => files.has(id) && isTrashed(files.get(id)!));
  const shown = (file: StoredFile) => {
    const { content, ...rest } = file;
    return {
      ...rest, trashed: isTrashed(file), webViewLink: `https://drive.test/${file.id}`,
      ...(file.mimeType.startsWith('application/vnd.google-apps.') ? {} : { size: String(content.length) }),
    };
  };
  const add = (name: string, values: Partial<StoredFile> = {}) => {
    const file: StoredFile = {
      id: `file-${++count}`, name, mimeType: 'text/plain', parents: [ROOT], modifiedTime: '', trashed: false,
      content: Buffer.from(name), capabilities: { ...all }, ...values,
    };
    files.set(file.id, file);
    return touch(file);
  };
  files.set(ROOT, { id: ROOT, name: 'My Drive', mimeType: FOLDER_TYPE, modifiedTime: new Date(clock).toISOString(), trashed: false, content: Buffer.alloc(0), capabilities: { ...all } });

  let url = '';
  const uploads = new Map<string, { id?: string; name?: string; parents?: string[]; mimeType: string }>();
  const server = createServer((request, response) => {
    void bytesOf(request).then((bytes) => {
      const { method = '', url: path = '' } = request;
      const address = new URL(path, 'http://google.test');
      const query = address.searchParams;
      const answer = (status: number, content?: unknown, headers: Record<string, string> = {}) =>
        response.writeHead(status, { 'content-type': 'application/json', ...headers })
          .end(Buffer.isBuffer(content) ? content : content === undefined ? undefined : JSON.stringify(content));
      const refuse = (status: number, reason: string) => answer(status, { error: { code: status, errors: [{ reason }] } });
      state.requests.push(`${method} ${decodeURIComponent(path)}`);

      if (path === '/token') {
        const values = new URLSearchParams(bytes.toString());
        if (values.has('refresh_token')) return state.isRevoked ? answer(400, { error: 'invalid_grant' }) : answer(200, { access_token: 'access', expires_in: 3600 });
        state.isRevoked = false;
        return answer(200, {
          access_token: 'access', refresh_token: 'refresh', scope: `openid email${state.withoutDrive ? '' : ` ${SCOPE}`}${state.withContacts ? ' https://www.googleapis.com/auth/contacts' : ''}`,
          id_token: `x.${Buffer.from(JSON.stringify({ email: values.get('code') })).toString('base64url')}.x`,
        });
      }
      if (path === '/revoke') {
        state.isRevoked = true;
        return answer(200, {});
      }
      if (state.isRevoked) return answer(401);
      if (state.fail && `${method} ${path}`.includes(state.fail.match)) {
        const { status, reason } = state.fail;
        state.fail = null;
        return refuse(status, reason);
      }

      if (address.pathname === '/changes/startPageToken') return answer(200, { startPageToken: String(changes.length) });
      if (address.pathname === '/changes') {
        const from = Number(query.get('pageToken'));
        if (from < state.forgotten) return refuse(410, 'gone');
        const page = changes.slice(from, from + 2);
        const next = from + page.length;
        return answer(200, {
          changes: [...new Set(page)].map((id) => (files.has(id) ? { fileId: id, removed: false, file: shown(files.get(id)!) } : { fileId: id, removed: true })),
          ...(next < changes.length ? { nextPageToken: String(next) } : { newStartPageToken: String(next) }),
        });
      }
      if (address.pathname.startsWith('/session/')) {
        const { id, name, parents, mimeType } = uploads.get(address.pathname)!;
        if (!id) return answer(200, shown(add(name!, { parents, mimeType, content: bytes })));
        const file = files.get(id)!;
        file.content = bytes;
        return answer(200, shown(touch(file)));
      }
      const [, , id] = address.pathname.replace(/^\/upload/, '').split('/');
      const body = bytes.length ? JSON.parse(bytes.toString()) : {};
      if (address.pathname.startsWith('/upload')) {
        const session = `/session/${uploads.size}`;
        uploads.set(session, { ...body, id, mimeType: String(request.headers['x-upload-content-type']) });
        return answer(200, undefined, { location: url + session });
      }
      if (!id && method === 'GET') {
        const parent = /'([^']+)' in parents/.exec(query.get('q')!)?.[1];
        // The Drive itself is not in the list.
        const list = [...files.values()].filter((file) => file.id !== ROOT && !isTrashed(file) && (!parent || file.parents?.includes(parent)));
        const from = Number(query.get('pageToken') ?? 0);
        return answer(200, { files: list.slice(from, from + 2).map(shown), ...(list.length > from + 2 ? { nextPageToken: String(from + 2) } : {}) });
      }
      if (!id) return answer(200, shown(add(body.name, { ...body, content: Buffer.alloc(0) })));
      const file = files.get(id === 'root' ? ROOT : id);
      if (!file) return refuse(404, 'notFound');
      if (method === 'PATCH') {
        Object.assign(file, body);
        if (query.has('addParents')) file.parents = [query.get('addParents')!];
        return answer(200, shown(touch(file)));
      }
      if (address.pathname.endsWith('/export')) return answer(200, Buffer.from(`${file.name} as ${query.get('mimeType')}`));
      if (query.get('alt') === 'media') return answer(200, file.content);
      return answer(200, shown(file));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    state,
    files,
    /** What someone does at Google. */
    add,
    folder: (name: string, values: Partial<StoredFile> = {}) => add(name, { mimeType: FOLDER_TYPE, ...values }),
    edit: (file: StoredFile, values: Partial<StoredFile>) => touch(Object.assign(file, values)),
    erase: (file: StoredFile) => {
      files.delete(file.id);
      changes.push(file.id);
    },
    forgetChanges: () => {
      state.forgotten = changes.length + 1;
      changes.push(ROOT, ROOT);
    },
    client: (config: ConfigService): GoogleDriveClient =>
      new (class extends GoogleDriveClient {
        protected override tokenUrl = `${url}/token`;
        protected override revokeUrl = `${url}/revoke`;
        protected override apiUrl = url;
        protected override uploadUrl = `${url}/upload`;
      })(config),
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(resolve);
    }),
  };
}
