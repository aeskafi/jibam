import React from 'react';
import { Calendar, X } from 'lucide-react';
import {
  GREGORIAN_MONTHS_SHORT,
  JALALI_MONTHS_FA,
  JALALI_MONTHS_LATIN,
  formatIsoYmd,
  gregorianMonthLength,
  gregorianToJalali,
  isValidIsoDate,
  jalaliMonthLength,
  jalaliToGregorian,
  toLatinDigits,
  toPersianDigits,
  todayIsoDate,
} from '../../utils/dateEngine';
import type { CalendarSystem, UiLanguage } from '../../shared/types';

export interface SmartDatePickerProps {
  value: string; // Strict Gregorian ISO YYYY-MM-DD (or '' when allowEmpty)
  onChange: (newIsoDate: string) => void;
  calendarSystem: CalendarSystem;
  uiLanguage: UiLanguage;
  allowEmpty?: boolean;
  placeholder?: string;
  className?: string;
}

const selectCls =
  'rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 shadow-sm focus:border-brand-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100';

export const SmartDatePicker: React.FC<SmartDatePickerProps> = ({
  value,
  onChange,
  calendarSystem,
  uiLanguage,
  allowEmpty = false,
  placeholder,
  className = '',
}) => {
  const cleanValue = toLatinDigits(String(value || '')).trim();
  const hasValue = isValidIsoDate(cleanValue);

  if (allowEmpty && !hasValue) {
    return (
      <button
        type="button"
        onClick={() => onChange(todayIsoDate())}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-500 hover:border-brand-400 hover:text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 ${className}`}
      >
        <Calendar className="h-3.5 w-3.5" />
        <span>{placeholder || 'YYYY-MM-DD'}</span>
      </button>
    );
  }

  // Fallback safely to today's Gregorian ISO if value is missing/invalid for required pickers
  const effectiveIso = hasValue ? cleanValue : todayIsoDate();

  if (calendarSystem === 'JALALI') {
    const j = gregorianToJalali(effectiveIso) ?? gregorianToJalali(todayIsoDate())!;
    const minY = Math.min(1399, j.jy);
    const maxY = Math.max(1415, j.jy);
    const years = Array.from({ length: maxY - minY + 1 }, (_, i) => minY + i);
    const months = uiLanguage === 'fa' ? JALALI_MONTHS_FA : JALALI_MONTHS_LATIN;
    const maxDay = jalaliMonthLength(j.jy, j.jm);

    const updateJalali = (ny: number, nm: number, nd: number) => {
      const clampedDay = Math.min(nd, jalaliMonthLength(ny, nm));
      const iso = jalaliToGregorian(ny, nm, clampedDay);
      if (iso) onChange(iso);
    };

    return (
      <div className={`inline-flex flex-wrap items-center gap-1 ${className}`}>
        <select
          aria-label="Jalali Year"
          value={j.jy}
          onChange={(e) => updateJalali(Number(e.target.value), j.jm, j.jd)}
          className={selectCls}
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {uiLanguage === 'fa' ? toPersianDigits(String(y)) : y}
            </option>
          ))}
        </select>
        <select
          aria-label="Jalali Month"
          value={j.jm}
          onChange={(e) => updateJalali(j.jy, Number(e.target.value), j.jd)}
          className={selectCls}
        >
          {months.map((label, idx) => (
            <option key={idx + 1} value={idx + 1}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Jalali Day"
          value={j.jd}
          onChange={(e) => updateJalali(j.jy, j.jm, Number(e.target.value))}
          className={selectCls}
        >
          {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
            <option key={d} value={d}>
              {uiLanguage === 'fa' ? toPersianDigits(String(d).padStart(2, '0')) : String(d).padStart(2, '0')}
            </option>
          ))}
        </select>
        {allowEmpty && (
          <button
            type="button"
            onClick={() => onChange('')}
            title="Clear"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  }

  // GREGORIAN mode — unified Year / Month / Day selectors (no native <input type="date">)
  const [gy, gm, gd] = effectiveIso.split('-').map(Number);
  const minY = Math.min(2018, gy);
  const maxY = Math.max(2035, gy);
  const years = Array.from({ length: maxY - minY + 1 }, (_, i) => minY + i);
  const months = GREGORIAN_MONTHS_SHORT[uiLanguage] ?? GREGORIAN_MONTHS_SHORT.en;
  const maxDay = gregorianMonthLength(gy, gm);

  const updateGregorian = (ny: number, nm: number, nd: number) => {
    const clampedDay = Math.min(nd, gregorianMonthLength(ny, nm));
    onChange(formatIsoYmd(ny, nm, clampedDay));
  };

  return (
    <div className={`inline-flex flex-wrap items-center gap-1 ${className}`}>
      <select
        aria-label="Gregorian Year"
        value={gy}
        onChange={(e) => updateGregorian(Number(e.target.value), gm, gd)}
        className={selectCls}
      >
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
      <select
        aria-label="Gregorian Month"
        value={gm}
        onChange={(e) => updateGregorian(gy, Number(e.target.value), gd)}
        className={selectCls}
      >
        {months.map((label, idx) => (
          <option key={idx + 1} value={idx + 1}>
            {label}
          </option>
        ))}
      </select>
      <select
        aria-label="Gregorian Day"
        value={gd}
        onChange={(e) => updateGregorian(gy, gm, Number(e.target.value))}
        className={selectCls}
      >
        {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
          <option key={d} value={d}>
            {String(d).padStart(2, '0')}
          </option>
        ))}
      </select>
      {allowEmpty && (
        <button
          type="button"
          onClick={() => onChange('')}
          title="Clear"
          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
};
