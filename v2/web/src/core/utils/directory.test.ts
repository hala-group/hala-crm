import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { countriesOf, guessColumns, groupOfRow, mappingProblem, ownersOfRows } from './directory.ts';

describe('guessColumns', () => {
  it('recognises titles in Arabic and English, however they are written', () => {
    assert.deepEqual(guessColumns('company', ['Company_Name', ' البلد ', 'النشاط', 'الايميل', 'x']), { name: 0, country: 1, detail: 2, email: 3 });
    assert.deepEqual(guessColumns('individual', ['العميل', 'رقم الجوال', 'نوع التأشيرة']), { name: 0, whatsapp: 1, detail: 2 });
  });
  it('uses a column once and leaves unknown titles alone', () => {
    assert.deepEqual(guessColumns('company', ['الاسم', 'الاسم', 'عمود 3']), { name: 0 });
  });
});

describe('mappingProblem', () => {
  it('asks for what each directory needs', () => {
    assert.notEqual(mappingProblem('company', { name: 0 }), '');
    assert.equal(mappingProblem('company', { name: 0, country: 1 }), '');
    assert.notEqual(mappingProblem('individual', { name: 0, country: 1 }), '');
    assert.equal(mappingProblem('individual', { name: 0, email: 1 }), '');
    assert.match(mappingProblem('company', { name: 0, country: 0 }), /العمود نفسه/);
  });
});

describe('import rows', () => {
  const rows = [
    { row: 2, status: 'new', country: 'مصر' },
    { row: 3, status: 'duplicate', country: 'Qatar' },
    { row: 4, status: 'invalid', country: 'عُمان' },
    { row: 5, status: 'new', country: 'QATAR' },
    { row: 6, status: 'new', country: null },
  ] as Parameters<typeof ownersOfRows>[0];

  it('groups them by what they need', () => {
    assert.deepEqual(rows.map(groupOfRow), ['new', 'review', 'invalid', 'new', 'new']);
    assert.deepEqual(countriesOf(rows).sort(), ['Qatar', 'مصر']);
  });
  it('shares out the imported ones in turns', () => {
    assert.deepEqual([...ownersOfRows(rows, {}, ['a', 'b'], '')], [[2, 'a'], [5, 'b'], [6, 'a']]);
    assert.deepEqual([...ownersOfRows(rows, { 2: { action: 'ignore' }, 3: { action: 'create' } }, ['a', 'b'], '')], [[3, 'a'], [5, 'b'], [6, 'a']]);
    assert.deepEqual([...ownersOfRows(rows, {}, ['a', 'b'], 'qatar')], [[5, 'a']]);
    assert.equal(ownersOfRows(rows, {}, [], '').size, 0);
  });
});
