import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { checkedName, type FileStore, type StoredFile } from './file-store';

/** The first part of every key, so that the files of v2 stay together. */
const AREA = createHash('sha256').update('hala-crm-v2').digest('hex').slice(0, 24);

/** Files above this size are uploaded one after another, because each needs its size again in memory. */
const LARGE_BYTES = 5 * 1024 * 1024;

/** The endpoints take keys of this form only: three IDs of 24 hexadecimal digits and `original`. */
export function storageKey(file: string): string {
  const digest = createHash('sha256').update(checkedName(file)).digest('hex');
  return `${AREA}/${digest.slice(0, 24)}/${digest.slice(24, 48)}/original`;
}

/** Files behind the private PHP endpoints in `v2/deploy/hostinger`. */
export class HostingerStore implements FileStore {
  private readonly base: string;
  private lastLarge: Promise<unknown> = Promise.resolve();

  constructor(url: string, private readonly secret: string) {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(hostname))
      throw new Error('HOSTINGER_STORAGE_API_URL must use HTTPS');
    if (secret.length < 32) throw new Error('HOSTINGER_STORAGE_API_KEY must have at least 32 characters');
    this.base = url.replace(/\/+$/, '');
  }

  async write(file: string, bytes: Buffer): Promise<void> {
    const key = storageKey(file);
    if (bytes.length <= LARGE_BYTES) return this.upload(key, bytes);
    const turn = this.lastLarge.then(() => this.upload(key, bytes));
    this.lastLarge = turn.catch(() => undefined);
    return turn;
  }

  private async upload(key: string, bytes: Buffer): Promise<void> {
    const form = new FormData();
    form.set('file', new Blob([bytes as Uint8Array<ArrayBuffer>]), 'original');
    form.set('key', key);
    const response = await this.request('upload.php', { method: 'POST', body: form });
    const saved = response.ok ? ((await response.json()) as { key?: string }) : null;
    if (saved?.key !== key) throw new Error(`File storage refused a file (${response.status})`);
  }

  async read(file: string): Promise<Buffer | null> {
    const response = await this.fetchFile(file);
    return response && Buffer.from(await response.arrayBuffer());
  }

  async open(file: string): Promise<StoredFile | null> {
    const response = await this.fetchFile(file);
    if (!response) return null;
    const size = Number(response.headers.get('content-length')) || undefined;
    // A compressed answer has another length than the file it holds.
    const isCompressed = response.headers.has('content-encoding');
    return { stream: Readable.fromWeb(response.body as ReadableStream), size: isCompressed ? undefined : size };
  }

  async remove(file: string): Promise<void> {
    const response = await this.request(`files.php?key=${storageKey(file)}`, { method: 'DELETE' });
    await response.body?.cancel();
    if (!response.ok && response.status !== 404) throw new Error(`File storage did not delete a file (${response.status})`);
  }

  private async fetchFile(file: string): Promise<Response | null> {
    const response = await this.request(`files.php?key=${storageKey(file)}`, {});
    if (response.ok && response.body) return response;
    // A missing endpoint is also a 404, so only the endpoint's own answer means that there is no file.
    const { error } = (await response.json().catch(() => ({}))) as { error?: string };
    if (response.status === 404 && error === 'file_not_found') return null;
    throw new Error(`File storage did not return a file (${response.status})`);
  }

  private request(address: string, init: RequestInit): Promise<Response> {
    return fetch(`${this.base}/${address}`, {
      ...init,
      headers: { authorization: `Bearer ${this.secret}` },
      signal: AbortSignal.timeout(120_000),
    });
  }
}
