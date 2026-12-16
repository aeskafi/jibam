export interface CurrencyMeta {
  code: string;
  symbol: string;
  name_en: string;
  name_fa: string;
  name_tr: string;
  decimals: number;
}

export const SUPPORTED_CURRENCIES: CurrencyMeta[] = [
  { code: 'TRY', symbol: '₺', name_en: 'Turkish Lira', name_fa: 'لیر ترکیه', name_tr: 'Türk Lirası', decimals: 2 },
  { code: 'USD', symbol: '$', name_en: 'US Dollar', name_fa: 'دلار آمریکا', name_tr: 'ABD Doları', decimals: 2 },
  { code: 'EUR', symbol: '€', name_en: 'Euro', name_fa: 'یورو', name_tr: 'Euro', decimals: 2 },
  { code: 'GBP', symbol: '£', name_en: 'British Pound', name_fa: 'پوند بریتانیا', name_tr: 'İngiliz Sterlini', decimals: 2 },
  { code: 'IRT', symbol: 'تومان', name_en: 'Iranian Toman', name_fa: 'تومان ایران', name_tr: 'İran Tümeni', decimals: 0 },
  { code: 'IRR', symbol: '﷼', name_en: 'Iranian Rial', name_fa: 'ریال ایران', name_tr: 'İran Riyali', decimals: 0 },
  { code: 'GEL', symbol: '₾', name_en: 'Georgian Lari', name_fa: 'لاری گرجستان', name_tr: 'Gürcistan Larisi', decimals: 2 },
  { code: 'AED', symbol: 'د.إ', name_en: 'UAE Dirham', name_fa: 'درهم امارات', name_tr: 'BAE Dirhemi', decimals: 2 },
  { code: 'CAD', symbol: 'C$', name_en: 'Canadian Dollar', name_fa: 'دلار کانادا', name_tr: 'Kanada Doları', decimals: 2 },
];

export function normalizeCurrencyCode(raw: string | null | undefined, fallback = 'TRY'): string {
  const upper = (raw ?? '').trim().toUpperCase();
  if (!upper) return fallback;
  if (upper === 'TL' || upper === '₺') return 'TRY';
  if (upper === 'TOMAN' || upper === 'تومان') return 'IRT';
  if (upper === 'EURO' || upper === '€') return 'EUR';
  if (upper === '$' || upper === 'DOLLAR') return 'USD';
  if (upper === 'ریال' || upper === 'RIAL') return 'IRR';
  return upper;
}

export function getCurrencyMeta(code: string): CurrencyMeta {
  const upper = code.toUpperCase();
  return (
    SUPPORTED_CURRENCIES.find((c) => c.code === upper) ?? {
      code: upper,
      symbol: upper,
      name_en: upper,
      name_fa: upper,
      name_tr: upper,
      decimals: 2,
    }
  );
}

export function formatMoney(amount: number, currency: string, locale = 'en'): string {
  const meta = getCurrencyMeta(currency);
  const formatted = new Intl.NumberFormat(
    locale === 'fa' ? 'fa-IR' : locale === 'tr' ? 'tr-TR' : 'en-US',
    {
      minimumFractionDigits: meta.decimals,
      maximumFractionDigits: meta.decimals,
    }
  ).format(amount);
  return `${formatted} ${meta.symbol}`;
}
