import { addAbortSignal } from 'node:stream';
import { downloadContentFromMessage } from '@whiskeysockets/baileys';
import { MAX_MEDIA_BYTES } from '../../../common/utils/media.util';
import type { MediaSource } from '../whatsapp-provider';

type Location = Pick<MediaSource, 'path' | 'url'>;

/** Fetches and decrypts a file. An expired link is renewed once through `refresh`. */
export async function downloadMedia(source: MediaSource, refresh: () => Promise<Location>, signal: AbortSignal): Promise<Buffer> {
  const read = async ({ path, url }: Location): Promise<Buffer> => {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
    const stream = await downloadContentFromMessage(
      { mediaKey: Buffer.from(source.key, 'base64'), directPath: path, url }, source.kind, { options: { signal: deadline } });
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of addAbortSignal(deadline, stream)) {
      chunks.push(Buffer.from(chunk));
      size += chunk.length;
      if (size > MAX_MEDIA_BYTES) throw new Error('The file is too large');
    }
    return Buffer.concat(chunks);
  };
  try {
    return await read(source);
  } catch (error: any) {
    if (![403, 404, 410].includes(error?.response?.status ?? error?.output?.statusCode)) throw error;
    return read(await refresh());
  }
}
