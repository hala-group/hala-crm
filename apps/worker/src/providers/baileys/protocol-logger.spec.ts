import { describe, expect, it, vi } from 'vitest';
import { protocolLogger } from './baileys.provider.js';

describe('protocolLogger', () => {
  it('reports failed decryptions separately from other errors, including from child loggers', () => {
    const undecryptable = vi.fn();
    const failed = vi.fn();
    const logger = protocolLogger(undecryptable, failed);
    const key = { id: 'ABC', remoteJid: '1@lid' };
    logger.child({}).error({ key, err: new Error('No session') }, 'failed to decrypt message');
    logger.error({}, 'failed to decrypt message');
    logger.error({ error: new Error('No session') }, 'transactWith failed, rolling back');
    logger.error({ error: new Error('Connection Closed'), node: '<message>secret</message>' }, 'error in handling message');
    expect(undecryptable).toHaveBeenCalledExactlyOnceWith(key, 'No session');
    expect(failed).toHaveBeenCalledExactlyOnceWith('error in handling message', 'Connection Closed');
  });
});
