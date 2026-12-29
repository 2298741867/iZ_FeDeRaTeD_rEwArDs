/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The iZ calendar: an eight-day week, not a nine-day week. Cycle 0-8,
 * where 0 (iZ.day) is invisible, not counted, and never rendered as a
 * day cell. Visible days run 1-8 (Monday-Saturday, Rest Day, Sunday
 * the Holy Day), 11 months of 32 visible days. Pillar 9 stays —
 * invisible, shown as pillar nine, never a ninth day.
 * January and February are null and void, replaced by iZzuary.
 */

import React, { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, EyeOff } from 'lucide-react';
import {
  IZ_MONTHS,
  IZ_VISIBLE_CYCLE,
  MONTHS_PER_YEAR,
  VISIBLE_DAYS_PER_MONTH,
  VISIBLE_DAYS_PER_YEAR,
  getMonthDays,
} from '../lib/izCalendar';

export const IzCalendarTab: React.FC = () => {
  const [monthIndex, setMonthIndex] = useState(0);
  const days = getMonthDays(monthIndex);

  const stepMonth = (delta: number) =>
    setMonthIndex((prev) => (prev + delta + MONTHS_PER_YEAR) % MONTHS_PER_YEAR);

  return (
    <section className="space-y-6">
      <div className="rounded-xl bg-[#0d121f] border border-slate-800 p-6 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <CalendarDays className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-cinzel text-xl font-bold text-white">The iZ Calendar</h2>
            <p className="text-xs text-slate-400">
              Eight-day week • Cycle 0-8 • {MONTHS_PER_YEAR} months • {VISIBLE_DAYS_PER_MONTH} visible days
              each • {VISIBLE_DAYS_PER_YEAR} visible days a year
            </p>
          </div>
        </div>
        <p className="text-sm text-slate-300">
          January and February are null and void, replaced by{' '}
          <strong className="text-amber-300">iZzuary</strong>. The visible cycle runs
          1-8: Monday, Tuesday, Wednesday, Thursday, Friday, Saturday,{' '}
          <strong className="text-emerald-300">Rest Day</strong>, and{' '}
          <strong className="text-amber-300">Sunday (Holy Day)</strong>.
        </p>
        <p className="flex items-center gap-2 text-xs text-slate-500">
          <EyeOff className="w-3.5 h-3.5" />
          <span>
            0 is iZ.day — invisible, not there, and not counted. It holds the
            cycle together and is never shown as a day. Pillar 9 stays too —
            invisible 🫥, shown as pillar nine, not a ninth day of the week.
          </span>
        </p>
      </div>

      <div className="rounded-xl bg-[#0d121f] border border-slate-800 p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => stepMonth(-1)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:border-amber-500/40 text-xs font-medium transition-colors"
            aria-label="Previous month"
          >
            <ChevronLeft className="w-4 h-4" /> Prev
          </button>
          <h3 className="font-cinzel text-lg font-bold text-white">
            {IZ_MONTHS[monthIndex]}
            <span className="ml-2 text-xs font-mono font-medium text-slate-500">
              month {monthIndex + 1} of {MONTHS_PER_YEAR}
            </span>
          </h3>
          <button
            type="button"
            onClick={() => stepMonth(1)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:border-amber-500/40 text-xs font-medium transition-colors"
            aria-label="Next month"
          >
            Next <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {IZ_MONTHS.map((month, index) => (
            <button
              key={month}
              type="button"
              onClick={() => setMonthIndex(index)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-medium border transition-colors ${
                index === monthIndex
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'text-slate-400 border-slate-800 hover:text-slate-200 hover:border-slate-600'
              }`}
            >
              {month}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 text-center">
          {IZ_VISIBLE_CYCLE.map((entry) => (
            <div
              key={entry.position}
              className={`rounded-lg px-1 py-2 border ${
                entry.position === 7
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : entry.position === 8
                    ? 'bg-amber-500/10 border-amber-500/40 text-amber-300'
                    : 'bg-slate-900/80 border-slate-800 text-slate-300'
              }`}
              title={entry.label}
            >
              <div className="text-[10px] font-mono text-slate-500">{entry.position}</div>
              <div className="text-[11px] font-semibold leading-tight">{entry.label}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
          {days.map((day) => (
            <div
              key={`${day.month}-${day.dayOfMonth}`}
              className={`rounded-lg px-1 py-2.5 text-center border ${
                day.isRestDay
                  ? 'bg-emerald-500/10 border-emerald-500/30'
                  : day.isHolyDay
                    ? 'bg-amber-500/10 border-amber-500/40'
                    : 'bg-[#090d16] border-slate-800/80'
              }`}
              title={`${day.month} ${day.dayOfMonth} — ${day.label}`}
            >
              <div
                className={`text-sm font-bold font-mono ${
                  day.isRestDay
                    ? 'text-emerald-300'
                    : day.isHolyDay
                      ? 'text-amber-300'
                      : 'text-slate-100'
                }`}
              >
                {day.dayOfMonth}
              </div>
              <div className="text-[10px] text-slate-500 leading-tight">
                {day.isRestDay ? 'Rest Day' : day.isHolyDay ? 'Sunday · Holy' : day.label}
              </div>
            </div>
          ))}
        </div>

        <p className="text-[11px] text-slate-500">
          Four full 1-8 cycles make each month's {VISIBLE_DAYS_PER_MONTH} visible days.
          Day 0, iZ.day, is not rendered above — invisible, not there.
        </p>
      </div>
    </section>
  );
};
