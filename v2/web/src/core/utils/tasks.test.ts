import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { countDueTasks, dayLabel, endDayLabel, slotOf, taskGroup, timeLabel, valuesOf, withEnd, withStart } from './tasks.ts';

const now = new Date(2027, 0, 15, 12, 0);
const at = (day: number, hour: number) => new Date(2027, 0, day, hour).toISOString();
const timed = (day: number, hour: number, ends_at: string | null = null) => ({ due_at: at(day, hour), ends_at, is_all_day: false });
const whole = (date: string) => ({ due_at: `${date}T00:00:00.000Z`, ends_at: null, is_all_day: true });
const none = { due_at: null, ends_at: null, is_all_day: false };

describe('tasks', () => {
  it('sorts tasks by when they are due', () => {
    assert.equal(taskGroup(timed(15, 11), now), 'late');
    assert.equal(taskGroup(timed(15, 13), now), 'today');
    assert.equal(taskGroup(timed(16, 0), now), 'later');
    assert.equal(taskGroup(whole('2027-01-14'), now), 'late');
    assert.equal(taskGroup(whole('2027-01-15'), now), 'today');
    assert.equal(taskGroup(whole('2027-01-16'), now), 'later');
    assert.equal(taskGroup(none, now), 'none');
    assert.equal(taskGroup(timed(15, 11, at(15, 13)), now), 'today');
    assert.equal(taskGroup(timed(14, 23, at(15, 13)), now), 'today');
    assert.equal(taskGroup(timed(15, 10, at(15, 11)), now), 'late');
    assert.equal(countDueTasks([timed(15, 11), timed(15, 13), timed(16, 0), whole('2027-01-15'), none], now), 3);
  });

  it('names the day and the time', () => {
    assert.deepEqual([dayLabel(timed(15, 13), now), timeLabel(timed(15, 13))], ['اليوم', '1:00 م']);
    assert.deepEqual([dayLabel(timed(16, 16), now), timeLabel(timed(16, 16, at(16, 17)))], ['غداً', '4:00 م – 5:00 م']);
    assert.equal(timeLabel(timed(15, 23, at(16, 1))), '11:00 م – 1:00 ص (16 يناير 2027)');
    assert.deepEqual([dayLabel(whole('2027-01-14'), now), timeLabel(whole('2027-01-14'))], ['أمس', 'طوال اليوم']);
    assert.equal(dayLabel(whole('2027-03-01'), now), '1 مارس 2027');
    assert.deepEqual([dayLabel(none, now), timeLabel(none)], ['', '']);
  });

  it('keeps the time through the form', () => {
    for (const due of [timed(15, 13), timed(15, 16, at(15, 17)), timed(15, 23, at(16, 1)), timed(30, 9, at(33, 9)), none])
      assert.deepEqual(valuesOf(slotOf(due), due.is_all_day), due);
    assert.deepEqual(valuesOf(slotOf(whole('2027-01-15')), true), { due_at: '2027-01-15', ends_at: null, is_all_day: true });
  });

  it('moves the end with the start, also over midnight', () => {
    const meeting = slotOf(timed(15, 16, at(15, 17)));
    assert.deepEqual(withStart(meeting, '18:30'), { day: '2027-01-15', from: '18:30', to: '19:30', days: 0 });
    const late = withStart(meeting, '23:30');
    assert.deepEqual(late, { day: '2027-01-15', from: '23:30', to: '00:30', days: 1 });
    assert.equal(endDayLabel(late), '16 يناير 2027');
    assert.deepEqual(withStart(late, '16:00'), meeting);
    assert.deepEqual(withStart({ ...meeting, to: '' }, '10:00'), { day: '2027-01-15', from: '10:00', to: '', days: 0 });
    assert.equal(withEnd(meeting, '15:00').days, 1);
    assert.equal(withEnd(late, '23:45').days, 0);
    assert.equal(endDayLabel(meeting), '');
  });
});
