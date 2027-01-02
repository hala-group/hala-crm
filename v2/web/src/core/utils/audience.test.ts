import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { audienceFrom, audienceLabels, audienceOptions, isNobody, keysOf, NOBODY } from './audience.ts';

const options = audienceOptions([{ id: 'd1', name: 'السفر' }], [{ id: 'u1', name: 'سارة', is_active: true }, { id: 'u2', name: 'علي', is_active: false }]);

describe('whom something is for', () => {
  it('keeps the choices through the picker', () => {
    const audience = { everyone: false, user_ids: ['u1'], roles: ['sales_rep'], domain_ids: ['d1'] };
    assert.deepEqual(audienceFrom(keysOf(audience)), audience);
    assert.deepEqual(audienceLabels(audience, options), ['كل موظفي المبيعات', 'مجال السفر', 'سارة']);
  });

  it('needs nothing else when it is for everyone', () => {
    assert.deepEqual(audienceFrom(['user:u1', 'all']), { ...NOBODY, everyone: true });
    assert.equal(isNobody({ ...NOBODY, everyone: true }), false);
    assert.equal(isNobody(NOBODY), true);
  });

  it('names employees who were stopped or deleted', () => {
    assert.deepEqual(audienceLabels({ ...NOBODY, user_ids: ['u2', 'gone'] }, options), ['علي (موقوف)', 'محذوف']);
  });
});
