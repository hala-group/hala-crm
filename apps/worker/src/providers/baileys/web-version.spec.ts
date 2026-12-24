import { describe, expect, it, vi } from 'vitest';
import { WhatsAppWebVersion } from './web-version.js';

describe('WhatsApp Web version', () => {
  it('shares and caches a successful lookup', async () => {
    const fetchVersion = vi.fn(async () => ({ version: [2, 3000, 1234567890] as [number, number, number], isLatest: true }));
    const resolver = new WhatsAppWebVersion(fetchVersion);
    const results = await Promise.all([resolver.resolve(), resolver.resolve()]);
    expect(results).toEqual([[2, 3000, 1234567890], [2, 3000, 1234567890]]);
    await resolver.resolve();
    expect(fetchVersion).toHaveBeenCalledOnce();
  });

  it('uses the library default when the lookup fails', async () => {
    const fetchVersion = vi.fn(async () => { throw new Error('offline'); });
    const resolver = new WhatsAppWebVersion(fetchVersion);
    expect(await resolver.resolve()).toBeUndefined();
    expect(await resolver.resolve()).toBeUndefined();
    expect(fetchVersion).toHaveBeenCalledOnce();
  });
});
