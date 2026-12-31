import { NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FileStore } from './file-store';
import { HostingerStore } from './hostinger-store';
import { LocalStore } from './local-store';

let store: FileStore | undefined;

/** Where files are kept, as STORAGE_DRIVER says. The API and the WhatsApp engine must use the same place. */
export function fileStore(): FileStore {
  return (store ??= createStore(process.env));
}

export function createStore(env: NodeJS.ProcessEnv): FileStore {
  const driver = env.STORAGE_DRIVER || 'local';
  if (driver === 'local') return new LocalStore();
  if (driver !== 'hostinger') throw new Error('STORAGE_DRIVER must be "local" or "hostinger"');
  if (!env.HOSTINGER_STORAGE_API_URL || !env.HOSTINGER_STORAGE_API_KEY)
    throw new Error('HOSTINGER_STORAGE_API_URL and HOSTINGER_STORAGE_API_KEY are required when STORAGE_DRIVER is "hostinger"');
  return new HostingerStore(env.HOSTINGER_STORAGE_API_URL, env.HOSTINGER_STORAGE_API_KEY);
}

/** Answers a request with a stored file, or with 404. Its type follows its name unless `headers` gives one. */
export async function sendStored(
  res: Response, file: string, headers: Record<string, string> = {}, missing = 'الملف غير موجود',
): Promise<void> {
  const found = await fileStore().open(file);
  if (!found) throw new NotFoundException(missing);
  res.type(extname(file) || 'bin');
  res.set(headers);
  if ('path' in found) {
    res.sendFile(found.path);
    return;
  }
  if (found.size) res.setHeader('Content-Length', found.size);
  // When either side stops, the connection is closed and the browser sees an incomplete file.
  await pipeline(found.stream, res).catch(() => res.destroy());
}
