import * as bcrypt from 'bcryptjs';
import { argon2, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const argon = promisify(argon2);
/** Written by the system that v2 replaces, with m, t and p in any order. Users brought over from it keep their passwords. */
const legacy = /^\$argon2id\$v=19\$((?:[mtp]=\d+,?){3})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

export const hashPassword = (password: string): Promise<string> => bcrypt.hash(password, 10);

export const isLegacyHash = (hash: string): boolean => legacy.test(hash);

export async function passwordMatches(password: string, hash: string): Promise<boolean> {
  const parts = legacy.exec(hash);
  if (!parts) return bcrypt.compare(password, hash);
  const [, settings, salt, digest] = parts;
  const { m, t, p } = Object.fromEntries(settings.split(',').map((setting) => [setting[0], Number(setting.slice(2))]));
  const expected = Buffer.from(digest, 'base64');
  const actual = await argon('argon2id', {
    message: Buffer.from(password), nonce: Buffer.from(salt, 'base64'), memory: m, passes: t, parallelism: p, tagLength: expected.length,
  });
  return timingSafeEqual(actual, expected);
}
