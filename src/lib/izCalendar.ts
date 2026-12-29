/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The iZ calendar, restored from Izzie's design (Dec 29, 2026):
 *
 * - This is an eight-day week, not a nine-day week. The cycle runs 0-8.
 * - 0 is iZ.day: invisible, not there, and not counted. It is never
 *   rendered as an ordinary visible day cell and is not counted in a
 *   month's days.
 * - The visible week is 1-8: Monday, Tuesday, Wednesday, Thursday,
 *   Friday, Saturday, Rest Day, Sunday (Holy Day).
 * - Pillar 9 stays: invisible, and it can still be shown as pillar
 *   nine — it is not a ninth day of the week.
 * - A year has 11 months of 32 visible days each (352 visible days,
 *   four full 1-8 cycles per month).
 * - January and February are null and void, replaced by iZzuary.
 *   Month order: iZzuary, March, April, May, June, July, August,
 *   September, October, November, December.
 *
 * This is a structural calendar. No Gregorian/astronomical epoch
 * conversion is claimed or implied; if a current-date mapping is
 * added later, its epoch must be documented here explicitly.
 */

export const IZ_MONTHS = [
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
] as const;

export type IzMonthName = (typeof IZ_MONTHS)[number];

export const MONTHS_PER_YEAR = 11;
/** Visible days in the week: 1-8. Day 0 (iZ.day) is not counted. */
export const DAYS_PER_WEEK = 8;
export const VISIBLE_DAYS_PER_MONTH = 32;
export const VISIBLE_DAYS_PER_YEAR = MONTHS_PER_YEAR * VISIBLE_DAYS_PER_MONTH; // 352
export const CYCLES_PER_MONTH = VISIBLE_DAYS_PER_MONTH / DAYS_PER_WEEK; // 4

export interface IzCyclePosition {
  /** Cycle position, 0-8. */
  position: number;
  label: string;
  shortLabel: string;
  /** Day 0 (iZ.day) is invisible; positions 1-8 are visible. */
  visible: boolean;
}

/** The full 0-8 cycle. Position 0 is iZ.day: invisible, not there. */
export const IZ_CYCLE: readonly IzCyclePosition[] = [
  { position: 0, label: 'iZ.day', shortLabel: 'iZ', visible: false },
  { position: 1, label: 'Monday', shortLabel: 'M', visible: true },
  { position: 2, label: 'Tuesday', shortLabel: 'T', visible: true },
  { position: 3, label: 'Wednesday', shortLabel: 'W', visible: true },
  { position: 4, label: 'Thursday', shortLabel: 'T', visible: true },
  { position: 5, label: 'Friday', shortLabel: 'F', visible: true },
  { position: 6, label: 'Saturday', shortLabel: 'S', visible: true },
  { position: 7, label: 'Rest Day', shortLabel: 'Rest', visible: true },
  { position: 8, label: 'Sunday (Holy Day)', shortLabel: 'Holy', visible: true },
] as const;

/** Only the visible positions, 1-8. iZ.day (0) is never in this list. */
export const IZ_VISIBLE_CYCLE: readonly IzCyclePosition[] = IZ_CYCLE.filter(
  (entry) => entry.visible,
);

export interface IzDay {
  monthIndex: number; // 0-10
  month: IzMonthName;
  dayOfMonth: number; // 1-32, visible days only
  cyclePosition: number; // 1-8, never 0
  label: string;
  shortLabel: string;
  visible: true;
  isRestDay: boolean;
  isHolyDay: boolean;
}

/** True only for cycle position 0, iZ.day, which is invisible. */
export function isIzDay(cyclePosition: number): boolean {
  return cyclePosition === 0;
}

export function getCyclePosition(position: number): IzCyclePosition {
  if (!Number.isInteger(position) || position < 0 || position > 8) {
    throw new RangeError(`iZ cycle position must be an integer 0-8, got ${position}`);
  }
  return IZ_CYCLE[position];
}

/** Visible day-of-month (1-32) -> cycle position (1-8). Never returns 0. */
export function cyclePositionForDay(dayOfMonth: number): number {
  if (
    !Number.isInteger(dayOfMonth) ||
    dayOfMonth < 1 ||
    dayOfMonth > VISIBLE_DAYS_PER_MONTH
  ) {
    throw new RangeError(
      `iZ day of month must be an integer 1-${VISIBLE_DAYS_PER_MONTH}, got ${dayOfMonth}`,
    );
  }
  return ((dayOfMonth - 1) % DAYS_PER_WEEK) + 1;
}

export function getIzDay(monthIndex: number, dayOfMonth: number): IzDay {
  if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex >= MONTHS_PER_YEAR) {
    throw new RangeError(
      `iZ month index must be an integer 0-${MONTHS_PER_YEAR - 1}, got ${monthIndex}`,
    );
  }
  const cyclePosition = cyclePositionForDay(dayOfMonth);
  const entry = IZ_CYCLE[cyclePosition];
  return {
    monthIndex,
    month: IZ_MONTHS[monthIndex],
    dayOfMonth,
    cyclePosition,
    label: entry.label,
    shortLabel: entry.shortLabel,
    visible: true,
    isRestDay: cyclePosition === 7,
    isHolyDay: cyclePosition === 8,
  };
}

/** The 32 visible days of one month. iZ.day (0) is not among them. */
export function getMonthDays(monthIndex: number): IzDay[] {
  return Array.from({ length: VISIBLE_DAYS_PER_MONTH }, (_, i) =>
    getIzDay(monthIndex, i + 1),
  );
}

/** All 352 visible days of the 11-month year, in order. */
export function getYearDays(): IzDay[] {
  return IZ_MONTHS.flatMap((_, monthIndex) => getMonthDays(monthIndex));
}
