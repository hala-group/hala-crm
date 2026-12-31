import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatPhoneNumber } from './format.ts';
import { messageSnippet, orderedMessages } from './inbox.ts';
import { connectionBadge, isLinked } from './whatsapp.ts';

describe('WhatsApp numbers', () => {
  it('shows the state that matters most', () => {
    assert.equal(connectionBadge({ status: 'inactive', connection: 'connected' }).label, 'متوقف');
    assert.equal(connectionBadge({ status: 'active', connection: 'connected' }).tone, 'positive');
    assert.equal(connectionBadge({ status: 'active', connection: 'unlinked', connection_error: 'banned' }).tone, 'critical');
  });

  it('sends only from linked numbers', () => {
    assert.equal(isLinked({ status: 'active', connection: 'reconnecting' }), true);
    assert.equal(isLinked({ status: 'active', connection: 'linking' }), false);
    assert.equal(isLinked({ status: 'inactive', connection: 'connected' }), false);
  });

  it('never shows a hidden identity as a phone number', () => {
    assert.equal(formatPhoneNumber('lid:123456789012345'), 'رقم مخفي');
  });
});

describe('messages of a conversation', () => {
  it('names files in the conversation list', () => {
    assert.equal(messageSnippet('image', 'caption'), 'صورة');
    assert.equal(messageSnippet('text', 'hi'), 'hi');
  });

  it('puts late messages in their place and shows each once', () => {
    const message = (id: string, createdAt: string) => ({ id, createdAt });
    const list = [message('a', '2026-01-01T10:00:00Z'), message('c', '2026-01-01T12:00:00Z')];
    const late = message('b', '2026-01-01T11:00:00Z');
    assert.deepEqual(orderedMessages(orderedMessages(list, late), late).map(({ id }) => id), ['a', 'b', 'c']);
  });
});
