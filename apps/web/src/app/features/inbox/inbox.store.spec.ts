import '@angular/compiler';
import { createEnvironmentInjector, Injector } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { type ConversationView, type MessageView } from '@hala/shared';
import { InboxStore } from './inbox.store';
import { MessagesStore } from './messages.store';
import { PermissionsStore } from '../../core/permissions.store';

const conversation: ConversationView = {
  _id: 'c1',
  tenantId: 't1',
  accountId: 'a1',
  contactId: 'p1',
  contactName: 'Ali',
  contactWaId: '2010@s.whatsapp.net',
  status: 'open',
  lastMessageAt: '2026-10-24T00:00:00.000Z',
  lastMessagePreview: 'Hello',
  lastMessageType: 'text',
  lastMessageDirection: 'in',
  unreadCount: 1,
};
const message: MessageView = {
  _id: 'm1',
  tenantId: 't1',
  accountId: 'a1',
  conversationId: 'c1',
  contactId: 'p1',
  waMessageId: 'wa1',
  direction: 'in',
  type: 'text',
  timestamp: '2026-10-24T00:00:00.000Z',
  text: 'Hello',
  status: 'delivered',
};

describe('Inbox SignalStores', () => {
  it('keeps only conversations assigned to the current user in the assigned tab', () => {
    const injector = createEnvironmentInjector(
      [PermissionsStore, InboxStore, { provide: HttpClient, useValue: { get: vi.fn() } }], Injector.NULL);
    injector.get(PermissionsStore).setCurrent({ id: 'u1', tenantId: 't1', name: 'Agent',
      role: { id: 'r1', name: 'agent', permissions: [] }, accountMemberships: [] } as never);
    const store = injector.get(InboxStore);
    store.setFilterTab('assigned_me');
    store.apply({ ...conversation, assignedUserId: 'u2' });
    expect(store.items()).toEqual([]);
    store.apply({ ...conversation, assignedUserId: 'u1' });
    expect(store.items()).toHaveLength(1);
    store.apply({ ...conversation, assignedUserId: null });
    expect(store.items()).toEqual([]);
    injector.destroy();
  });

  it('filters by a WhatsApp label and follows live label changes', async () => {
    const label = { _id: 'l1', accountId: 'a1', labelId: '7', name: 'VIP', color: 1 };
    let labels = [label];
    const get = vi.fn((url: string, _options?: { params: { get(name: string): string | null } }) =>
      of(url.endsWith('whatsapp-labels') ? { items: labels } : { items: [{ ...conversation, tags: ['x'], waLabelIds: ['7'] }], nextCursor: null }));
    const injector = createEnvironmentInjector([PermissionsStore, InboxStore, { provide: HttpClient, useValue: { get } }], Injector.NULL);
    const store = injector.get(InboxStore);
    await store.loadWaLabels();
    store.setSelectedWaLabel(label);
    await store.load();
    expect(get.mock.lastCall?.[1]?.params.get('waLabel')).toBe('l1');
    store.apply({ ...conversation, unreadCount: 5 });
    expect(store.items()[0]).toMatchObject({ unreadCount: 5, tags: ['x'], waLabelIds: ['7'] });
    store.apply({ ...conversation, _id: 'c2', waLabelIds: [] });
    // The same label ID on another number is a different label.
    store.apply({ ...conversation, _id: 'c3', accountId: 'a2', waLabelIds: ['7'] });
    expect(store.items()).toHaveLength(1);
    expect(store.applyWaLabels('c4', 'a1', ['7'])).toBe(true);
    expect(store.applyWaLabels('c1', 'a1', [])).toBe(false);
    expect(store.items()).toEqual([]);
    labels = [];
    expect(await store.loadWaLabels()).toBe(true);
    expect(store.selectedWaLabel()).toBeNull();
    store.setSelectedWaLabel(label);
    store.filter('a2', '');
    expect(store.selectedWaLabel()).toBeNull();
    injector.destroy();
  });

  it('loads cursor pages and applies live conversation updates', async () => {
    const http = { get: vi.fn(() => of({ items: [conversation], nextCursor: 'next' })) };
    const injector = createEnvironmentInjector(
      [PermissionsStore, InboxStore, { provide: HttpClient, useValue: http }],
      Injector.NULL,
    );
    const store = injector.get(InboxStore);
    await store.load();
    expect(store.items()).toHaveLength(1);
    expect(store.cursor()).toBe('next');
    store.apply({ ...conversation, lastMessagePreview: 'Updated' });
    expect(store.items()[0]?.lastMessagePreview).toBe('Updated');
    store.select('c1');
    expect(store.selectedId()).toBe('c1');
    store.select(null);
    expect(store.selectedId()).toBeNull();
    await store.load(false);
    expect(store.items()).toHaveLength(1);
    store.clear();
    expect(store.items()).toEqual([]);
    injector.destroy();
  });

  it('updates the last responder after an outgoing message is accepted', async () => {
    const http = { get: vi.fn(() => of({ items: [conversation], nextCursor: null })) };
    const injector = createEnvironmentInjector(
      [PermissionsStore, InboxStore, { provide: HttpClient, useValue: http }],
      Injector.NULL,
    );
    const store = injector.get(InboxStore);
    await store.load();
    store.updateLastResponderName('c1', 'موظف الاختبار');
    expect(store.items()[0]?.lastResponderName).toBe('موظف الاختبار');
    injector.destroy();
  });

  it('exposes a recoverable error when loading the inbox fails', async () => {
    const http = {
      get: vi
        .fn()
        .mockReturnValueOnce(throwError(() => new Error('offline')))
        .mockReturnValueOnce(of({ items: [conversation], nextCursor: null })),
    };
    const injector = createEnvironmentInjector(
      [PermissionsStore, InboxStore, { provide: HttpClient, useValue: http }],
      Injector.NULL,
    );
    const store = injector.get(InboxStore);

    await store.load();
    expect(store.error()).toContain('تعذر تحميل المحادثات');
    expect(store.loading()).toBe(false);

    await store.load();
    expect(store.error()).toBeNull();
    expect(store.items()).toEqual([conversation]);
    injector.destroy();
  });

  it('discards stale inbox responses when filters change during a request', async () => {
    const firstPage = new Subject<{ items: ConversationView[]; nextCursor: null }>();
    const latestPage = new Subject<{ items: ConversationView[]; nextCursor: null }>();
    const latestConversation = {
      ...conversation,
      _id: 'c2',
      accountId: 'a2',
      contactName: 'Sara',
      lastMessagePreview: 'Latest filter result',
    };
    const http = {
      get: vi.fn().mockReturnValueOnce(firstPage).mockReturnValueOnce(latestPage),
    };
    const injector = createEnvironmentInjector(
      [PermissionsStore, InboxStore, { provide: HttpClient, useValue: http }],
      Injector.NULL,
    );
    const store = injector.get(InboxStore);
    store.filter('a1', 'old query');
    const firstRequest = store.load();

    store.filter('a2', 'latest query');
    const latestRequest = store.load();
    expect(http.get).toHaveBeenCalledTimes(2);

    firstPage.next({ items: [conversation], nextCursor: null });
    firstPage.complete();
    await firstRequest;
    expect(store.items()).toEqual([]);
    expect(store.loading()).toBe(true);

    latestPage.next({ items: [latestConversation], nextCursor: null });
    latestPage.complete();
    await latestRequest;
    expect(store.items()).toEqual([latestConversation]);
    expect(store.loading()).toBe(false);
    injector.destroy();
  });

  it('filters by tab, loads tags, and updates conversation tags', async () => {
    const http = {
      get: vi.fn((url: string) => {
        if (url.includes('/api/v1/tags')) return of({ tags: ['VIP', 'Lead'] });
        return of({ items: [conversation], nextCursor: null });
      }),
      patch: vi.fn(() => of({ ...conversation, tags: ['VIP'] })),
      post: vi.fn(() => of({ ...conversation, status: 'archived' })),
    };
    const injector = createEnvironmentInjector(
      [PermissionsStore, InboxStore, { provide: HttpClient, useValue: http }],
      Injector.NULL,
    );
    const store = injector.get(InboxStore);

    store.setFilterTab('unread');
    expect(store.filterTab()).toBe('unread');
    await store.load();

    await store.loadTags();
    expect(store.availableTags()).toEqual(['VIP', 'Lead']);

    await store.updateTags('c1', ['VIP', 'New']);
    expect(store.items()[0]?.tags).toEqual(['VIP']);
    expect(store.availableTags()).toContain('New');

    await store.archive('c1', true);
    // Because filterTab is 'unread' (not 'archived'), archiving removes it from the unread list
    expect(store.items()).toHaveLength(0);

    injector.destroy();
  });

  it('searches messages and clears search', async () => {
    const searchResult = {
      message,
      contactName: 'Ali',
      contactWaId: '2010@s.whatsapp.net',
    };
    const http = {
      get: vi.fn(() => of({ items: [searchResult] })),
    };
    const injector = createEnvironmentInjector(
      [PermissionsStore, InboxStore, { provide: HttpClient, useValue: http }],
      Injector.NULL,
    );
    const store = injector.get(InboxStore);

    await store.searchMessages('Hello');
    expect(store.messageSearchResults()).toHaveLength(1);
    expect(store.messageSearchResults()[0]?.contactName).toBe('Ali');

    store.clearMessageSearch();
    expect(store.messageSearchResults()).toHaveLength(0);
    expect(store.messageSearchQuery()).toBe('');
    injector.destroy();
  });

  it('deduplicates realtime messages and marks media ready', async () => {
    const http = { get: vi.fn(() => of({ items: [message], nextCursor: null })) };
    const injector = createEnvironmentInjector(
      [MessagesStore, { provide: HttpClient, useValue: http }],
      Injector.NULL,
    );
    const store = injector.get(MessagesStore);
    await store.select('c1');
    store.add(message);
    expect(store.items()).toHaveLength(1);
    store.mediaReady('m1', 'media1');
    expect(store.items()[0]?.mediaId).toBe('media1');
    injector.destroy();
  });

  it('exposes a recoverable error when loading messages fails', async () => {
    const http = {
      get: vi
        .fn()
        .mockReturnValueOnce(throwError(() => new Error('offline')))
        .mockReturnValueOnce(of({ items: [message], nextCursor: null })),
    };
    const injector = createEnvironmentInjector(
      [MessagesStore, { provide: HttpClient, useValue: http }],
      Injector.NULL,
    );
    const store = injector.get(MessagesStore);

    await store.select('c1');
    expect(store.error()).toContain('تعذر تحميل الرسائل');
    expect(store.loading()).toBe(false);

    await store.load();
    expect(store.error()).toBeNull();
    expect(store.loadedConversationId()).toBe('c1');
    expect(store.items()).toEqual([message]);
    injector.destroy();
  });

  it('waits for the selected chat when a previous conversation request is still pending', async () => {
    const first = new Subject<{ items: MessageView[]; nextCursor: null }>();
    const second = new Subject<{ items: MessageView[]; nextCursor: null }>();
    const http = { get: vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second) };
    const injector = createEnvironmentInjector(
      [MessagesStore, { provide: HttpClient, useValue: http }],
      Injector.NULL,
    );
    const store = injector.get(MessagesStore);
    const firstSelection = store.select('c1');
    const secondSelection = store.select('c2');

    first.next({ items: [message], nextCursor: null });
    first.complete();
    await firstSelection;
    await vi.waitFor(() => expect(http.get).toHaveBeenCalledTimes(2));

    const secondMessage = { ...message, _id: 'm2', conversationId: 'c2', text: 'Second chat' };
    second.next({ items: [secondMessage], nextCursor: null });
    second.complete();
    await Promise.all([firstSelection, secondSelection]);
    expect(store.conversationId()).toBe('c2');
    expect(store.items().map((item) => item.text)).toEqual(['Second chat']);
    injector.destroy();
  });
});
