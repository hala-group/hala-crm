import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { fileStore } from '../storage';
import { imageExtension } from './image.util';

/** Stores the logo of an invoice and returns its path under the API address. It becomes PNG, because the PDF cannot show WEBP. */
export async function storeLogo(content: Buffer): Promise<string> {
  if (!imageExtension(content)) throw new BadRequestException('الشعار يجب أن يكون بصيغة PNG أو JPG أو WEBP');
  let png: Buffer;
  try {
    png = await sharp(content, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
  } catch {
    throw new BadRequestException('تعذرت قراءة ملف الشعار؛ جرّب صورة أخرى');
  }
  const name = `${randomUUID()}.png`;
  await fileStore().write(`logos/${name}`, png);
  return `/tenants/logos/${name}`;
}

const fileOf = (url: string) => `logos/${path.basename(url)}`;

export const readLogo = async (url: string | null): Promise<Buffer | null> => url ? fileStore().read(fileOf(url)) : null;

export async function removeLogo(url: string | null): Promise<void> {
  if (url) await fileStore().remove(fileOf(url));
}
