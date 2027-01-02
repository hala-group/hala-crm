import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emailStatus, fileSize, lastToAnswer, mailboxStatus, mailboxUsers } from './emails.ts';

test('says how a reply is doing, and nothing about e-mail that arrived', () => {
  assert.equal(emailStatus({ status: 'received', error: 'too_large' }), null);
  assert.deepEqual(emailStatus({ status: 'sent', error: null }), { label: 'تم الإرسال', tone: 'positive' });
  assert.match(emailStatus({ status: 'sent', error: 'copy_not_saved' })?.hint ?? '', /مجلد المرسل/);
  assert.match(emailStatus({ status: 'failed', error: 'rejected' })?.hint ?? '', /عنوان العميل/);
  assert.match(emailStatus({ status: 'failed', error: 'not_reachable' })?.hint ?? '', /إعدادات الصندوق/);
  assert.equal(emailStatus({ status: 'unknown', error: null })?.tone, 'warning');
});

test('says how a mailbox is doing', () => {
  const box = { is_active: true, error: null, synced_at: null };
  assert.equal(mailboxStatus(box).label, 'في انتظار أول قراءة');
  assert.equal(mailboxStatus({ ...box, synced_at: '2026-01-01' }).label, 'متصل');
  assert.equal(mailboxStatus({ ...box, error: 'login' }).tone, 'critical');
  assert.equal(mailboxStatus({ ...box, error: 'login', is_active: false }).label, 'متوقف');
});

test('says who uses a mailbox', () => {
  const ids = (count: number) => Array.from({ length: count }, (_, index) => String(index));
  assert.deepEqual([null, ids(0), ids(1), ids(2), ids(4), ids(12)].map(mailboxUsers), [
    'كل موظفي المجال', 'مدير النظام فقط', 'موظف واحد', 'موظفان', '4 موظفين', '12 موظفاً',
  ]);
});

test('answers the last e-mail that can be answered', () => {
  assert.deepEqual(lastToAnswer([{ can_reply: true, id: 1 }, { can_reply: true, id: 2 }, { can_reply: false, id: 3 }]), { can_reply: true, id: 2 });
  assert.equal(lastToAnswer([{ can_reply: false }]), undefined);
});

test('writes sizes of files', () => {
  assert.deepEqual([10, 2048, 1_572_864].map(fileSize), ['1 KB', '2 KB', '1.5 MB']);
});
