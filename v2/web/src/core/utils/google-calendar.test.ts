import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarStatus, readGoogleReturn } from './google-calendar.ts';

test('says how the connection is doing', () => {
  const at = '2026-12-30T10:00:00.000Z';
  const label = (problem: 'access' | 'setup' | 'connection' | null, synced_at: string | null) =>
    calendarStatus({ google_email: 'a@gmail.test', problem, synced_at }).label;
  assert.equal(label(null, null), 'جاري التجهيز');
  assert.equal(label(null, at), 'متصل');
  assert.equal(label('access', at), 'يحتاج تجديد');
  assert.ok(calendarStatus({ google_email: 'a', problem: 'setup', synced_at: at }).hint);
});

test('reads what Google sends back', () => {
  assert.deepEqual(readGoogleReturn('?state=s%2B1&code=4%2Fabc&scope=x'), { code: '4/abc', state: 's+1' });
  assert.match((readGoogleReturn('?error=access_denied&state=s') as { error: string }).error, /لم توافق/);
  for (const search of ['', '?code=1', '?state=1', '?error=server_error&code=1&state=1'])
    assert.match((readGoogleReturn(search) as { error: string }).error, /لم يكتمل/);
});
