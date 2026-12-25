import '@angular/compiler';
import { createEnvironmentInjector, Injector } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { type ConversationView, type MessageView } from '@hala/shared';
import { MessagesStore } from './messages.store';
import { InboxStore } from './inbox.store';
import { PermissionsStore } from '../../core/permissions.store';
import { ComposerStore } from './composer.store';
import { ApiError } from '../../core/api-error';
import { failureLabel, sendFailure } from './send-error';

const conversation: ConversationView = { _id: 'c1', tenantId: 't1', accountId: 'a1', contactId: 'p1',
  contactName: 'Ali', contactWaId: '2010@s.whatsapp.net', status: 'open', lastMessageAt: new Date().toISOString(),
  lastMessagePreview: '', lastMessageType: 'text', lastMessageDirection: 'in', unreadCount: 0 };

describe('ComposerStore', () => {
  it('optimistically inserts and replaces a sent message by client ID', async () => {
    const http = { get: vi.fn(() => of({ items: [], nextCursor: null })),
      post: vi.fn((_url: string, input: { clientMessageId: string }) => of({ _id: 'db-id',
        clientMessageId: input.clientMessageId, tenantId: 't1', accountId: 'a1', conversationId: 'c1', contactId: 'p1',
        waMessageId: 'wa', direction: 'out', type: 'text', text: 'Hello', status: 'pending', timestamp: new Date().toISOString() } as MessageView)) };
    const injector = createEnvironmentInjector([PermissionsStore, InboxStore, MessagesStore, ComposerStore, { provide: HttpClient, useValue: http }], Injector.NULL);
    const messages = injector.get(MessagesStore);
    const composer = injector.get(ComposerStore);
    await messages.select('c1');
    expect(await composer.send(conversation, { type: 'text', text: 'Hello', linkPreview: true })).toBe(true);
    expect(messages.items()).toHaveLength(1);
    expect(messages.items()[0]?._id).toBe('db-id');
    expect(http.post).toHaveBeenCalledTimes(1);
    injector.destroy();
  });
  it('keeps the text draft context when sending a reaction to a message', async () => {
    const target = { _id: 'target', tenantId: 't1', accountId: 'a1', conversationId: 'c1',
      contactId: 'p1', waMessageId: 'wa-target', direction: 'in', type: 'text', text: 'Hello',
      status: 'delivered', timestamp: new Date().toISOString() } as MessageView;
    const http = { get: vi.fn(() => of({ items: [target], nextCursor: null })),
      post: vi.fn((_url: string, input: { clientMessageId: string; type: string; replyToMessageId?: string }) => of({
        ...target, _id: 'reaction-id', clientMessageId: input.clientMessageId, type: 'reaction',
        direction: 'out', reaction: { targetWaMessageId: 'wa-target', emoji: '❤️' }
      } as MessageView)) };
    const injector = createEnvironmentInjector([PermissionsStore, InboxStore, MessagesStore, ComposerStore, { provide: HttpClient, useValue: http }], Injector.NULL);
    const messages = injector.get(MessagesStore);
    const composer = injector.get(ComposerStore);
    await messages.select('c1');
    composer.reply('target');
    expect(await composer.send(conversation, { type: 'reaction', targetMessageId: 'target', emoji: '❤️' })).toBe(true);
    expect(http.post.mock.calls[0]?.[1]).not.toHaveProperty('replyToMessageId');
    expect(composer.replyToMessageId()).toBe('target');
    expect(composer.type()).toBe('text');
    expect(messages.items().find(item => item.type === 'reaction')?.reaction?.emoji).toBe('❤️');
    injector.destroy();
  });

  async function setup(post: ReturnType<typeof vi.fn>) {
    const http = { get: vi.fn(() => of({ items: [], nextCursor: null })), post };
    const injector = createEnvironmentInjector([PermissionsStore, InboxStore, MessagesStore, ComposerStore, { provide: HttpClient, useValue: http }], Injector.NULL);
    const messages = injector.get(MessagesStore);
    await messages.select('c1');
    return { injector, messages, composer: injector.get(ComposerStore) };
  }
  const text = { type: 'text' as const, text: 'Hello', linkPreview: true };
  const disconnected = () => new ApiError(503, 'Http failure', { code: 'ACCOUNT_NOT_RUNNING', messageId: 'db-id' });

  it('keeps a message the server stored and retries it by its server ID', async () => {
    const post = vi.fn().mockReturnValueOnce(throwError(disconnected));
    const { injector, messages, composer } = await setup(post);
    composer.reply('target');
    expect(await composer.send(conversation, text)).toBe(true);
    expect(composer.replyToMessageId()).toBeNull();
    expect(messages.items()).toMatchObject([{ _id: 'db-id', status: 'failed', failureReason: 'ACCOUNT_NOT_RUNNING' }]);

    post.mockReturnValueOnce(throwError(disconnected));
    await expect(composer.retry(messages.items()[0]!)).rejects.toThrow();
    expect(post).toHaveBeenLastCalledWith('/api/v1/messages/db-id/retry', {});
    expect(messages.items()[0]).toMatchObject({ status: 'failed', failureReason: 'ACCOUNT_NOT_RUNNING' });

    // The "sent" event arrives before the retry request returns and must win.
    post.mockImplementationOnce(() => { messages.updateStatus({ messageId: 'db-id', status: 'sent' }); return of({ accepted: true }); });
    await composer.retry(messages.items()[0]!);
    expect(messages.items()[0]?.status).toBe('sent');
    injector.destroy();
  });

  it('keeps the draft and the same ID when the connection drops, so nothing is sent twice', async () => {
    const post = vi.fn(() => throwError(() => new ApiError(0, 'Http failure')));
    const { injector, messages, composer } = await setup(post);
    const sentId = (index: number) => (post.mock.calls as unknown as [string, { clientMessageId: string }][])[index]![1].clientMessageId;
    expect(await composer.send(conversation, text)).toBe(false);
    expect(messages.items()).toHaveLength(0);
    expect(composer.error()).toContain('الإنترنت');
    await composer.send(conversation, text);
    await composer.send(conversation, { ...text, text: 'Changed' });
    expect(sentId(1)).toBe(sentId(0));
    expect(sentId(2)).not.toBe(sentId(0));
    injector.destroy();
  });

  it('explains refusals in Arabic and never shows technical text', () => {
    expect(sendFailure(new ApiError(429, 'x', { message: 'Message rate limit exceeded' }), 'f')).toMatchObject({ text: expect.stringContaining('انتظر دقيقة'), unconfirmed: false });
    expect(sendFailure(new ApiError(422, 'x', { message: 'Media exceeds size limit' }), 'f').text).toContain('حجم الملف');
    expect(sendFailure(new ApiError(400, 'x', { message: 'Bad input' }), 'بديل').text).toBe('بديل');
    expect(failureLabel('ACCOUNT_DISABLED')).toContain('موقوف');
    expect(failureLabel('Connection Closed')).toContain('لم يقبل واتساب');
  });
});
