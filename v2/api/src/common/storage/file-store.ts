import type { Readable } from 'node:stream';

/** A stored file, ready to be sent: a path on this machine, or a stream from elsewhere. */
export type StoredFile = { path: string } | { stream: Readable; size?: number };

/** Keeps files under names such as `media/<name>`. */
export interface FileStore {
  write(file: string, bytes: Buffer): Promise<void>;
  /** Null when there is no such file. Any other fault is thrown, because it may pass. */
  read(file: string): Promise<Buffer | null>;
  open(file: string): Promise<StoredFile | null>;
  /** Does nothing when there is no such file. */
  remove(file: string): Promise<void>;
}

/** Refuses names that lead out of the store. */
export function checkedName(file: string): string {
  const name = file.replace(/\\/g, '/');
  if (!name || name.startsWith('/') || name.includes(':') || name.split('/').some((part) => !part || part === '.' || part === '..'))
    throw new Error('Invalid file name');
  return name;
}
