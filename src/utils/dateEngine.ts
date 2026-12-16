import type { CalendarSystem, UiLanguage } from '../shared/types';

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export const JALALI_MONTHS_FA = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
];

export const JALALI_MONTHS_LATIN = [
  'Farvardin', 'Ordibehesht', 'Khordad', 'Tir', 'Mordad', 'Shahrivar',
  'Mehr', 'Aban', 'Azar', 'Dey', 'Bahman', 'Esfand',
];

export const GREGORIAN_MONTHS_SHORT: Record<UiLanguage, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  tr: ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'],
  fa: ['ژانویه', 'فوریه', 'مارس', 'آوریل', 'مه', 'ژوئن', 'ژوئیه', 'اوت', 'سپتامبر', 'اکتبر', 'نوامبر', 'دسامبر'],
};

export function toLatinDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
}

export function toPersianDigits(input: string): string {
  return input.replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
}

export function formatIsoYmd(gy: number, gm: number, gd: number): string {
  return `${String(gy).padStart(4, '0')}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`;
}

export function todayIsoDate(): string {
  const now = new Date();
  return formatIsoYmd(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function gregorianMonthLength(gy: number, gm: number): number {
  if (gm < 1 || gm > 12) return 31;
  return new Date(gy, gm, 0).getDate();
}

// --- Self-contained astronomical/arithmetic Gregorian <-> Jalali algorithm ---
// Zero external CJS/ESM interop dependencies.

const JALALI_BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192,
  2262, 2324, 2394, 2456, 3178,
];

function div(a: number, b: number): number {
  return ~~(a / b);
}

function mod(a: number, b: number): number {
  return a - ~~(a / b) * b;
}

function jalCal(jy: number): { leap: number; gy: number; march: number } {
  const bl = JALALI_BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = JALALI_BREAKS[0];
  let jm = 0;
  let jump = 0;

  if (jy < jp || jy >= JALALI_BREAKS[bl - 1]) {
    throw new Error(`Invalid Jalali year: ${jy}`);
  }

  for (let i = 1; i < bl; i += 1) {
    jm = JALALI_BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }

  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) {
    leapJ += 1;
  }

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  if (jump - n < 6) {
    n = n - jump + div(jump + 4, 33) * 33;
  }
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) {
    leap = 4;
  }

  return { leap, gy, march };
}

export function g2d(gy: number, gm: number, gd: number): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

export function d2g(jdn: number): { gy: number; gm: number; gd: number } {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

export function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

export function d2j(jdn: number): { jy: number; jm: number; jd: number } {
  const gy = d2g(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;
  let jm = 0;
  let jd = 0;

  if (k >= 0) {
    if (k <= 185) {
      jm = 1 + div(k, 31);
      jd = mod(k, 31) + 1;
      return { jy, jm, jd };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) {
      k += 1;
    }
  }
  jm = 7 + div(k, 30);
  jd = mod(k, 30) + 1;
  return { jy, jm, jd };
}

export function toJalaali(gy: number, gm: number, gd: number): { jy: number; jm: number; jd: number } {
  return d2j(g2d(gy, gm, gd));
}

export function toGregorian(jy: number, jm: number, jd: number): { gy: number; gm: number; gd: number } {
  return d2g(j2d(jy, jm, jd));
}

export function isLeapJalaaliYear(jy: number): boolean {
  return jalCal(jy).leap === 0;
}

export function jalaliMonthLength(jy: number, jm: number): number {
  if (jy < 1300 || jy > 1500 || jm < 1 || jm > 12) return 30;
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isLeapJalaaliYear(jy) ? 30 : 29;
}

export function isValidJalaaliDate(jy: number, jm: number, jd: number): boolean {
  return jy >= 1300 && jy <= 1500 && jm >= 1 && jm <= 12 && jd >= 1 && jd <= jalaliMonthLength(jy, jm);
}

export function isValidIsoDate(isoDate: string): boolean {
  const clean = toLatinDigits(String(isoDate || '')).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!m) return false;
  const gy = Number(m[1]);
  const gm = Number(m[2]);
  const gd = Number(m[3]);
  if (gy < 1900 || gy > 2100 || gm < 1 || gm > 12) return false;
  return gd >= 1 && gd <= gregorianMonthLength(gy, gm);
}

/**
 * Deterministic Gregorian ISO (`YYYY-MM-DD`) -> Jalali `{ jy, jm, jd }`.
 * Strict Guard:
 * - If input year < 1700 (already Jalali), returns `{ jy, jm, jd }` untouched. NEVER adds or subtracts 621.
 * - Only converts Gregorian years `1900..2100`.
 */
export function gregorianToJalali(isoDate: string): { jy: number; jm: number; jd: number } | null {
  const clean = toLatinDigits(String(isoDate || '')).trim();
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(clean);
  if (!m) return null;

  const y = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);

  // Already Jalali (< 1700) — return untouched
  if (y < 1700) {
    if (!isValidJalaaliDate(y, month, day)) return null;
    return { jy: y, jm: month, jd: day };
  }

  // Strict Gregorian year guard (1900..2100)
  if (y < 1900 || y > 2100) return null;
  if (month < 1 || month > 12 || day < 1 || day > gregorianMonthLength(y, month)) return null;

  return toJalaali(y, month, day);
}

/**
 * Deterministic Jalali `(jy, jm, jd)` -> Gregorian ISO `YYYY-MM-DD`.
 * Strict Guard:
 * - If input `jy > 1700` (already Gregorian), returns normalized `YYYY-MM-DD` untouched (for `1900..2100`) or `null`. NEVER adds 621!
 * - Only converts Jalali years `1300..1500`.
 */
export function jalaliToGregorian(jy: number, jm: number, jd: number): string | null {
  // Already Gregorian (> 1700) — NEVER add 621!
  if (jy > 1700) {
    if (jy < 1900 || jy > 2100 || jm < 1 || jm > 12) return null;
    const clampedDay = Math.min(Math.max(1, jd), gregorianMonthLength(jy, jm));
    return formatIsoYmd(jy, jm, clampedDay);
  }

  // Strict Jalali year guard (1300..1500)
  if (jy < 1300 || jy > 1500 || jm < 1 || jm > 12) return null;
  const clampedDay = Math.min(Math.max(1, jd), jalaliMonthLength(jy, jm));
  if (!isValidJalaaliDate(jy, jm, clampedDay)) return null;

  const { gy, gm, gd } = toGregorian(jy, jm, clampedDay);
  return formatIsoYmd(gy, gm, gd);
}

// Backwards-compatible aliases
export const isoToJalali = gregorianToJalali;
export const jalaliToIso = jalaliToGregorian;

export function formatDisplayDate(
  isoDate: string,
  calendarSystem: CalendarSystem,
  uiLanguage: UiLanguage
): string {
  if (!isoDate) return '';
  if (calendarSystem === 'JALALI') {
    const j = gregorianToJalali(isoDate);
    if (!j) return isoDate;
    const formatted = `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`;
    return uiLanguage === 'fa' ? toPersianDigits(formatted) : formatted;
  }

  // Guard: if a Jalali date string (< 1700) ever reached display in Gregorian mode, normalize it
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(toLatinDigits(isoDate).trim());
  if (m) {
    const y = Number(m[1]);
    if (y >= 1300 && y <= 1500) {
      return jalaliToGregorian(y, Number(m[2]), Number(m[3])) ?? isoDate;
    }
  }
  return isoDate;
}

export function getMonthLabel(
  isoMonth: string, // YYYY-MM
  calendarSystem: CalendarSystem,
  uiLanguage: UiLanguage
): string {
  const m = /^(\d{4})-(\d{2})$/.exec(isoMonth);
  if (!m) return isoMonth;
  if (calendarSystem === 'JALALI') {
    const j = gregorianToJalali(`${isoMonth}-15`);
    if (!j) return isoMonth;
    const formatted = `${j.jy}/${String(j.jm).padStart(2, '0')}`;
    return uiLanguage === 'fa' ? toPersianDigits(formatted) : formatted;
  }
  return isoMonth;
}

export function getJalaliMonthBounds(jy: number, jm: number): { startDate: string; endDate: string } {
  const daysInMonth = jalaliMonthLength(jy, jm);
  const startDate = jalaliToGregorian(jy, jm, 1) ?? '';
  const endDate = jalaliToGregorian(jy, jm, daysInMonth) ?? '';
  return { startDate, endDate };
}
