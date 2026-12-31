import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** Encrypts text with AES-256-GCM. Changed or foreign text does not decrypt, but throws. */
export class SecretBox {
  private readonly key: Buffer;

  /** `key`: 32 random bytes in base64. */
  constructor(key: string | undefined) {
    this.key = Buffer.from(key ?? '', 'base64');
    if (this.key.length !== 32)
      throw new Error('WHATSAPP_ENCRYPTION_KEY must be 32 random bytes in base64 (openssl rand -base64 32)');
  }

  encrypt(text: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const bytes = Buffer.concat([cipher.update(text), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64');
  }

  decrypt(value: string): string {
    const bytes = Buffer.from(value, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString();
  }
}
