import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { batchSizeProblem, guessListColumns, listMappingProblem, shareText } from './lead-distributions.ts';

describe('lists of numbers', () => {
  it('recognises the columns of the import template and of simple files', () => {
    assert.deepEqual(guessListColumns(['اسم العميل *', 'رقم الهاتف *', 'المدينة']), { name: 0, phone: 1, city: 2 });
    assert.deepEqual(guessListColumns(['Mobile', 'x']), { phone: 0 });
  });
  it('needs a phone column, and each column once', () => {
    assert.notEqual(listMappingProblem({ name: 0 }), '');
    assert.equal(listMappingProblem({ phone: 0 }), '');
    assert.match(listMappingProblem({ phone: 0, name: 0 }), /العمود نفسه/);
  });
  it('accepts whole batch sizes in the limits', () => {
    assert.deepEqual(['1', '100', '', '0', '101', '2.5', 'x'].map((size) => batchSizeProblem(size) === ''), [true, true, false, false, false, false, false]);
  });
  it('says what each employee gets', () => {
    assert.equal(shareText(10, 2, 5), 'لكل موظف 5 رقم، في دفعة واحدة.');
    assert.match(shareText(11, 2, 5), /5 أو 6 .* 2 دفعات/);
    assert.equal(shareText(0, 2, 5), '');
  });
});
