import {
  toLatinDigits,
  toPersianDigits,
  gregorianToJalali,
  jalaliToGregorian,
  isoToJalali,
  jalaliToIso,
  formatDisplayDate,
  getMonthLabel,
  getJalaliMonthBounds,
} from '../utils/dateEngine';

export {
  toLatinDigits,
  toPersianDigits,
  gregorianToJalali,
  jalaliToGregorian,
  isoToJalali,
  jalaliToIso,
  formatDisplayDate,
  getMonthLabel,
  getJalaliMonthBounds,
};

/**
 * Universal Date Parser (`parseFlexibleDate`):
 * Normalizes messy date inputs from SheetJS / Excel / CSV:
 * - Excel numeric serial dates (e.g., 44131, 46326) via epoch conversion
 * - Native JS Date objects
 * - ISO YYYY-MM-DD / YYYY/MM/DD
 * - Jalali YYYY/MM/DD or YYYY-MM-DD (Persian/Arabic/Latin digits, year 1300-1500)
 * - Turkish/European DD.MM.YYYY or DD/MM/YYYY
 */
export function parseFlexibleDate(raw: unknown): string | null {
  if (raw == null) return null;

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 90000) {
    // Excel serial date (days since 1899-12-30)
    const utcDays = Math.floor(raw - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString().slice(0, 10);
    }
  }

  const str = toLatinDigits(String(raw)).trim();
  if (!str || /^#/.test(str)) return null;

  // Numeric Excel serial passed as string (e.g., "44131" or "46326.5")
  if (/^\d{5}(?:\.\d+)?$/.test(str)) {
    const serial = Number(str);
    if (serial > 20000 && serial < 90000) {
      const utcDays = Math.floor(serial - 25569);
      const dt = new Date(utcDays * 86400 * 1000);
      if (!Number.isNaN(dt.getTime())) {
        return dt.toISOString().slice(0, 10);
      }
    }
  }

  // YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  const ymd = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(str);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    if (y >= 1300 && y <= 1500) {
      return jalaliToIso(y, m, d);
    }
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  // DD.MM.YYYY or DD/MM/YYYY or DD-MM-YYYY
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s].*)?$/.exec(str);
  if (dmy) {
    const a = Number(dmy[1]);
    const b = Number(dmy[2]);
    const y = Number(dmy[3]);
    if (y >= 1300 && y <= 1500) {
      return jalaliToIso(y, b, a);
    }
    // If b > 12, assume MM/DD/YYYY
    const month = b > 12 ? a : b;
    const day = b > 12 ? b : a;
    if (y >= 1900 && y <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(y).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // Fallback JS Date parse
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 1900 && parsed.getFullYear() <= 2100) {
    return parsed.toISOString().slice(0, 10);
  }

  return null;
}

export const normalizeAnyDate = parseFlexibleDate;
