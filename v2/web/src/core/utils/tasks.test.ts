import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { countDueTasks, dueFromField, dueLabel, dueToField, taskGroup } from './tasks.ts';

const now = new Date(2027, 0, 15, 12, 0);
const timed = (day: number, hour: number) => ({ due_at: new Date(2027, 0, day, hour).toISOString(), is_all_day: false });
const whole = (date: string) => ({ due_at: `${date}T00:00:00.000Z`, is_all_day: true });
const none = { due_at: null, is_all_day: false };

describe('tasks', () => {
  it('sorts tasks by when they are due', () => {
    assert.equal(taskGroup(timed(15, 11), now), 'late');
    assert.equal(taskGroup(timed(15, 13), now), 'today');
    assert.equal(taskGroup(timed(16, 0), now), 'later');
    assert.equal(taskGroup(whole('2027-01-14'), now), 'late');
    assert.equal(taskGroup(whole('2027-01-15'), now), 'today');
    assert.equal(taskGroup(whole('2027-01-16'), now), 'later');
    assert.equal(taskGroup(none, now), 'none');
    assert.equal(countDueTasks([timed(15, 11), timed(15, 13), timed(16, 0), whole('2027-01-15'), none], now), 3);
  });

  it('names the day, and the time only when there is one', () => {
    assert.equal(dueLabel(timed(15, 13), now), 'اليوم · 1:00 م');
    assert.equal(dueLabel(timed(16, 9), now), 'غداً · 9:00 ص');
    assert.equal(dueLabel(whole('2027-01-14'), now), 'أمس');
    assert.equal(dueLabel(whole('2027-03-01'), now), '1 مارس 2027');
    assert.equal(dueLabel(none, now), '');
  });

  it('keeps a due time through the form', () => {
    for (const due of [timed(15, 13), whole('2027-01-15'), none]) {
      const field = dueToField(due);
      const back = dueFromField(field, due.is_all_day);
      assert.equal(back && new Date(back).toISOString(), due.due_at);
    }
    assert.equal(dueToField(whole('2027-01-15')), '2027-01-15');
    assert.equal(dueToField(timed(15, 9)), '2027-01-15T09:00');
  });
});
