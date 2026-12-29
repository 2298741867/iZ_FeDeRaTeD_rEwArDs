import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  IZ_CYCLE,
  IZ_MONTHS,
  IZ_VISIBLE_CYCLE,
  DAYS_PER_WEEK,
  MONTHS_PER_YEAR,
  VISIBLE_DAYS_PER_MONTH,
  VISIBLE_DAYS_PER_YEAR,
  cyclePositionForDay,
  getCyclePosition,
  getIzDay,
  getMonthDays,
  getYearDays,
  isIzDay,
} from '../src/lib/izCalendar.ts';

describe('iZ calendar structure', () => {
  it('has 11 months: iZzuary replaces January and February, which are absent', () => {
    assert.deepEqual([...IZ_MONTHS], [
      'iZzuary',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ]);
    assert.equal(IZ_MONTHS.length, 11);
    assert.equal(MONTHS_PER_YEAR, 11);
    assert.ok(!IZ_MONTHS.includes('January' as never));
    assert.ok(!IZ_MONTHS.includes('February' as never));
  });

  it('has 32 visible days per month and 352 visible days per year', () => {
    assert.equal(VISIBLE_DAYS_PER_MONTH, 32);
    assert.equal(VISIBLE_DAYS_PER_YEAR, 352);
    for (let monthIndex = 0; monthIndex < MONTHS_PER_YEAR; monthIndex += 1) {
      assert.equal(getMonthDays(monthIndex).length, 32);
    }
    assert.equal(getYearDays().length, 352);
  });

  it('runs the cycle 0-8 with 1-8 labeled Monday through Sunday (Holy Day)', () => {
    assert.deepEqual(
      IZ_CYCLE.map((entry) => entry.position),
      [0, 1, 2, 3, 4, 5, 6, 7, 8],
    );
    assert.deepEqual(
      IZ_VISIBLE_CYCLE.map((entry) => entry.label),
      [
        'Monday',
        'Tuesday',
        'Wednesday',
        'Thursday',
        'Friday',
        'Saturday',
        'Rest Day',
        'Sunday (Holy Day)',
      ],
    );
  });

  it('is an eight-day week, not a nine-day week', () => {
    assert.equal(DAYS_PER_WEEK, 8);
    assert.equal(IZ_VISIBLE_CYCLE.length, 8);
    assert.deepEqual(
      IZ_VISIBLE_CYCLE.map((entry) => entry.position),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
  });

  it('keeps day 0, iZ.day, invisible and out of every month', () => {
    assert.equal(isIzDay(0), true);
    assert.equal(getCyclePosition(0).label, 'iZ.day');
    assert.equal(getCyclePosition(0).visible, false);
    assert.ok(IZ_VISIBLE_CYCLE.every((entry) => entry.position !== 0));
    for (const day of getYearDays()) {
      assert.notEqual(day.cyclePosition, 0);
      assert.equal(day.visible, true);
      assert.ok(day.dayOfMonth >= 1 && day.dayOfMonth <= 32);
    }
  });

  it('maps visible days onto the 1-8 cycle, four cycles per month', () => {
    assert.equal(cyclePositionForDay(1), 1);
    assert.equal(cyclePositionForDay(7), 7);
    assert.equal(cyclePositionForDay(8), 8);
    assert.equal(cyclePositionForDay(9), 1);
    assert.equal(cyclePositionForDay(32), 8);

    const izzuary = getMonthDays(0);
    assert.equal(izzuary[0].month, 'iZzuary');
    assert.equal(izzuary[0].label, 'Monday');
    assert.equal(izzuary[6].label, 'Rest Day');
    assert.equal(izzuary[6].isRestDay, true);
    assert.equal(izzuary[7].label, 'Sunday (Holy Day)');
    assert.equal(izzuary[7].isHolyDay, true);
    assert.equal(izzuary[31].dayOfMonth, 32);
    assert.equal(izzuary[31].label, 'Sunday (Holy Day)');

    assert.equal(getIzDay(10, 1).month, 'December');
    assert.equal(
      getYearDays().filter((day) => day.isRestDay).length,
      MONTHS_PER_YEAR * 4,
    );
    assert.equal(
      getYearDays().filter((day) => day.isHolyDay).length,
      MONTHS_PER_YEAR * 4,
    );
  });

  it('rejects out-of-range months, days, and cycle positions', () => {
    assert.throws(() => getIzDay(11, 1), RangeError);
    assert.throws(() => getIzDay(-1, 1), RangeError);
    assert.throws(() => getIzDay(0, 0), RangeError);
    assert.throws(() => getIzDay(0, 33), RangeError);
    assert.throws(() => getCyclePosition(9), RangeError);
    assert.throws(() => cyclePositionForDay(0), RangeError);
  });
});
