import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversationsWithLabel, labelColor, labelOptions, labelsByConversation, type WhatsAppLabel } from './labels.ts';

const label = (id: string, account: string, name: string, conversation_ids: string[]): WhatsAppLabel =>
  ({ id, whatsapp_account_id: account, name, color: 1, conversation_ids });
const labels = [label('1', 'a', 'VIP', ['x', 'y']), label('2', 'b', 'vip', ['z']), label('3', 'b', 'مؤجل', ['z'])];

test('labels with one name on several phones are one choice', () => {
  assert.deepEqual(labelOptions(labels, null), [{ value: 'vip', label: 'VIP' }, { value: 'مؤجل', label: 'مؤجل' }]);
  assert.deepEqual(labelOptions(labels, 'a'), [{ value: 'vip', label: 'VIP' }]);
  assert.deepEqual([...conversationsWithLabel(labels, 'vip')], ['x', 'y', 'z']);
});

test('each conversation lists its labels', () => {
  assert.deepEqual(labelsByConversation(labels).get('z')?.map(({ id }) => id), ['2', '3']);
  assert.equal(labelsByConversation(labels).get('other'), undefined);
});

test('an unknown color falls back to the first', () => assert.equal(labelColor(99), labelColor(0)));
