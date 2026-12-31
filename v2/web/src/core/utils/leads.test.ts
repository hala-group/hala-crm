import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  contactMethodLabel,
  contactOutcomeLabel,
  endsFollowUp,
  lastContactAt,
  loadAllPages,
  needsService,
  selectableServices,
  withoutBatch,
} from './leads.ts';

describe('lead contacts', () => {
  it('names contacts, and nothing for plain notes', () => {
    assert.equal(contactMethodLabel('call'), 'مكالمة');
    assert.equal(contactMethodLabel('general'), '');
    assert.equal(contactOutcomeLabel('no_answer'), 'لم يرد');
    assert.equal(contactOutcomeLabel(null), '');
    assert.equal(endsFollowUp('wrong_number'), true);
    assert.equal(endsFollowUp('call_later'), false);
    assert.deepEqual(['interested', 'call_later', 'no_answer', 'not_interested'].map(needsService), [true, true, false, false]);
  });

  it('knows the last contact, and that notes and changes are none', () => {
    const at = (day: number) => `2026-12-0${day}T10:00:00.000Z`;
    const changes = [{ type: 'general', created_at: at(8) }, { type: 'status_change', created_at: at(9) }];
    assert.equal(lastContactAt(changes), null);
    assert.equal(lastContactAt([{ type: 'whatsapp', created_at: at(3) }, { type: 'call', created_at: at(2) }, ...changes]), at(3));
  });

  it('shows the numbers of the batch once, except while searching', () => {
    const leads = [{ id: 'a' }, { id: 'b' }];
    assert.deepEqual(withoutBatch(leads, [{ id: 'a' }], false), [{ id: 'b' }]);
    assert.deepEqual(withoutBatch(leads, [{ id: 'a' }], true), leads);
    assert.deepEqual(withoutBatch(leads, [], false), leads);
  });

  it('offers a stopped service only to a lead that has it', () => {
    const services = [
      { id: 'a', name: 'A', is_active: true },
      { id: 'b', name: 'B', is_active: false },
    ];
    assert.deepEqual(selectableServices(services, []).map(({ id }) => id), ['a']);
    assert.deepEqual(selectableServices(services, ['b']).map(({ id }) => id), ['a', 'b']);
  });
});

describe('loadAllPages', () => {
  it('loads every page once, in order, and shows a moved record once', async () => {
    const asked: number[] = [];
    const list = await loadAllPages(async (page) => {
      asked.push(page);
      return { data: [{ id: `${page}` }, { id: `${page + 1}` }], totalPages: 6 };
    });
    assert.deepEqual(asked, [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(list.map(({ id }) => id), ['1', '2', '3', '4', '5', '6', '7']);
  });
});
