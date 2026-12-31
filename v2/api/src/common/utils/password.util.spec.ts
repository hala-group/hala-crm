import { argon2Sync } from 'node:crypto';
import { hashPassword, isLegacyHash, passwordMatches } from './password.util';

const unpadded = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

describe('passwords', () => {
  it('checks passwords of v2', async () => {
    const hash = await hashPassword('right');
    expect(isLegacyHash(hash)).toBe(false);
    expect([await passwordMatches('right', hash), await passwordMatches('wrong', hash)]).toEqual([true, false]);
  });

  it('checks passwords of the current system', async () => {
    const nonce = Buffer.from('0123456789abcdef');
    const settings = { memory: 1024, passes: 2, parallelism: 1, tagLength: 32 };
    const tag = argon2Sync('argon2id', { message: Buffer.from('كلمة السر'), nonce, ...settings });
    const hash = `$argon2id$v=19$m=1024,t=2,p=1$${unpadded(nonce)}$${unpadded(tag)}`;
    expect(isLegacyHash(hash)).toBe(true);
    expect([await passwordMatches('كلمة السر', hash), await passwordMatches('غيرها', hash)]).toEqual([true, false]);
  });

  it('checks a hash that the library of the current system wrote', async () => {
    const hash = '$argon2id$v=19$m=65536,p=4,t=3$52bSEkmi3OfltVO4rtR+hA$DqD/z6iY1lHKBFAxFyueEnCVTztdUDNU7LKYNTJJZiQ';
    expect(isLegacyHash(hash)).toBe(true);
    expect([await passwordMatches('made-up password', hash), await passwordMatches('made-up', hash)]).toEqual([true, false]);
  });

  it('lets nobody in with a hash that is none', async () => {
    expect(await passwordMatches('!', '!')).toBe(false);
  });
});
