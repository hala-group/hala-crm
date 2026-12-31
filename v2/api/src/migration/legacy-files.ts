import { readFile } from 'node:fs/promises';
import * as path from 'node:path';

/** Reads files of the current system. */
export type LegacyFiles = (driver: string, key: string) => Promise<Buffer | null>;

/** `null` means that there is no such file. Any other fault is thrown, because it may pass. */
export function legacyFiles(env: NodeJS.ProcessEnv): LegacyFiles {
  return async (driver, key) => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9/_-]*$/.test(key)) return null;
    if (driver === 'local') {
      if (!env.OLD_STORAGE_LOCAL_PATH) throw new Error('OLD_STORAGE_LOCAL_PATH is needed for files kept on a disk');
      return readFile(path.join(env.OLD_STORAGE_LOCAL_PATH, key)).catch((error) => {
        if (error?.code === 'ENOENT') return null;
        throw error;
      });
    }
    if (driver !== 'hostinger') throw new Error(`Files kept in "${driver}" cannot be read`);
    const { OLD_HOSTINGER_STORAGE_API_URL: address, OLD_HOSTINGER_STORAGE_API_KEY: secret } = env;
    if (!address || !secret) throw new Error('OLD_HOSTINGER_STORAGE_API_URL and OLD_HOSTINGER_STORAGE_API_KEY are needed for the files');
    const url = new URL(`${address.replace(/\/+$/, '')}/files.php`);
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname))
      throw new Error('OLD_HOSTINGER_STORAGE_API_URL must use HTTPS');
    url.searchParams.set('key', key);
    const response = await fetch(url, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(120_000) });
    if (response.ok) return Buffer.from(await response.arrayBuffer());
    // A missing endpoint is also a 404, so only the endpoint's own answer means that there is no file.
    const { error } = (await response.json().catch(() => ({}))) as { error?: string };
    if (response.status === 404 && error === 'file_not_found') return null;
    throw new Error(`The old file storage did not return a file (${response.status})`);
  };
}
