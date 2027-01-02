import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contactsStatus, downloadName, driveKind, driveStatus, granteeOf, grantFor, previewType } from './drive.ts';

test('says how the connection is doing', () => {
  const at = '2027-01-02T10:00:00.000Z';
  const label = (problem: 'access' | 'setup' | 'connection' | null, is_listed: boolean, synced_at: string | null) =>
    driveStatus({ problem, is_listed, synced_at }).label;
  assert.equal(label(null, false, null), 'جاري قراءة الملفات');
  assert.equal(label(null, true, at), 'متصل');
  assert.equal(label('access', true, at), 'يحتاج تجديد');
});

test('shows only files that cannot bring code', () => {
  const type = (mime_type: string, export_as: string | null = null) => previewType({ mime_type, export_as });
  assert.equal(type('application/pdf'), 'application/pdf');
  assert.equal(type('image/svg+xml'), null);
  assert.equal(type('text/html'), null);
  assert.equal(type('application/vnd.google-apps.document', 'pdf'), 'application/pdf');
  assert.equal(type('application/vnd.google-apps.spreadsheet', 'xlsx'), null);
});

test('names a document of Google after the form in which it is sent', () => {
  assert.equal(downloadName({ name: 'أسعار', export_as: 'xlsx' }), 'أسعار.xlsx');
  assert.equal(downloadName({ name: 'a.txt', export_as: null }), 'a.txt');
});

test('tells the kinds of files apart', () => {
  const kind = (mime_type: string, name = 'x', is_folder = false) => driveKind({ mime_type, name, is_folder });
  assert.equal(kind('', 'x', true), 'folder');
  assert.equal(kind('application/vnd.google-apps.spreadsheet'), 'excel');
  assert.equal(kind('application/octet-stream', 'a.XLSX'), 'excel');
  assert.equal(kind('image/png'), 'image');
});

test('turns a choice into a grant and back', () => {
  for (const grant of [{ user_id: 'a1', level: 'view' as const }, { role: 'sales_rep', level: 'edit' as const }])
    assert.deepEqual(grantFor(granteeOf(grant), grant.level), grant);
});

test('says how the contacts are doing', () => {
  assert.equal(contactsStatus(null).label, 'غير مفعّل');
  assert.equal(contactsStatus({ problem: null, synced_at: null }).label, 'جاري الإضافة');
  assert.equal(contactsStatus({ problem: null, synced_at: '2027-01-02T10:00:00Z' }).label, 'مفعّل');
  assert.match(contactsStatus({ problem: 'setup', synced_at: null }).hint!, /People API/);
});
