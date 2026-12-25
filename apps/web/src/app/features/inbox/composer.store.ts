import { inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { firstValueFrom } from 'rxjs';
import { type ConversationView, type MessageView, type OutgoingMessageInput, type ComposerMessageInput } from '@hala/shared';
import { MessagesStore } from './messages.store';
import { InboxStore } from './inbox.store';
import { sendFailure } from './send-error';

type ComposerType = OutgoingMessageInput['type'];
type MediaKind = 'image' | 'video' | 'audio' | 'voice' | 'document' | 'sticker';

export const ComposerStore = signalStore(
  { providedIn: 'root' },
  withState<{ type: ComposerType; mediaId: string | null; previewUrl: string | null; fileName: string | null;
    replyToMessageId: string | null; uploading: boolean; sending: boolean; error: string | null }>({
    type: 'text', mediaId: null, previewUrl: null, fileName: null, replyToMessageId: null,
    uploading: false, sending: false, error: null
  }),
  withMethods((store, http = inject(HttpClient), messages = inject(MessagesStore), inbox = inject(InboxStore)) => {
    let unconfirmed: { key: string; clientMessageId: string } | null = null;
    const finishDraft = (): void => {
      if (store.previewUrl()) URL.revokeObjectURL(store.previewUrl()!);
      patchState(store, { type: 'text', mediaId: null, previewUrl: null, fileName: null, replyToMessageId: null });
    };
    return {
    setType(type: ComposerType): void {
      const preview = store.previewUrl();
      if (preview) URL.revokeObjectURL(preview);
      patchState(store, { type, mediaId: null, previewUrl: null, fileName: null, error: null });
    },
    setError(error: string | null): void { patchState(store, { error }); },
    clearAttachment(): void {
      const preview = store.previewUrl();
      if (preview) URL.revokeObjectURL(preview);
      patchState(store, { type: 'text', mediaId: null, previewUrl: null, fileName: null, error: null });
    },
    reply(id: string | null): void { patchState(store, { replyToMessageId: id }); },
    async upload(file: File, accountId: string, kind: MediaKind): Promise<void> {
      patchState(store, { uploading: true, error: null });
      try {
        const body = new FormData();
        body.set('accountId', accountId); body.set('kind', kind); body.set('file', file);
        const result = await firstValueFrom(http.post<{ mediaId: string }>('/api/v1/media/upload', body));
        if (store.previewUrl()) URL.revokeObjectURL(store.previewUrl()!);
        patchState(store, { mediaId: result.mediaId, previewUrl: URL.createObjectURL(file), fileName: file.name, type: kind });
      } catch (error) {
        patchState(store, { error: sendFailure(error, 'تعذر رفع الملف. حاول مرة أخرى.').text });
        throw error;
      } finally { patchState(store, { uploading: false }); }
    },
    /** Returns true when the draft is finished: sent, or kept by the server as a failed message that can be retried. */
    async send(conversation: ConversationView, data: ComposerMessageInput): Promise<boolean> {
      if (store.sending()) return false;
      const key = JSON.stringify([conversation._id, data, store.replyToMessageId()]);
      const clientMessageId = unconfirmed?.key === key ? unconfirmed.clientMessageId : crypto.randomUUID();
      const input = { ...data, accountId: conversation.accountId, conversationId: conversation._id, clientMessageId,
        ...(data.type !== 'reaction' && store.replyToMessageId() ? { replyToMessageId: store.replyToMessageId()! } : {}) } as OutgoingMessageInput;
      const reactionTarget = data.type === 'reaction'
        ? messages.items().find(item => item._id === data.targetMessageId) : undefined;
      const optimistic: MessageView = { _id: clientMessageId, clientMessageId,
        tenantId: conversation.tenantId, accountId: conversation.accountId, conversationId: conversation._id,
        contactId: conversation.contactId, waMessageId: clientMessageId.replaceAll('-', '').toUpperCase(),
        direction: 'out', type: input.type, timestamp: new Date().toISOString(), status: 'pending',
        text: input.type === 'text' ? input.text : undefined,
        caption: 'caption' in input ? input.caption : undefined,
        mediaId: 'mediaId' in input ? input.mediaId : undefined,
        reaction: data.type === 'reaction' && reactionTarget
          ? { targetWaMessageId: reactionTarget.waMessageId, emoji: data.emoji } : undefined };
      messages.upsert(optimistic);
      if (data.type !== 'reaction') inbox.updateLastMessageStatus(conversation._id, 'pending');
      patchState(store, { sending: true, error: null });
      try {
        const saved = await firstValueFrom(http.post<MessageView>('/api/v1/messages', input));
        messages.upsert(saved);
        unconfirmed = null;
        if (data.type !== 'reaction') finishDraft();
        return true;
      } catch (error) {
        const failure = sendFailure(error, 'تعذر إرسال الرسالة. حاول مرة أخرى.');
        unconfirmed = failure.unconfirmed ? { key, clientMessageId } : null;
        if (failure.messageId) {
          messages.upsert({ ...optimistic, _id: failure.messageId, status: 'failed', failureReason: failure.code ?? 'SEND_FAILED' });
          if (data.type !== 'reaction') {
            inbox.updateLastMessageStatus(conversation._id, 'failed');
            finishDraft();
          }
          return true;
        }
        messages.remove(optimistic._id);
        if (data.type !== 'reaction') inbox.updateLastMessageStatus(conversation._id, conversation.lastMessageStatus);
        patchState(store, { error: failure.text });
        return false;
      } finally { patchState(store, { sending: false }); }
    },
    async retry(message: MessageView): Promise<void> {
      // Mark it first: the "sent" event can arrive before this request returns.
      messages.updateStatus({ messageId: message._id, status: 'pending' });
      try { await firstValueFrom(http.post<{ accepted: boolean }>(`/api/v1/messages/${message._id}/retry`, {})); }
      catch (error) {
        messages.updateStatus({ messageId: message._id, status: 'failed',
          failureReason: sendFailure(error, '').code ?? message.failureReason });
        throw error;
      }
    },
    async edit(message: MessageView, text: string): Promise<void> {
      await firstValueFrom(http.patch(`/api/v1/messages/${message._id}`, { text }));
    },
    async remove(message: MessageView, scope: 'me' | 'everyone'): Promise<void> {
      await firstValueFrom(http.delete(`/api/v1/messages/${message._id}`, { params: { scope } }));
      if (scope === 'me') messages.remove(message._id);
    },
    async forward(message: MessageView, conversationIds: string[]): Promise<void> {
      await firstValueFrom(http.post(`/api/v1/messages/${message._id}/forward`, { conversationIds }));
    }
    };
  })
);
