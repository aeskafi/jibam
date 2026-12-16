import type { FxRateResult } from '../../shared/types';
import type { LedgerRepository } from '../db/ledger';

async function fetchWithTimeout(url: string, timeoutMs = 4000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveFromOpenErApi(from: string, to: string): Promise<number | null> {
  const apiFrom = from === 'IRT' ? 'IRR' : from;
  const apiTo = to === 'IRT' ? 'IRR' : to;
  const res = await fetchWithTimeout(`https://open.er-api.com/v6/latest/${encodeURIComponent(apiFrom)}`);
  if (!res.ok) return null;
  const data = (await res.json()) as { result?: string; rates?: Record<string, number> };
  if (data.result !== 'success' || !data.rates || typeof data.rates[apiTo] !== 'number') {
    return null;
  }
  let rate = data.rates[apiTo];
  if (from === 'IRT' && to !== 'IRT') rate *= 10; // 1 IRT = 10 IRR
  if (to === 'IRT' && from !== 'IRT') rate /= 10;
  return rate;
}

async function fetchLiveFromFrankfurter(from: string, to: string): Promise<number | null> {
  if (from === 'IRT' || to === 'IRT' || from === 'IRR' || to === 'IRR') {
    return null; // Frankfurter does not support IRR/IRT
  }
  const res = await fetchWithTimeout(
    `https://api.frankfurter.app/latest?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { rates?: Record<string, number> };
  if (!data.rates || typeof data.rates[to] !== 'number') return null;
  return data.rates[to];
}

export class FxService {
  constructor(private readonly ledger: LedgerRepository) {}

  async getRate(fromCurrency: string, toCurrency: string): Promise<FxRateResult> {
    const from = fromCurrency.toUpperCase();
    const to = toCurrency.toUpperCase();
    const nowIso = new Date().toISOString();

    if (from === to) {
      return {
        from,
        to,
        rate: 1,
        source: 'MANUAL',
        fetched_at: nowIso,
        is_offline_fallback: false,
      };
    }

    // Special exact ratio between IRR and IRT
    if (from === 'IRT' && to === 'IRR') {
      return { from, to, rate: 10, source: 'MANUAL', fetched_at: nowIso, is_offline_fallback: false };
    }
    if (from === 'IRR' && to === 'IRT') {
      return { from, to, rate: 0.1, source: 'MANUAL', fetched_at: nowIso, is_offline_fallback: false };
    }

    try {
      let liveRate = await fetchLiveFromOpenErApi(from, to);
      if (liveRate == null) {
        liveRate = await fetchLiveFromFrankfurter(from, to);
      }

      if (liveRate != null && Number.isFinite(liveRate) && liveRate > 0) {
        this.ledger.upsertFxRate(from, to, liveRate);
        return {
          from,
          to,
          rate: liveRate,
          source: 'LIVE_API',
          fetched_at: nowIso,
          is_offline_fallback: false,
        };
      }
    } catch {
      // Offline or timeout — fall back to SQLite cache
    }

    const cachedRate = this.ledger.getCachedRate(from, to);
    const cacheRow = this.ledger.db
      .prepare('SELECT fetched_at FROM fx_rates_cache WHERE from_currency = ? AND to_currency = ?')
      .get(from, to) as { fetched_at: string } | undefined;

    return {
      from,
      to,
      rate: cachedRate,
      source: 'HISTORICAL_CACHE',
      fetched_at: cacheRow?.fetched_at ?? nowIso,
      is_offline_fallback: true,
    };
  }
}
