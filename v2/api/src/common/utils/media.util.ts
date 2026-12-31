import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { fileStore } from '../storage';

export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;

const extensions: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
  'video/mp4': '.mp4', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'application/pdf': '.pdf',
};
/** Types that a browser shows without running anything in them. */
const viewable = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|webm|3gpp)|audio\/[\w.+-]+|application\/pdf)$/;

const baseMime = (mime: string) => mime.split(';')[0].trim().toLowerCase();

/** The type a file is served with. Anything that could run in the browser is served as plain data. */
export const servedMime = (mime?: string | null): string =>
  mime && viewable.test(baseMime(mime)) ? baseMime(mime) : 'application/octet-stream';

/** Where a file of a conversation is kept. */
export const mediaPath = (file: string): string => `media/${path.basename(file)}`;

/** Stores a file under a random name and returns the name. */
export async function storeMedia(bytes: Buffer, mime: string, originalName = ''): Promise<string> {
  const own = path.extname(originalName).toLowerCase();
  const extension = extensions[baseMime(mime)] ?? (/^\.[a-z0-9]{1,8}$/.test(own) ? own : '.bin');
  const file = `${randomUUID()}${extension}`;
  await fileStore().write(mediaPath(file), bytes);
  return file;
}

/** The type of an image that WhatsApp can show, read from its content and not from its name. */
export function imageMime(bytes: Buffer): 'image/jpeg' | 'image/png' | null {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png';
  return null;
}
