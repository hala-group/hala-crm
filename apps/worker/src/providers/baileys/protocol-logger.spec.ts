import { describe, expect, it, vi } from 'vitest';
import { BaileysProvider, protocolLogger } from './baileys.provider.js';

describe('protocolLogger', () => {
  it('reports only failed decryptions, including from child loggers', () => {
    const report = vi.fn();
    const logger = protocolLogger(report);
    const key = { id: 'ABC', remoteJid: '1@lid' };
    logger.child({}).error({ key, err: new Error('No session') }, 'failed to decrypt message');
    logger.error({ key }, 'other failure');
    logger.error({}, 'failed to decrypt message');
    expect(report).toHaveBeenCalledExactlyOnceWith(key, 'No session');
  });
});

describe('retry counter', () => {
  it('skips the phone resend request that would block the retry receipt', () => {
    const cache = (Object.assign(Object.create(BaileysProvider.prototype), { retryCaches: new Map() }) as {
      getRetryCache(id: string): { get(key: string): unknown; set(key: string, value: unknown): void; del(key: string): void };
    }).getRetryCache('account');
    expect(cache.get('message')).toBe(1);
    cache.set('message', 3);
    expect(cache.get('message')).toBe(3);
    cache.del('message');
    expect(cache.get('message')).toBe(1);
  });
});
