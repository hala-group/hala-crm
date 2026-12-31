import * as fs from 'node:fs';
import * as path from 'node:path';
import { getUploadsBaseDir, resolveUploadedFilePath } from '../utils/storage.util';
import { checkedName, type FileStore, type StoredFile } from './file-store';

/** Files in the uploads folder of this machine. */
export class LocalStore implements FileStore {
  async write(file: string, bytes: Buffer): Promise<void> {
    const target = path.join(getUploadsBaseDir(), checkedName(file));
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.writeFile(target, bytes);
  }

  async read(file: string): Promise<Buffer | null> {
    try {
      return await fs.promises.readFile(resolveUploadedFilePath(checkedName(file)));
    } catch (error: any) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
  }

  async open(file: string): Promise<StoredFile | null> {
    const target = resolveUploadedFilePath(checkedName(file));
    return fs.existsSync(target) ? { path: target } : null;
  }

  async remove(file: string): Promise<void> {
    await fs.promises.rm(resolveUploadedFilePath(checkedName(file)), { force: true });
  }
}
