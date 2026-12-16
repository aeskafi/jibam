import Database from 'better-sqlite3';
import { seedDefaults } from './seed';
import type {
  AppSettings,
  Category,
  CategoryMergeResult,
  CategoryPatch,
  CategoryWithStats,
  DashboardFilter,
  DashboardSummary,
  DuplicateCategoryCluster,
  Entity,
  EntityStatement,
  FxRateCache,
  ImportCommitPayload,
  JibamSnapshotPayload,
  PersonBalance,
  RecurringSubscription,
  ReportFilter,
  ReportGroupRow,
  ReportResult,
  ReportSummaryStats,
  ReportTransactionRow,
  SnapshotRestoreResult,
  TaskProgress,
  Transaction,
  TransactionFilter,
  TransactionInput,
  Wallet,
  WalletWithBalance,
} from '../../shared/types';

function normalizeCategoryToken(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, ' ')
    .replace(/[&/\\|,._\-()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stemWord(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith('es')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function normalizedStem(raw: string): string {
  const norm = normalizeCategoryToken(raw);
  if (!norm) return '';
  return norm
    .split(' ')
    .filter((w) => w && w !== 'and' && w !== 'the' && w !== 'و')
    .map(stemWord)
    .join(' ');
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

function compareCategoryNames(
  a: Category,
  b: Category
): { score: number; reason: DuplicateCategoryCluster['reason'] } | null {
  const aNames = Array.from(
    new Set([a.name_en, a.name_fa, a.name_tr].map(normalizedStem).filter((s) => s.length >= 2))
  );
  const bNames = Array.from(
    new Set([b.name_en, b.name_fa, b.name_tr].map(normalizedStem).filter((s) => s.length >= 2))
  );

  let bestScore = 0;
  let bestReason: DuplicateCategoryCluster['reason'] = 'SIMILAR_NAME';

  for (const na of aNames) {
    for (const nb of bNames) {
      if (na === nb) {
        return { score: 1, reason: 'EXACT_MATCH' };
      }

      // Token/word overlap or clean substring match
      const aTokens = na.split(' ').filter((w) => w.length >= 3);
      const bTokens = nb.split(' ').filter((w) => w.length >= 3);
      const shorter = na.length <= nb.length ? na : nb;
      const longer = na.length <= nb.length ? nb : na;
      if (shorter.length >= 4 && longer.includes(shorter)) {
        const subScore = Math.max(0.84, shorter.length / longer.length);
        if (subScore > bestScore) {
          bestScore = subScore;
          bestReason = 'SUBSTRING_MATCH';
        }
      } else if (aTokens.length > 0 && bTokens.length > 0) {
        const setB = new Set(bTokens);
        const shared = aTokens.filter((tok) => setB.has(tok));
        if (shared.length > 0) {
          const jaccard = shared.length / Math.min(aTokens.length, bTokens.length);
          if (jaccard >= 1 && shared.some((w) => w.length >= 4)) {
            const score = 0.85;
            if (score > bestScore) {
              bestScore = score;
              bestReason = 'SUBSTRING_MATCH';
            }
          }
        }
      }

      const maxLen = Math.max(na.length, nb.length);
      if (maxLen >= 4) {
        const dist = levenshteinDistance(na, nb);
        const sim = 1 - dist / maxLen;
        if (sim >= 0.78 && sim > bestScore) {
          bestScore = sim;
          bestReason = 'SIMILAR_NAME';
        }
      }
    }
  }

  return bestScore >= 0.78 ? { score: Number(bestScore.toFixed(2)), reason: bestReason } : null;
}

export class LedgerRepository {
  constructor(public readonly db: Database.Database) {}

  // --- Settings ---
  getSettings(): AppSettings {
    return this.db.prepare('SELECT * FROM settings WHERE id = 1').get() as AppSettings;
  }

  updateSettings(patch: Partial<Omit<AppSettings, 'id'>>): AppSettings {
    const current = this.getSettings();
    const next = { ...current, ...patch };
    this.db
      .prepare(
        `UPDATE settings SET
          base_currency = ?,
          ui_language = ?,
          calendar_system = ?,
          smtp_config_json = ?,
          backup_schedule = ?,
          theme = ?,
          last_backup_at = ?
        WHERE id = 1`
      )
      .run(
        next.base_currency,
        next.ui_language,
        next.calendar_system,
        next.smtp_config_json,
        next.backup_schedule,
        next.theme ?? 'SYSTEM',
        next.last_backup_at ?? null
      );
    return this.getSettings();
  }

  listCachedFxRates(): FxRateCache[] {
    return this.db
      .prepare('SELECT * FROM fx_rates_cache ORDER BY from_currency ASC, to_currency ASC')
      .all() as FxRateCache[];
  }

  // --- FX Rate Lookup Helper (from cache) ---
  getCachedRate(fromCurrency: string, toCurrency: string): number {
    const from = fromCurrency.toUpperCase();
    const to = toCurrency.toUpperCase();
    if (from === to || from === 'MULTI' || to === 'MULTI') return 1;
    if (from === 'IRT' && to === 'IRR') return 10;
    if (from === 'IRR' && to === 'IRT') return 0.1;

    const direct = this.getDirectOrInverseRate(from, to);
    if (direct != null) return direct;

    // Bridge IRR <-> IRT if only one of them is cached
    if (from === 'IRR') {
      const r = this.getDirectOrInverseRate('IRT', to);
      if (r != null) return r / 10;
    }
    if (from === 'IRT') {
      const r = this.getDirectOrInverseRate('IRR', to);
      if (r != null) return r * 10;
    }
    if (to === 'IRR') {
      const r = this.getDirectOrInverseRate(from, 'IRT');
      if (r != null) return r * 10;
    }
    if (to === 'IRT') {
      const r = this.getDirectOrInverseRate(from, 'IRR');
      if (r != null) return r / 10;
    }

    // Cross via USD if available
    if (from !== 'USD' && to !== 'USD') {
      const fromUsd = this.getDirectOrInverseRate(from, 'USD');
      const usdTo = this.getDirectOrInverseRate('USD', to);
      if (fromUsd && usdTo) return fromUsd * usdTo;
    }
    return 1;
  }

  private getDirectOrInverseRate(from: string, to: string): number | null {
    const d = this.db
      .prepare('SELECT rate FROM fx_rates_cache WHERE from_currency = ? AND to_currency = ?')
      .get(from, to) as { rate: number } | undefined;
    if (d && d.rate > 0) return d.rate;
    const inv = this.db
      .prepare('SELECT rate FROM fx_rates_cache WHERE from_currency = ? AND to_currency = ?')
      .get(to, from) as { rate: number } | undefined;
    if (inv && inv.rate > 0) return 1 / inv.rate;
    return null;
  }

  upsertFxRate(fromCurrency: string, toCurrency: string, rate: number): void {
    this.db
      .prepare(
        `INSERT INTO fx_rates_cache (from_currency, to_currency, rate, fetched_at)
         VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT(from_currency, to_currency)
         DO UPDATE SET rate = excluded.rate, fetched_at = datetime('now')`
      )
      .run(fromCurrency.toUpperCase(), toCurrency.toUpperCase(), rate);
  }

  // --- Wallets ---
  listWallets(includeArchived = false): Wallet[] {
    const sql = includeArchived
      ? 'SELECT * FROM wallets ORDER BY id ASC'
      : 'SELECT * FROM wallets WHERE is_archived = 0 ORDER BY id ASC';
    return this.db.prepare(sql).all() as Wallet[];
  }

  listWalletsWithBalances(includeArchived = false): WalletWithBalance[] {
    const settings = this.getSettings();
    const wallets = this.listWallets(includeArchived);
    const walletMap = new Map(wallets.map((w) => [w.id, w]));

    const rows = this.db
      .prepare(
        `SELECT
          tx_type,
          source_wallet_id,
          target_wallet_id,
          original_amount,
          original_currency,
          target_amount,
          target_currency,
          base_amount
        FROM transactions`
      )
      .all() as Array<{
      tx_type: string;
      source_wallet_id: number;
      target_wallet_id: number | null;
      original_amount: number;
      original_currency: string;
      target_amount: number | null;
      target_currency: string | null;
      base_amount: number;
    }>;

    const deltas = new Map<number, number>();
    const subDeltas = new Map<number, Map<string, number>>();

    const convertForWallet = (
      amount: number,
      txCurrency: string,
      walletCurrency: string,
      txBaseAmount: number
    ): number => {
      const tc = txCurrency.toUpperCase();
      const wc = walletCurrency.toUpperCase();
      if (tc === wc) return amount;
      if (tc === 'IRT' && wc === 'IRR') return amount * 10;
      if (tc === 'IRR' && wc === 'IRT') return amount / 10;
      if (wc === settings.base_currency.toUpperCase() && txBaseAmount > 0) {
        return txBaseAmount;
      }
      return amount * this.getCachedRate(tc, wc);
    };

    const applyDelta = (
      walletId: number,
      signedAmount: number,
      txCurrency: string,
      txBaseAmount: number
    ) => {
      const w = walletMap.get(walletId);
      if (!w) return;
      const wc = w.base_currency.toUpperCase();
      if (wc === 'MULTI') {
        let map = subDeltas.get(walletId);
        if (!map) {
          map = new Map<string, number>();
          subDeltas.set(walletId, map);
        }
        const tc = txCurrency.toUpperCase();
        map.set(tc, (map.get(tc) ?? 0) + signedAmount);
      } else {
        const converted = convertForWallet(signedAmount, txCurrency, wc, txBaseAmount);
        deltas.set(walletId, (deltas.get(walletId) ?? 0) + converted);
      }
    };

    for (const tx of rows) {
      const amt = Math.abs(tx.original_amount);
      const targetAmt = tx.target_amount != null ? Math.abs(tx.target_amount) : amt;
      const origCurr = tx.original_currency || settings.base_currency;
      const targetCurr = tx.target_currency || origCurr;

      switch (tx.tx_type) {
        case 'EXPENSE':
        case 'RECEIVABLE':
          applyDelta(tx.source_wallet_id, -amt, origCurr, tx.base_amount);
          break;
        case 'INCOME':
        case 'PAYABLE':
        case 'EXPENSE_REFUND':
          applyDelta(tx.source_wallet_id, amt, origCurr, tx.base_amount);
          break;
        case 'BALANCE_ADJUSTMENT':
          if (tx.target_wallet_id != null) {
            applyDelta(tx.target_wallet_id, targetAmt, targetCurr, tx.base_amount);
          } else {
            applyDelta(tx.source_wallet_id, -amt, origCurr, tx.base_amount);
          }
          break;
        case 'DEBT_WAIVER':
        case 'EXPENSE_BY_PERSON':
        case 'DEBT_ADJUSTMENT':
          // Non-cash debt forgiveness, adjustment, or direct payment by another person: zero wallet impact
          break;
        case 'TRANSFER':
        case 'EXCHANGE':
          applyDelta(tx.source_wallet_id, -amt, origCurr, tx.base_amount);
          if (tx.target_wallet_id != null) {
            const targetW = walletMap.get(tx.target_wallet_id);
            const useBaseAsTarget =
              tx.tx_type === 'EXCHANGE' &&
              tx.target_amount == null &&
              targetW &&
              targetW.base_currency.toUpperCase() === settings.base_currency.toUpperCase() &&
              tx.base_amount > 0;
            if (useBaseAsTarget) {
              applyDelta(tx.target_wallet_id, tx.base_amount, settings.base_currency, tx.base_amount);
            } else {
              applyDelta(tx.target_wallet_id, targetAmt, targetCurr, tx.base_amount);
            }
          }
          break;
        case 'DEBT_SETTLEMENT': {
          const receivingWalletId = tx.target_wallet_id ?? tx.source_wallet_id;
          applyDelta(receivingWalletId, targetAmt, targetCurr, tx.base_amount);
          break;
        }
      }
    }

    return wallets.map((w) => {
      if (w.base_currency.toUpperCase() === 'MULTI') {
        const map = subDeltas.get(w.id) ?? new Map<string, number>();
        const sub_balances: Record<string, number> = {};
        let totalBase = w.initial_balance;
        for (const [curr, bal] of map.entries()) {
          if (Math.abs(bal) > 0.0001) {
            sub_balances[curr] = bal;
            totalBase += bal * this.getCachedRate(curr, settings.base_currency);
          }
        }
        return {
          ...w,
          current_balance: totalBase,
          base_currency_balance: totalBase,
          sub_balances,
        };
      }

      const current_balance = w.initial_balance + (deltas.get(w.id) ?? 0);
      const rate = this.getCachedRate(w.base_currency, settings.base_currency);
      return {
        ...w,
        current_balance,
        base_currency_balance: current_balance * rate,
      };
    });
  }

  createWallet(input: Omit<Wallet, 'id' | 'is_archived'>): Wallet {
    const res = this.db
      .prepare(
        `INSERT INTO wallets (name, type, base_currency, initial_balance, is_archived, credit_limit)
         VALUES (?, ?, ?, ?, 0, ?)`
      )
      .run(
        input.name.trim(),
        input.type,
        input.base_currency.toUpperCase(),
        input.initial_balance,
        input.credit_limit ?? 0
      );
    return this.db.prepare('SELECT * FROM wallets WHERE id = ?').get(res.lastInsertRowid) as Wallet;
  }

  updateWallet(id: number, patch: Partial<Omit<Wallet, 'id'>>): Wallet {
    const existing = this.db.prepare('SELECT * FROM wallets WHERE id = ?').get(id) as Wallet;
    const next = { ...existing, ...patch };
    this.db
      .prepare(
        `UPDATE wallets SET name = ?, type = ?, base_currency = ?, initial_balance = ?, is_archived = ?, credit_limit = ?
         WHERE id = ?`
      )
      .run(
        next.name.trim(),
        next.type,
        next.base_currency.toUpperCase(),
        next.initial_balance,
        next.is_archived,
        next.credit_limit ?? 0,
        id
      );
    return this.db.prepare('SELECT * FROM wallets WHERE id = ?').get(id) as Wallet;
  }

  deleteWallet(id: number): { deleted: boolean; reason?: string } {
    const count = (
      this.db
        .prepare(
          'SELECT COUNT(*) as c FROM transactions WHERE source_wallet_id = ? OR target_wallet_id = ?'
        )
        .get(id, id) as { c: number }
    ).c;
    if (count > 0) {
      return {
        deleted: false,
        reason: 'Wallet has existing transactions. Archive it instead.',
      };
    }
    this.db.prepare('DELETE FROM wallets WHERE id = ?').run(id);
    return { deleted: true };
  }

  reconcileWallet(walletId: number, actualBalance: number, notes = 'Manual balance reconciliation'): Transaction | null {
    const settings = this.getSettings();
    const wallet = this.listWalletsWithBalances(true).find((w) => w.id === walletId);
    if (!wallet) throw new Error('Wallet not found');

    const diff = actualBalance - wallet.current_balance;
    if (Math.abs(diff) < 0.0001) return null;

    const absDiff = Math.abs(diff);
    const curr = wallet.base_currency === 'MULTI' ? settings.base_currency : wallet.base_currency;
    const rate = this.getCachedRate(curr, settings.base_currency);

    return this.createTransaction({
      tx_date: new Date().toISOString().slice(0, 10),
      tx_type: 'BALANCE_ADJUSTMENT',
      source_wallet_id: walletId,
      target_wallet_id: diff > 0 ? walletId : null,
      original_amount: absDiff,
      original_currency: curr,
      target_amount: diff > 0 ? absDiff : null,
      target_currency: diff > 0 ? curr : null,
      base_amount: absDiff * rate,
      fx_rate_used: rate,
      fx_source: 'MANUAL',
      notes: `${notes} (${diff > 0 ? '+' : '-'}${absDiff.toFixed(2)} ${curr})`,
    });
  }

  // --- Categories ---
  listCategories(): Category[] {
    return this.db.prepare('SELECT * FROM categories ORDER BY flow_type, id ASC').all() as Category[];
  }

  listCategoriesWithStats(): CategoryWithStats[] {
    return this.db
      .prepare(
        `SELECT
          c.*,
          COALESCE(tx.tx_count, 0) as tx_count,
          COALESCE(tx.total_base, 0) as total_base,
          COALESCE(ent.entity_count, 0) as entity_count,
          COALESCE(sub.subscription_count, 0) as subscription_count,
          COALESCE(ch.child_count, 0) as child_count
        FROM categories c
        LEFT JOIN (
          SELECT
            category_id,
            COUNT(*) as tx_count,
            SUM(
              CASE
                WHEN tx_type = 'EXPENSE_REFUND' THEN -base_amount
                ELSE base_amount
              END
            ) as total_base
          FROM transactions
          WHERE category_id IS NOT NULL
          GROUP BY category_id
        ) tx ON tx.category_id = c.id
        LEFT JOIN (
          SELECT default_category_id, COUNT(*) as entity_count
          FROM entities
          WHERE default_category_id IS NOT NULL
          GROUP BY default_category_id
        ) ent ON ent.default_category_id = c.id
        LEFT JOIN (
          SELECT category_id, COUNT(*) as subscription_count
          FROM recurring_subscriptions
          WHERE category_id IS NOT NULL
          GROUP BY category_id
        ) sub ON sub.category_id = c.id
        LEFT JOIN (
          SELECT parent_id, COUNT(*) as child_count
          FROM categories
          WHERE parent_id IS NOT NULL
          GROUP BY parent_id
        ) ch ON ch.parent_id = c.id
        ORDER BY c.flow_type ASC, c.parent_id IS NOT NULL ASC, c.name_en ASC`
      )
      .all() as CategoryWithStats[];
  }

  createCategory(input: Omit<Category, 'id'>): Category {
    const nameEn = input.name_en.trim();
    const nameFa = (input.name_fa || nameEn).trim();
    const nameTr = (input.name_tr || nameEn).trim();
    const budget = Math.max(0, Number(input.monthly_budget ?? 0) || 0);
    const res = this.db
      .prepare(
        `INSERT INTO categories (name_en, name_fa, name_tr, parent_id, flow_type, monthly_budget)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(nameEn, nameFa, nameTr, input.parent_id ?? null, input.flow_type, budget);
    return this.db.prepare('SELECT * FROM categories WHERE id = ?').get(res.lastInsertRowid) as Category;
  }

  private wouldCreateCategoryCycle(categoryId: number, candidateParentId: number | null): boolean {
    if (candidateParentId == null) return false;
    if (candidateParentId === categoryId) return true;
    const rows = this.db.prepare('SELECT id, parent_id FROM categories').all() as Array<{
      id: number;
      parent_id: number | null;
    }>;
    const parentMap = new Map(rows.map((r) => [r.id, r.parent_id]));
    const visited = new Set<number>([categoryId]);
    let cur: number | null = candidateParentId;
    while (cur != null) {
      if (visited.has(cur)) return true;
      visited.add(cur);
      cur = parentMap.get(cur) ?? null;
    }
    return false;
  }

  updateCategory(id: number, patch: CategoryPatch): Category {
    const existing = this.db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as
      | Category
      | undefined;
    if (!existing) {
      throw new Error(`Category #${id} not found`);
    }

    const nextNameEn = patch.name_en !== undefined ? patch.name_en.trim() : existing.name_en;
    const nextNameFa = patch.name_fa !== undefined ? patch.name_fa.trim() : existing.name_fa;
    const nextNameTr = patch.name_tr !== undefined ? patch.name_tr.trim() : existing.name_tr;
    const nextFlow = patch.flow_type ?? existing.flow_type;
    const nextBudget =
      patch.monthly_budget !== undefined
        ? Math.max(0, Number(patch.monthly_budget) || 0)
        : existing.monthly_budget ?? 0;

    let nextParentId =
      patch.parent_id !== undefined ? patch.parent_id : existing.parent_id;
    if (nextParentId !== null) {
      const parentExists = this.db
        .prepare('SELECT id FROM categories WHERE id = ?')
        .get(nextParentId);
      if (!parentExists) {
        nextParentId = null;
      } else if (this.wouldCreateCategoryCycle(id, nextParentId)) {
        throw new Error('Cannot set a category as its own parent or descendant.');
      }
    }

    this.db
      .prepare(
        `UPDATE categories
         SET name_en = ?, name_fa = ?, name_tr = ?, parent_id = ?, flow_type = ?, monthly_budget = ?
         WHERE id = ?`
      )
      .run(
        nextNameEn || existing.name_en,
        nextNameFa || nextNameEn || existing.name_fa,
        nextNameTr || nextNameEn || existing.name_tr,
        nextParentId,
        nextFlow,
        nextBudget,
        id
      );

    return this.db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Category;
  }

  deleteCategory(id: number, reassignToCategoryId?: number | null): void {
    const existing = this.db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as
      | Category
      | undefined;
    if (!existing) return;

    const targetId =
      reassignToCategoryId != null && reassignToCategoryId !== id ? reassignToCategoryId : null;

    const tx = this.db.transaction(() => {
      if (targetId !== null) {
        this.db
          .prepare('UPDATE transactions SET category_id = ? WHERE category_id = ?')
          .run(targetId, id);
        this.db
          .prepare('UPDATE entities SET default_category_id = ? WHERE default_category_id = ?')
          .run(targetId, id);
        this.db
          .prepare('UPDATE recurring_subscriptions SET category_id = ? WHERE category_id = ?')
          .run(targetId, id);
      }

      // Re-parent direct children to target (if safe) or deleted category's own parent
      const childParent =
        targetId !== null && !this.wouldCreateCategoryCycle(targetId, id)
          ? targetId
          : existing.parent_id;
      this.db
        .prepare('UPDATE categories SET parent_id = ? WHERE parent_id = ? AND id != ?')
        .run(childParent ?? null, id, childParent ?? -1);

      this.db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    });
    tx();
  }

  mergeCategories(
    sourceIds: number[],
    targetId: number,
    options?: { sumBudgets?: boolean }
  ): CategoryMergeResult {
    const uniqueSources = Array.from(new Set(sourceIds)).filter((sid) => sid !== targetId);
    const target = this.db.prepare('SELECT * FROM categories WHERE id = ?').get(targetId) as
      | Category
      | undefined;
    if (!target) {
      throw new Error(`Target category #${targetId} not found`);
    }
    if (uniqueSources.length === 0) {
      return {
        target,
        mergedCount: 0,
        reassignedTransactions: 0,
        reassignedEntities: 0,
        reassignedSubscriptions: 0,
        reparentedChildren: 0,
      };
    }

    const tx = this.db.transaction((): CategoryMergeResult => {
      let mergedCount = 0;
      let reassignedTransactions = 0;
      let reassignedEntities = 0;
      let reassignedSubscriptions = 0;
      let reparentedChildren = 0;
      let sourceBudgetSum = 0;
      let maxSourceBudget = 0;

      const sourceSet = new Set(uniqueSources);

      // If target itself was a child of one of the sources being deleted, lift target to top-level (or non-deleted ancestor)
      if (target.parent_id != null && sourceSet.has(target.parent_id)) {
        this.db.prepare('UPDATE categories SET parent_id = NULL WHERE id = ?').run(targetId);
      }

      for (const sid of uniqueSources) {
        const src = this.db.prepare('SELECT * FROM categories WHERE id = ?').get(sid) as
          | Category
          | undefined;
        if (!src) continue;

        sourceBudgetSum += src.monthly_budget ?? 0;
        maxSourceBudget = Math.max(maxSourceBudget, src.monthly_budget ?? 0);

        reassignedTransactions += this.db
          .prepare('UPDATE transactions SET category_id = ? WHERE category_id = ?')
          .run(targetId, sid).changes;
        reassignedEntities += this.db
          .prepare('UPDATE entities SET default_category_id = ? WHERE default_category_id = ?')
          .run(targetId, sid).changes;
        reassignedSubscriptions += this.db
          .prepare('UPDATE recurring_subscriptions SET category_id = ? WHERE category_id = ?')
          .run(targetId, sid).changes;
        reparentedChildren += this.db
          .prepare('UPDATE categories SET parent_id = ? WHERE parent_id = ? AND id != ?')
          .run(targetId, sid, targetId).changes;

        this.db.prepare('DELETE FROM categories WHERE id = ?').run(sid);
        mergedCount++;
      }

      // Preserve or combine monthly budget cleanly
      const currentBudget = target.monthly_budget ?? 0;
      if (options?.sumBudgets && sourceBudgetSum > 0) {
        this.db
          .prepare('UPDATE categories SET monthly_budget = ? WHERE id = ?')
          .run(currentBudget + sourceBudgetSum, targetId);
      } else if (currentBudget <= 0 && maxSourceBudget > 0) {
        this.db
          .prepare('UPDATE categories SET monthly_budget = ? WHERE id = ?')
          .run(maxSourceBudget, targetId);
      }

      const updatedTarget = this.db
        .prepare('SELECT * FROM categories WHERE id = ?')
        .get(targetId) as Category;

      return {
        target: updatedTarget,
        mergedCount,
        reassignedTransactions,
        reassignedEntities,
        reassignedSubscriptions,
        reparentedChildren,
      };
    });

    return tx();
  }

  detectDuplicateCategories(): DuplicateCategoryCluster[] {
    const cats = this.listCategoriesWithStats();
    if (cats.length < 2) return [];

    // Union-Find to cluster transitively similar categories within the same flow_type
    const parent = new Map<number, number>(cats.map((c) => [c.id, c.id]));
    const find = (x: number): number => {
      let cur = x;
      while (parent.get(cur) !== cur) {
        cur = parent.get(cur)!;
      }
      let p = x;
      while (parent.get(p) !== cur) {
        const next = parent.get(p)!;
        parent.set(p, cur);
        p = next;
      }
      return cur;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(rb, ra);
    };

    const edgeMeta = new Map<
      string,
      { score: number; reason: DuplicateCategoryCluster['reason'] }
    >();

    for (let i = 0; i < cats.length; i++) {
      for (let j = i + 1; j < cats.length; j++) {
        const a = cats[i];
        const b = cats[j];
        if (a.flow_type !== b.flow_type) continue;
        // Skip intentional parent-child relationships unless exact normalized match
        const match = compareCategoryNames(a, b);
        if (!match) continue;
        if (
          (a.parent_id === b.id || b.parent_id === a.id) &&
          match.reason !== 'EXACT_MATCH'
        ) {
          continue;
        }
        union(a.id, b.id);
        edgeMeta.set(`${Math.min(a.id, b.id)}:${Math.max(a.id, b.id)}`, match);
      }
    }

    const groups = new Map<number, CategoryWithStats[]>();
    for (const c of cats) {
      const root = find(c.id);
      const list = groups.get(root) ?? [];
      list.push(c);
      groups.set(root, list);
    }

    const clusters: DuplicateCategoryCluster[] = [];
    for (const [rootId, members] of groups.entries()) {
      if (members.length < 2) continue;

      let bestScore = 0;
      let bestReason: DuplicateCategoryCluster['reason'] = 'SIMILAR_NAME';
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          const key = `${Math.min(members[i].id, members[j].id)}:${Math.max(members[i].id, members[j].id)}`;
          const meta = edgeMeta.get(key);
          if (meta && meta.score > bestScore) {
            bestScore = meta.score;
            bestReason = meta.reason;
          }
        }
      }

      // Suggest keeping the category with most transactions (tie-breaker: has budget, then lowest id)
      const sorted = [...members].sort((a, b) => {
        if (b.tx_count !== a.tx_count) return b.tx_count - a.tx_count;
        const aHasBudget = (a.monthly_budget ?? 0) > 0 ? 1 : 0;
        const bHasBudget = (b.monthly_budget ?? 0) > 0 ? 1 : 0;
        if (bHasBudget !== aHasBudget) return bHasBudget - aHasBudget;
        return a.id - b.id;
      });

      clusters.push({
        id: `dup-cat-${rootId}`,
        reason: bestReason,
        score: bestScore || 0.85,
        suggestedTargetId: sorted[0].id,
        categories: sorted,
      });
    }

    return clusters.sort((a, b) => b.score - a.score || b.categories.length - a.categories.length);
  }

  updateCategoryBudget(id: number, monthlyBudget: number): Category {
    this.db
      .prepare('UPDATE categories SET monthly_budget = ? WHERE id = ?')
      .run(Math.max(0, monthlyBudget), id);
    return this.db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Category;
  }

  // --- Entities ---
  listEntities(): Entity[] {
    return this.db.prepare('SELECT * FROM entities ORDER BY name ASC').all() as Entity[];
  }

  createEntity(input: {
    name: string;
    entity_type: Entity['entity_type'];
    default_category_id?: number | null;
    aliases?: string[];
  }): Entity {
    const res = this.db
      .prepare(
        `INSERT INTO entities (name, entity_type, default_category_id, aliases_json)
         VALUES (?, ?, ?, ?)`
      )
      .run(
        input.name.trim(),
        input.entity_type,
        input.default_category_id ?? null,
        JSON.stringify(input.aliases ?? [])
      );
    return this.db.prepare('SELECT * FROM entities WHERE id = ?').get(res.lastInsertRowid) as Entity;
  }

  updateEntity(
    id: number,
    patch: {
      name?: string;
      entity_type?: Entity['entity_type'];
      default_category_id?: number | null;
      aliases?: string[];
    }
  ): Entity {
    const existing = this.db.prepare('SELECT * FROM entities WHERE id = ?').get(id) as Entity;
    const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
    const nextType = patch.entity_type ?? existing.entity_type;
    const nextCat =
      patch.default_category_id !== undefined
        ? patch.default_category_id
        : existing.default_category_id;
    const nextAliases =
      patch.aliases !== undefined ? JSON.stringify(patch.aliases) : existing.aliases_json;

    this.db
      .prepare(
        `UPDATE entities SET name = ?, entity_type = ?, default_category_id = ?, aliases_json = ?
         WHERE id = ?`
      )
      .run(nextName, nextType, nextCat, nextAliases, id);
    return this.db.prepare('SELECT * FROM entities WHERE id = ?').get(id) as Entity;
  }

  mergeEntities(sourceId: number, targetId: number): Entity {
    if (sourceId === targetId) {
      return this.db.prepare('SELECT * FROM entities WHERE id = ?').get(targetId) as Entity;
    }
    const tx = this.db.transaction(() => {
      const source = this.db.prepare('SELECT * FROM entities WHERE id = ?').get(sourceId) as Entity;
      const target = this.db.prepare('SELECT * FROM entities WHERE id = ?').get(targetId) as Entity;

      const sourceAliases: string[] = JSON.parse(source.aliases_json || '[]');
      const targetAliases: string[] = JSON.parse(target.aliases_json || '[]');
      const mergedAliases = Array.from(
        new Set([...targetAliases, source.name, ...sourceAliases].filter((a) => a !== target.name))
      );

      this.db
        .prepare('UPDATE transactions SET entity_id = ? WHERE entity_id = ?')
        .run(targetId, sourceId);
      this.db
        .prepare('UPDATE transactions SET split_person_id = ? WHERE split_person_id = ?')
        .run(targetId, sourceId);
      this.db
        .prepare('UPDATE transaction_splits SET person_id = ? WHERE person_id = ?')
        .run(targetId, sourceId);
      this.db
        .prepare('UPDATE recurring_subscriptions SET entity_id = ? WHERE entity_id = ?')
        .run(targetId, sourceId);
      this.db
        .prepare('UPDATE entities SET aliases_json = ? WHERE id = ?')
        .run(JSON.stringify(mergedAliases), targetId);
      this.db.prepare('DELETE FROM entities WHERE id = ?').run(sourceId);
    });
    tx();
    return this.db.prepare('SELECT * FROM entities WHERE id = ?').get(targetId) as Entity;
  }

  // --- Transactions ---
  listTransactions(filter: TransactionFilter = {}): Transaction[] {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filter.startDate) {
      clauses.push('t.tx_date >= ?');
      params.push(filter.startDate);
    }
    if (filter.endDate) {
      clauses.push('t.tx_date <= ?');
      params.push(filter.endDate);
    }
    if (filter.walletId) {
      clauses.push('(t.source_wallet_id = ? OR t.target_wallet_id = ?)');
      params.push(filter.walletId, filter.walletId);
    }
    if (filter.entityId) {
      clauses.push(
        `(t.entity_id = ? OR t.split_person_id = ? OR t.id IN (SELECT transaction_id FROM transaction_splits WHERE person_id = ?))`
      );
      params.push(filter.entityId, filter.entityId, filter.entityId);
    }
    if (filter.categoryId) {
      clauses.push('t.category_id = ?');
      params.push(filter.categoryId);
    }
    if (filter.txType) {
      clauses.push('t.tx_type = ?');
      params.push(filter.txType);
    }
    if (filter.search && filter.search.trim()) {
      const raw = filter.search.trim().toLowerCase();
      const tokens = raw.split(/\s+/).filter((tk) => tk.length >= 2);
      const tokenClauses: string[] = [];

      const buildFieldMatch = (term: string) => {
        const q = `%${term}%`;
        params.push(q, q, q, q, q, q, q, q, q, q, q, q);
        return `(
          LOWER(t.notes) LIKE ?
          OR LOWER(COALESCE(e.name, '')) LIKE ?
          OR LOWER(COALESCE(e.aliases_json, '')) LIKE ?
          OR LOWER(COALESCE(sp.name, '')) LIKE ?
          OR LOWER(COALESCE(sp.aliases_json, '')) LIKE ?
          OR LOWER(COALESCE(sw.name, '')) LIKE ?
          OR LOWER(COALESCE(tw.name, '')) LIKE ?
          OR LOWER(COALESCE(c.name_en, '')) LIKE ?
          OR LOWER(COALESCE(c.name_fa, '')) LIKE ?
          OR LOWER(COALESCE(c.name_tr, '')) LIKE ?
          OR t.id IN (
            SELECT ts.transaction_id FROM transaction_splits ts
            JOIN entities esp ON esp.id = ts.person_id
            WHERE LOWER(esp.name) LIKE ? OR LOWER(COALESCE(esp.aliases_json, '')) LIKE ?
          )
        )`;
      };

      tokenClauses.push(buildFieldMatch(raw));
      if (tokens.length > 1) {
        // Also allow matching when searching "First Last" against "First" (or vice versa)
        const anyTokenParts = tokens.map((tk) => {
          const q = `%${tk}%`;
          params.push(q, q, q, q, q);
          return `(
            LOWER(COALESCE(e.name, '')) LIKE ?
            OR LOWER(COALESCE(e.aliases_json, '')) LIKE ?
            OR LOWER(COALESCE(sp.name, '')) LIKE ?
            OR LOWER(COALESCE(sp.aliases_json, '')) LIKE ?
            OR LOWER(t.notes) LIKE ?
          )`;
        });
        tokenClauses.push(`(${anyTokenParts.join(' OR ')})`);
      }

      clauses.push(`(${tokenClauses.join(' OR ')})`);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = filter.limit ?? 500;
    const offset = filter.offset ?? 0;

    return this.db
      .prepare(
        `SELECT t.* FROM transactions t
         LEFT JOIN entities e ON e.id = t.entity_id
         LEFT JOIN entities sp ON sp.id = t.split_person_id
         LEFT JOIN wallets sw ON sw.id = t.source_wallet_id
         LEFT JOIN wallets tw ON tw.id = t.target_wallet_id
         LEFT JOIN categories c ON c.id = t.category_id
         ${where}
         ORDER BY t.tx_date DESC, t.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Transaction[];
  }

  createTransaction(input: TransactionInput): Transaction {
    const origAmt = Math.abs(input.original_amount);
    const tgtAmt = input.target_amount != null ? Math.abs(input.target_amount) : null;
    const baseAmt = Math.abs(input.base_amount);
    const splitAmt = Math.abs(input.split_amount ?? 0);

    const res = this.db
      .prepare(
        `INSERT INTO transactions (
          tx_date, tx_type, source_wallet_id, target_wallet_id,
          entity_id, category_id, original_amount, original_currency,
          target_amount, target_currency, base_amount, fx_rate_used,
          fx_source, split_person_id, split_amount, settlement_status, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.tx_date,
        input.tx_type,
        input.source_wallet_id,
        input.target_wallet_id ?? null,
        input.entity_id ?? null,
        input.category_id ?? null,
        origAmt,
        input.original_currency.toUpperCase(),
        tgtAmt,
        input.target_currency ? input.target_currency.toUpperCase() : null,
        baseAmt,
        input.fx_rate_used,
        input.fx_source,
        input.split_person_id ?? null,
        splitAmt,
        input.settlement_status ?? 'SETTLED',
        input.notes ?? ''
      );

    const createdTx = this.db
      .prepare('SELECT * FROM transactions WHERE id = ?')
      .get(res.lastInsertRowid) as Transaction;

    if (input.extra_splits && input.extra_splits.length > 0) {
      const insertSplit = this.db.prepare(
        'INSERT INTO transaction_splits (transaction_id, person_id, amount_base) VALUES (?, ?, ?)'
      );
      for (const sp of input.extra_splits) {
        if (sp.person_id && sp.amount > 0) {
          insertSplit.run(createdTx.id, sp.person_id, Math.abs(sp.amount) * (input.fx_rate_used || 1));
        }
      }
    }

    return createdTx;
  }

  updateTransaction(id: number, input: Partial<TransactionInput>): Transaction {
    const existing = this.db
      .prepare('SELECT * FROM transactions WHERE id = ?')
      .get(id) as Transaction;
    const next = { ...existing, ...input };
    this.db
      .prepare(
        `UPDATE transactions SET
          tx_date = ?, tx_type = ?, source_wallet_id = ?, target_wallet_id = ?,
          entity_id = ?, category_id = ?, original_amount = ?, original_currency = ?,
          target_amount = ?, target_currency = ?, base_amount = ?, fx_rate_used = ?,
          fx_source = ?, split_person_id = ?, split_amount = ?, settlement_status = ?, notes = ?
        WHERE id = ?`
      )
      .run(
        next.tx_date,
        next.tx_type,
        next.source_wallet_id,
        next.target_wallet_id ?? null,
        next.entity_id ?? null,
        next.category_id ?? null,
        next.original_amount,
        next.original_currency.toUpperCase(),
        next.target_amount ?? null,
        next.target_currency ? next.target_currency.toUpperCase() : null,
        next.base_amount,
        next.fx_rate_used,
        next.fx_source,
        next.split_person_id ?? null,
        next.split_amount ?? 0,
        next.settlement_status,
        next.notes,
        id
      );
    return this.db.prepare('SELECT * FROM transactions WHERE id = ?').get(id) as Transaction;
  }

  deleteTransaction(id: number): void {
    this.db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
  }

  // --- Person Split & Debt Balances ---
  getPersonBalances(): PersonBalance[] {
    const people = this.db
      .prepare(`SELECT id, name FROM entities WHERE entity_type = 'PERSON' ORDER BY name ASC`)
      .all() as Array<{ id: number; name: string }>;

    const txRows = this.db
      .prepare(
        `SELECT tx_type, entity_id, split_person_id, base_amount, split_amount, fx_rate_used, target_wallet_id
         FROM transactions
         WHERE tx_type IN ('RECEIVABLE', 'PAYABLE', 'DEBT_SETTLEMENT', 'DEBT_WAIVER', 'EXPENSE_BY_PERSON', 'DEBT_ADJUSTMENT')
            OR (split_person_id IS NOT NULL AND split_amount > 0)`
      )
      .all() as Array<{
      tx_type: string;
      entity_id: number | null;
      split_person_id: number | null;
      base_amount: number;
      split_amount: number;
      fx_rate_used: number;
      target_wallet_id: number | null;
    }>;

    const map = new Map<number, { rec: number; pay: number }>();
    for (const p of people) {
      map.set(p.id, { rec: 0, pay: 0 });
    }

    const addRec = (id: number, amt: number) => {
      if (!map.has(id)) return;
      map.get(id)!.rec += amt;
    };
    const addPay = (id: number, amt: number) => {
      if (!map.has(id)) return;
      map.get(id)!.pay += amt;
    };

    for (const row of txRows) {
      if (row.tx_type === 'RECEIVABLE' && row.entity_id) {
        addRec(row.entity_id, row.base_amount);
      } else if (row.tx_type === 'PAYABLE' && row.entity_id) {
        addPay(row.entity_id, row.base_amount);
      } else if ((row.tx_type === 'DEBT_SETTLEMENT' || row.tx_type === 'DEBT_WAIVER') && row.entity_id) {
        // Receiving money back or waiving balance -> reduces receivable
        addRec(row.entity_id, -row.base_amount);
      } else if (row.tx_type === 'DEBT_ADJUSTMENT' && row.entity_id) {
        if (row.target_wallet_id != null) {
          addRec(row.entity_id, row.base_amount);
        } else {
          addRec(row.entity_id, -row.base_amount);
        }
      } else if (row.tx_type === 'EXPENSE_BY_PERSON') {
        const personId = row.split_person_id ?? row.entity_id;
        if (personId) {
          // Person paid directly out of their own pocket -> credits their ledger
          addRec(personId, -row.base_amount);
        }
      } else if (row.split_person_id && row.split_amount > 0) {
        // Shared expense: person owes user split_amount * fx_rate_used
        addRec(row.split_person_id, row.split_amount * (row.fx_rate_used || 1));
      }
    }

    // Add multi-person extra splits from transaction_splits
    const extraSplits = this.db
      .prepare('SELECT person_id, amount_base FROM transaction_splits')
      .all() as Array<{ person_id: number; amount_base: number }>;
    for (const sp of extraSplits) {
      addRec(sp.person_id, sp.amount_base);
    }

    return people.map((p) => {
      const b = map.get(p.id)!;
      return {
        person_id: p.id,
        person_name: p.name,
        total_receivable: Math.max(0, b.rec),
        total_payable: Math.max(0, b.pay),
        net_balance: b.rec - b.pay,
      };
    });
  }

  // --- Entity Statement & Waiver ---
  getEntityStatement(entityId: number): EntityStatement {
    const entity = this.db.prepare('SELECT * FROM entities WHERE id = ?').get(entityId) as Entity;
    const txs = this.db
      .prepare(
        `SELECT DISTINCT t.* FROM transactions t
         LEFT JOIN transaction_splits ts ON ts.transaction_id = t.id
         WHERE t.entity_id = ? OR t.split_person_id = ? OR ts.person_id = ?
         ORDER BY t.tx_date DESC, t.id DESC`
      )
      .all(entityId, entityId, entityId) as Transaction[];

    let total_charged = 0;
    let total_settled = 0;
    let total_waived = 0;

    for (const t of txs) {
      if (t.tx_type === 'RECEIVABLE' && t.entity_id === entityId) {
        total_charged += t.base_amount;
      } else if (t.tx_type === 'PAYABLE' && t.entity_id === entityId) {
        total_charged -= t.base_amount;
      } else if (t.tx_type === 'DEBT_SETTLEMENT' && t.entity_id === entityId) {
        total_settled += t.base_amount;
      } else if (t.tx_type === 'DEBT_WAIVER' && t.entity_id === entityId) {
        total_waived += t.base_amount;
      } else if (t.tx_type === 'DEBT_ADJUSTMENT' && t.entity_id === entityId) {
        if (t.target_wallet_id != null) {
          total_charged += t.base_amount;
        } else {
          total_settled += t.base_amount;
        }
      } else if (t.tx_type === 'EXPENSE_BY_PERSON' && t.split_person_id === entityId) {
        total_settled += t.base_amount;
      } else if (t.split_person_id === entityId && t.split_amount > 0) {
        total_charged += t.split_amount * (t.fx_rate_used || 1);
      } else if ((t.tx_type === 'EXPENSE' || t.tx_type === 'EXPENSE_BY_PERSON') && t.entity_id === entityId) {
        total_charged += t.base_amount;
      }
    }

    const extraSum = this.db
      .prepare('SELECT COALESCE(SUM(amount_base), 0) as s FROM transaction_splits WHERE person_id = ?')
      .get(entityId) as { s: number };
    total_charged += extraSum.s;

    const net_balance =
      entity.entity_type === 'PERSON'
        ? total_charged - total_settled - total_waived
        : total_charged;

    return {
      entity,
      total_charged,
      total_settled,
      total_waived,
      net_balance,
      transactions: txs,
    };
  }

  waivePersonDebt(personId: number, amount: number, notes = 'Waived / Forgiven balance'): Transaction {
    const settings = this.getSettings();
    const fallbackWalletId = this.listWallets(false)[0]?.id ?? this.listWallets(true)[0]?.id ?? 1;
    const absAmount = Math.abs(amount);
    return this.createTransaction({
      tx_date: new Date().toISOString().slice(0, 10),
      tx_type: 'DEBT_WAIVER',
      source_wallet_id: fallbackWalletId,
      target_wallet_id: null,
      entity_id: personId,
      original_amount: absAmount,
      original_currency: settings.base_currency,
      base_amount: absAmount,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
      settlement_status: 'SETTLED',
      notes,
    });
  }

  reconcilePersonBalance(
    personId: number,
    actualBalance: number,
    notes = 'Manual person balance reconciliation'
  ): Transaction | null {
    const settings = this.getSettings();
    const current =
      this.getPersonBalances().find((p) => p.person_id === personId)?.net_balance ?? 0;
    const diff = actualBalance - current;
    if (Math.abs(diff) < 0.0001) return null;

    const absDiff = Math.abs(diff);
    const fallbackWalletId = this.listWallets(false)[0]?.id ?? this.listWallets(true)[0]?.id ?? 1;

    return this.createTransaction({
      tx_date: new Date().toISOString().slice(0, 10),
      tx_type: 'DEBT_ADJUSTMENT',
      source_wallet_id: fallbackWalletId,
      target_wallet_id: diff > 0 ? fallbackWalletId : null,
      entity_id: personId,
      original_amount: absDiff,
      original_currency: settings.base_currency,
      base_amount: absDiff,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
      settlement_status: 'SETTLED',
      notes: `${notes} (${diff > 0 ? '+' : '-'}${absDiff.toFixed(2)} ${settings.base_currency})`,
    });
  }

  // --- Dashboard Summary ---
  getDashboardSummary(filterInput?: DashboardFilter | string): DashboardSummary {
    const settings = this.getSettings();
    const wallets = this.listWalletsWithBalances(false);
    const net_worth_base = wallets.reduce((acc, w) => acc + w.base_currency_balance, 0);

    const filter: DashboardFilter =
      typeof filterInput === 'string'
        ? { preset: 'CUSTOM', startDate: `${filterInput}-01`, endDate: `${filterInput}-31` }
        : filterInput ?? { preset: 'LAST_ACTIVE_MONTH' };

    const preset = filter.preset ?? 'LAST_ACTIVE_MONTH';
    const today = new Date().toISOString().slice(0, 10);
    let startDate = filter.startDate || '1900-01-01';
    let endDate = filter.endDate || '2999-12-31';
    let active_period_label: string = preset;

    if (preset === 'LAST_ACTIVE_MONTH') {
      const latest = this.db
        .prepare("SELECT substr(MAX(tx_date), 1, 7) as m FROM transactions WHERE tx_type IN ('INCOME','EXPENSE','EXPENSE_REFUND','EXPENSE_BY_PERSON')")
        .get() as { m: string | null };
      const ym = latest?.m || today.slice(0, 7);
      startDate = `${ym}-01`;
      endDate = `${ym}-31`;
      active_period_label = ym;
    } else if (preset === 'THIS_MONTH') {
      const ym = today.slice(0, 7);
      startDate = `${ym}-01`;
      endDate = `${ym}-31`;
      active_period_label = ym;
    } else if (preset === 'LAST_3_MONTHS' || preset === 'LAST_6_MONTHS') {
      const latestRow = this.db
        .prepare('SELECT MAX(tx_date) as d FROM transactions')
        .get() as { d: string | null };
      const anchor = latestRow?.d || today;
      const d = new Date(`${anchor}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - (preset === 'LAST_3_MONTHS' ? 2 : 5));
      d.setUTCDate(1);
      startDate = d.toISOString().slice(0, 10);
      endDate = anchor;
      active_period_label = `${startDate} → ${endDate}`;
    } else if (preset === 'YTD') {
      const latestRow = this.db
        .prepare('SELECT MAX(tx_date) as d FROM transactions')
        .get() as { d: string | null };
      const anchor = latestRow?.d || today;
      startDate = `${anchor.slice(0, 4)}-01-01`;
      endDate = anchor;
      active_period_label = `${anchor.slice(0, 4)} YTD`;
    } else if (preset === 'ALL_TIME') {
      startDate = '1900-01-01';
      endDate = '2999-12-31';
      active_period_label = 'All Time';
    } else {
      active_period_label = `${startDate} → ${endDate}`;
    }

    const walletClause = filter.walletId
      ? 'AND (source_wallet_id = ? OR target_wallet_id = ?)'
      : '';
    const walletParams = filter.walletId ? [filter.walletId, filter.walletId] : [];

    const sums = this.db
      .prepare(
        `SELECT
          SUM(CASE WHEN tx_type = 'INCOME' THEN base_amount ELSE 0 END) as income,
          SUM(CASE WHEN tx_type IN ('EXPENSE', 'EXPENSE_BY_PERSON') THEN base_amount WHEN tx_type = 'EXPENSE_REFUND' THEN -base_amount ELSE 0 END) as expense
        FROM transactions
        WHERE tx_date >= ? AND tx_date <= ? ${walletClause}`
      )
      .get(startDate, endDate, ...walletParams) as { income: number | null; expense: number | null };

    const monthly_income_base = sums.income ?? 0;
    const monthly_expense_base = Math.max(0, sums.expense ?? 0);

    const personBalances = this.getPersonBalances();
    const total_receivables_base = personBalances.reduce(
      (acc, p) => acc + (p.net_balance > 0 ? p.net_balance : 0),
      0
    );
    const total_payables_base = personBalances.reduce(
      (acc, p) => acc + (p.net_balance < 0 ? Math.abs(p.net_balance) : 0),
      0
    );

    const catWalletClause = filter.walletId
      ? 'AND (t.source_wallet_id = ? OR t.target_wallet_id = ?)'
      : '';

    const category_breakdown = this.db
      .prepare(
        `SELECT
          t.category_id,
          COALESCE(c.name_en, 'Uncategorized') as name_en,
          COALESCE(c.name_fa, 'دسته‌بندی نشده') as name_fa,
          COALESCE(c.name_tr, 'Kategorisiz') as name_tr,
          COALESCE(c.monthly_budget, 0) as monthly_budget,
          SUM(CASE WHEN t.tx_type IN ('EXPENSE', 'EXPENSE_BY_PERSON') THEN t.base_amount ELSE -t.base_amount END) as total_base
        FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
        WHERE t.tx_type IN ('EXPENSE', 'EXPENSE_REFUND', 'EXPENSE_BY_PERSON') AND t.tx_date >= ? AND t.tx_date <= ? ${catWalletClause}
        GROUP BY t.category_id
        HAVING total_base > 0
        ORDER BY total_base DESC`
      )
      .all(startDate, endDate, ...walletParams) as DashboardSummary['category_breakdown'];

    const monthly_trend_raw = this.db
      .prepare(
        `SELECT
          substr(tx_date, 1, 7) as month,
          SUM(CASE WHEN tx_type = 'INCOME' THEN base_amount ELSE 0 END) as income,
          SUM(CASE WHEN tx_type IN ('EXPENSE', 'EXPENSE_BY_PERSON') THEN base_amount WHEN tx_type = 'EXPENSE_REFUND' THEN -base_amount ELSE 0 END) as expense
        FROM transactions
        WHERE tx_type IN ('INCOME', 'EXPENSE', 'EXPENSE_REFUND', 'EXPENSE_BY_PERSON') ${walletClause}
        GROUP BY substr(tx_date, 1, 7)
        ORDER BY month DESC
        LIMIT 12`
      )
      .all(...walletParams) as Array<{ month: string; income: number; expense: number }>;

    const monthly_trend = monthly_trend_raw.reverse().map((m) => ({
      ...m,
      savings: m.income - m.expense,
    }));

    const top_merchants = this.db
      .prepare(
        `SELECT
          t.entity_id,
          COALESCE(e.name, 'Direct / Unassigned') as name,
          SUM(t.base_amount) as total_base
        FROM transactions t
        LEFT JOIN entities e ON e.id = t.entity_id
        WHERE t.tx_type IN ('EXPENSE', 'EXPENSE_BY_PERSON') AND t.tx_date >= ? AND t.tx_date <= ? ${catWalletClause}
        GROUP BY t.entity_id
        ORDER BY total_base DESC
        LIMIT 5`
      )
      .all(startDate, endDate, ...walletParams) as DashboardSummary['top_merchants'];

    const daily_cashflow = this.db
      .prepare(
        `SELECT
          tx_date as date,
          SUM(CASE WHEN tx_type IN ('INCOME', 'EXPENSE_REFUND') THEN base_amount WHEN tx_type IN ('EXPENSE', 'EXPENSE_BY_PERSON') THEN -base_amount ELSE 0 END) as net
        FROM transactions
        WHERE tx_type IN ('INCOME', 'EXPENSE', 'EXPENSE_REFUND', 'EXPENSE_BY_PERSON') AND tx_date >= ? AND tx_date <= ? ${walletClause}
        GROUP BY tx_date
        ORDER BY tx_date ASC`
      )
      .all(startDate, endDate, ...walletParams) as DashboardSummary['daily_cashflow'];

    return {
      base_currency: settings.base_currency,
      active_period_label,
      start_date: startDate,
      end_date: endDate,
      net_worth_base,
      monthly_income_base,
      monthly_expense_base,
      monthly_savings_base: monthly_income_base - monthly_expense_base,
      total_receivables_base,
      total_payables_base,
      wallets,
      category_breakdown,
      monthly_trend,
      top_merchants,
      daily_cashflow,
    };
  }

  // --- Professional Report Query Engine ---
  queryReport(filter: ReportFilter = {}): ReportResult {
    const settings = this.getSettings();
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filter.startDate) {
      clauses.push('t.tx_date >= ?');
      params.push(filter.startDate);
    }
    if (filter.endDate) {
      clauses.push('t.tx_date <= ?');
      params.push(filter.endDate);
    }

    const amountCol = filter.amountMode === 'ORIGINAL' ? 't.original_amount' : 't.base_amount';
    if (filter.minAmount != null && Number.isFinite(filter.minAmount)) {
      clauses.push(`${amountCol} >= ?`);
      params.push(filter.minAmount);
    }
    if (filter.maxAmount != null && Number.isFinite(filter.maxAmount)) {
      clauses.push(`${amountCol} <= ?`);
      params.push(filter.maxAmount);
    }

    if (filter.walletIds && filter.walletIds.length > 0) {
      const ph = filter.walletIds.map(() => '?').join(',');
      clauses.push(`(t.source_wallet_id IN (${ph}) OR t.target_wallet_id IN (${ph}))`);
      params.push(...filter.walletIds, ...filter.walletIds);
    }

    // Category filter (optionally expanding subcategories + uncategorized)
    const hasCatIds = Boolean(filter.categoryIds && filter.categoryIds.length > 0);
    if (hasCatIds || filter.includeUncategorized) {
      const catParts: string[] = [];
      if (hasCatIds) {
        const expanded = new Set<number>(filter.categoryIds!);
        if (filter.includeSubcategories !== false) {
          const allCats = this.db.prepare('SELECT id, parent_id FROM categories').all() as Array<{
            id: number;
            parent_id: number | null;
          }>;
          let added = true;
          while (added) {
            added = false;
            for (const c of allCats) {
              if (c.parent_id != null && expanded.has(c.parent_id) && !expanded.has(c.id)) {
                expanded.add(c.id);
                added = true;
              }
            }
          }
        }
        const ids = Array.from(expanded);
        const ph = ids.map(() => '?').join(',');
        catParts.push(`t.category_id IN (${ph})`);
        params.push(...ids);
      }
      if (filter.includeUncategorized) {
        catParts.push('t.category_id IS NULL');
      }
      clauses.push(`(${catParts.join(' OR ')})`);
    }

    if (filter.entityIds && filter.entityIds.length > 0) {
      const ph = filter.entityIds.map(() => '?').join(',');
      clauses.push(
        `(t.entity_id IN (${ph}) OR t.split_person_id IN (${ph}) OR t.id IN (SELECT transaction_id FROM transaction_splits WHERE person_id IN (${ph})))`
      );
      params.push(...filter.entityIds, ...filter.entityIds, ...filter.entityIds);
    }

    if (filter.entityType) {
      clauses.push('e.entity_type = ?');
      params.push(filter.entityType);
    }

    if (filter.txTypes && filter.txTypes.length > 0) {
      const ph = filter.txTypes.map(() => '?').join(',');
      clauses.push(`t.tx_type IN (${ph})`);
      params.push(...filter.txTypes);
    }

    if (filter.currencies && filter.currencies.length > 0) {
      const upper = filter.currencies.map((c) => c.toUpperCase());
      const ph = upper.map(() => '?').join(',');
      clauses.push(`UPPER(t.original_currency) IN (${ph})`);
      params.push(...upper);
    }

    if (filter.settlementStatus) {
      clauses.push('t.settlement_status = ?');
      params.push(filter.settlementStatus);
    }

    if (filter.onlySplits) {
      clauses.push(
        `((t.split_person_id IS NOT NULL AND t.split_amount > 0) OR EXISTS (SELECT 1 FROM transaction_splits ts WHERE ts.transaction_id = t.id))`
      );
    }

    if (filter.search && filter.search.trim()) {
      const raw = filter.search.trim().toLowerCase();
      const q = `%${raw}%`;
      params.push(q, q, q, q, q, q, q, q, q, q, q, q);
      clauses.push(`(
        LOWER(t.notes) LIKE ?
        OR LOWER(COALESCE(e.name, '')) LIKE ?
        OR LOWER(COALESCE(e.aliases_json, '')) LIKE ?
        OR LOWER(COALESCE(sp.name, '')) LIKE ?
        OR LOWER(COALESCE(sp.aliases_json, '')) LIKE ?
        OR LOWER(COALESCE(sw.name, '')) LIKE ?
        OR LOWER(COALESCE(tw.name, '')) LIKE ?
        OR LOWER(COALESCE(c.name_en, '')) LIKE ?
        OR LOWER(COALESCE(c.name_fa, '')) LIKE ?
        OR LOWER(COALESCE(c.name_tr, '')) LIKE ?
        OR t.id IN (
          SELECT ts.transaction_id FROM transaction_splits ts
          JOIN entities esp ON esp.id = ts.person_id
          WHERE LOWER(esp.name) LIKE ? OR LOWER(COALESCE(esp.aliases_json, '')) LIKE ?
        )
      )`);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const sortDir = filter.sortDir === 'ASC' ? 'ASC' : 'DESC';
    const langCatCol =
      settings.ui_language === 'fa'
        ? 'c.name_fa'
        : settings.ui_language === 'tr'
        ? 'c.name_tr'
        : 'c.name_en';

    const sortColumnMap: Record<NonNullable<ReportFilter['sortBy']>, string> = {
      tx_date: 't.tx_date',
      tx_type: 't.tx_type',
      entity_name: "COALESCE(e.name, '')",
      category_name: `COALESCE(${langCatCol}, '')`,
      source_wallet_name: "COALESCE(sw.name, '')",
      original_amount: 't.original_amount',
      base_amount: 't.base_amount',
      settlement_status: 't.settlement_status',
    };
    const sortExpr = filter.sortBy ? sortColumnMap[filter.sortBy] ?? 't.tx_date' : 't.tx_date';
    const orderBy = `${sortExpr} ${sortDir}, t.tx_date DESC, t.id DESC`;

    const rows = this.db
      .prepare(
        `SELECT
          t.*,
          COALESCE(sw.name, '') as source_wallet_name,
          tw.name as target_wallet_name,
          e.name as entity_name,
          e.entity_type as entity_type,
          c.name_en as category_name_en,
          c.name_fa as category_name_fa,
          c.name_tr as category_name_tr,
          sp.name as split_person_name
        FROM transactions t
        LEFT JOIN wallets sw ON sw.id = t.source_wallet_id
        LEFT JOIN wallets tw ON tw.id = t.target_wallet_id
        LEFT JOIN entities e ON e.id = t.entity_id
        LEFT JOIN categories c ON c.id = t.category_id
        LEFT JOIN entities sp ON sp.id = t.split_person_id
        ${where}
        ORDER BY ${orderBy}`
      )
      .all(...params) as ReportTransactionRow[];

    // Budgets & wallets lookup for breakdowns
    const catMetaMap = new Map(
      this.listCategories().map((c) => [c.id, c])
    );
    const walletMetaMap = new Map(
      this.listWallets(true).map((w) => [w.id, w])
    );

    const getCatLabel = (row: ReportTransactionRow): string => {
      if (!row.category_id) {
        return settings.ui_language === 'fa'
          ? 'دسته‌بندی نشده'
          : settings.ui_language === 'tr'
          ? 'Kategorisiz'
          : 'Uncategorized';
      }
      return (
        (settings.ui_language === 'fa'
          ? row.category_name_fa
          : settings.ui_language === 'tr'
          ? row.category_name_tr
          : row.category_name_en) ||
        row.category_name_en ||
        `#${row.category_id}`
      );
    };

    // Summary stats & breakdowns
    let totalIncome = 0;
    let totalExpense = 0;
    let totalTransfers = 0;
    let totalVolume = 0;
    let minBase = rows.length > 0 ? Infinity : 0;
    let maxBase = 0;
    let firstDate: string | null = null;
    let lastDate: string | null = null;

    type Acc = {
      key: string;
      label: string;
      sublabel?: string;
      tx_count: number;
      income_base: number;
      expense_base: number;
      total_volume_base: number;
      budget_base?: number;
      original_total?: number;
      original_currency?: string;
    };

    const catAcc = new Map<string, Acc>();
    const entAcc = new Map<string, Acc>();
    const walAcc = new Map<string, Acc>();
    const monAcc = new Map<string, Acc>();
    const curAcc = new Map<string, Acc>();

    const touch = (
      map: Map<string, Acc>,
      key: string,
      label: string,
      tx: ReportTransactionRow,
      extra?: Partial<Acc>
    ) => {
      let item = map.get(key);
      if (!item) {
        item = {
          key,
          label,
          sublabel: extra?.sublabel,
          tx_count: 0,
          income_base: 0,
          expense_base: 0,
          total_volume_base: 0,
          budget_base: extra?.budget_base,
          original_total: extra?.original_currency ? 0 : undefined,
          original_currency: extra?.original_currency,
        };
        map.set(key, item);
      }
      item.tx_count += 1;
      item.total_volume_base += tx.base_amount;
      if (tx.tx_type === 'INCOME') {
        item.income_base += tx.base_amount;
      } else if (tx.tx_type === 'EXPENSE' || tx.tx_type === 'EXPENSE_BY_PERSON') {
        item.expense_base += tx.base_amount;
      } else if (tx.tx_type === 'EXPENSE_REFUND') {
        item.expense_base = Math.max(0, item.expense_base - tx.base_amount);
      }
      if (item.original_currency !== undefined) {
        item.original_total = (item.original_total ?? 0) + tx.original_amount;
      }
    };

    for (const r of rows) {
      totalVolume += r.base_amount;
      if (r.base_amount < minBase) minBase = r.base_amount;
      if (r.base_amount > maxBase) maxBase = r.base_amount;
      if (!firstDate || r.tx_date < firstDate) firstDate = r.tx_date;
      if (!lastDate || r.tx_date > lastDate) lastDate = r.tx_date;

      if (r.tx_type === 'INCOME') {
        totalIncome += r.base_amount;
      } else if (r.tx_type === 'EXPENSE' || r.tx_type === 'EXPENSE_BY_PERSON') {
        totalExpense += r.base_amount;
      } else if (r.tx_type === 'EXPENSE_REFUND') {
        totalExpense = Math.max(0, totalExpense - r.base_amount);
      } else if (r.tx_type === 'TRANSFER' || r.tx_type === 'EXCHANGE') {
        totalTransfers += r.base_amount;
      }

      const catKey = r.category_id != null ? String(r.category_id) : 'uncategorized';
      const catMeta = r.category_id != null ? catMetaMap.get(r.category_id) : undefined;
      touch(catAcc, catKey, getCatLabel(r), r, {
        sublabel: catMeta?.flow_type,
        budget_base: catMeta?.monthly_budget ?? 0,
      });

      const entKey = r.entity_id != null ? String(r.entity_id) : 'unassigned';
      const entLabel =
        r.entity_name ||
        (settings.ui_language === 'fa'
          ? 'بدون شخص/فروشگاه'
          : settings.ui_language === 'tr'
          ? 'Atanmamış'
          : 'Unassigned');
      touch(entAcc, entKey, entLabel, r, { sublabel: r.entity_type ?? undefined });

      const walKey = String(r.source_wallet_id);
      const walMeta = walletMetaMap.get(r.source_wallet_id);
      touch(walAcc, walKey, r.source_wallet_name || `#${r.source_wallet_id}`, r, {
        sublabel: walMeta?.base_currency,
      });

      const monKey = r.tx_date.slice(0, 7);
      touch(monAcc, monKey, monKey, r);

      const curKey = (r.original_currency || settings.base_currency).toUpperCase();
      touch(curAcc, curKey, curKey, r, { original_currency: curKey });
    }

    const finalize = (
      map: Map<string, Acc>,
      sortMode: 'VOLUME_DESC' | 'KEY_DESC' = 'VOLUME_DESC'
    ): ReportGroupRow[] => {
      const list = Array.from(map.values()).map((item) => ({
        key: item.key,
        label: item.label,
        sublabel: item.sublabel,
        tx_count: item.tx_count,
        income_base: item.income_base,
        expense_base: item.expense_base,
        net_base: item.income_base - item.expense_base,
        total_volume_base: item.total_volume_base,
        avg_base: item.tx_count > 0 ? item.total_volume_base / item.tx_count : 0,
        share_pct: totalVolume > 0 ? (item.total_volume_base / totalVolume) * 100 : 0,
        budget_base: item.budget_base,
        original_total: item.original_total,
        original_currency: item.original_currency,
      }));
      if (sortMode === 'KEY_DESC') {
        return list.sort((a, b) => b.key.localeCompare(a.key));
      }
      return list.sort((a, b) => b.total_volume_base - a.total_volume_base);
    };

    const summary: ReportSummaryStats = {
      total_count: rows.length,
      total_income_base: totalIncome,
      total_expense_base: totalExpense,
      net_cashflow_base: totalIncome - totalExpense,
      total_transfers_base: totalTransfers,
      total_volume_base: totalVolume,
      avg_base: rows.length > 0 ? totalVolume / rows.length : 0,
      min_base: rows.length > 0 ? minBase : 0,
      max_base: maxBase,
      first_date: firstDate,
      last_date: lastDate,
      base_currency: settings.base_currency,
    };

    return {
      summary,
      rows,
      byCategory: finalize(catAcc, 'VOLUME_DESC'),
      byEntity: finalize(entAcc, 'VOLUME_DESC'),
      byWallet: finalize(walAcc, 'VOLUME_DESC'),
      byMonth: finalize(monAcc, 'KEY_DESC'),
      byCurrency: finalize(curAcc, 'VOLUME_DESC'),
    };
  }

  // --- Recurring Subscriptions ---
  listRecurring(): RecurringSubscription[] {
    return this.db
      .prepare('SELECT * FROM recurring_subscriptions ORDER BY next_renewal_date ASC')
      .all() as RecurringSubscription[];
  }

  createRecurring(input: Omit<RecurringSubscription, 'id'>): RecurringSubscription {
    const res = this.db
      .prepare(
        `INSERT INTO recurring_subscriptions
         (name, wallet_id, amount, currency, billing_cycle, next_renewal_date, auto_log, category_id, entity_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.name,
        input.wallet_id,
        input.amount,
        input.currency.toUpperCase(),
        input.billing_cycle,
        input.next_renewal_date,
        input.auto_log,
        input.category_id ?? null,
        input.entity_id ?? null
      );
    return this.db
      .prepare('SELECT * FROM recurring_subscriptions WHERE id = ?')
      .get(res.lastInsertRowid) as RecurringSubscription;
  }

  deleteRecurring(id: number): void {
    this.db.prepare('DELETE FROM recurring_subscriptions WHERE id = ?').run(id);
  }

  processDueRecurring(todayIso?: string): number {
    const today = todayIso || new Date().toISOString().slice(0, 10);
    const settings = this.getSettings();
    const due = this.db
      .prepare(
        `SELECT * FROM recurring_subscriptions WHERE auto_log = 1 AND next_renewal_date <= ?`
      )
      .all(today) as RecurringSubscription[];

    let loggedCount = 0;
    const tx = this.db.transaction(() => {
      for (const sub of due) {
        let nextDate = sub.next_renewal_date;
        while (nextDate <= today) {
          const rate = this.getCachedRate(sub.currency, settings.base_currency);
          this.createTransaction({
            tx_date: nextDate,
            tx_type: 'EXPENSE',
            source_wallet_id: sub.wallet_id,
            category_id: sub.category_id ?? null,
            entity_id: sub.entity_id ?? null,
            original_amount: sub.amount,
            original_currency: sub.currency,
            base_amount: sub.amount * rate,
            fx_rate_used: rate,
            fx_source: sub.currency === settings.base_currency ? 'MANUAL' : 'HISTORICAL_CACHE',
            notes: `Auto-logged subscription: ${sub.name}`,
          });
          loggedCount++;

          const d = new Date(`${nextDate}T00:00:00Z`);
          if (sub.billing_cycle === 'YEARLY') {
            d.setUTCFullYear(d.getUTCFullYear() + 1);
          } else {
            d.setUTCMonth(d.getUTCMonth() + 1);
          }
          nextDate = d.toISOString().slice(0, 10);
        }

        this.db
          .prepare('UPDATE recurring_subscriptions SET next_renewal_date = ? WHERE id = ?')
          .run(nextDate, sub.id);
      }
    });
    tx();
    return loggedCount;
  }

  // --- Reset / Wipe Ledger Data ---
  resetLedger(): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM transaction_splits').run();
      this.db.prepare('DELETE FROM transactions').run();
      this.db.prepare('DELETE FROM recurring_subscriptions').run();
      this.db.prepare('DELETE FROM entities').run();
      this.db.prepare('DELETE FROM wallets').run();
    });
    tx();
    seedDefaults(this.db);
  }

  // --- Full Snapshot Atomic Restore (1:1 ID & Field Fidelity) ---
  restoreSnapshot(
    snapshot: JibamSnapshotPayload,
    onProgress?: (progress: TaskProgress) => void
  ): SnapshotRestoreResult {
    if (!snapshot || !Array.isArray(snapshot.wallets) || !Array.isArray(snapshot.transactions)) {
      throw new Error('Invalid Jibam snapshot: missing wallets or transactions.');
    }

    const total = snapshot.transactions.length;
    onProgress?.({
      task: 'import',
      current: 0,
      total,
      percent: 5,
      message: `Restoring snapshot (${snapshot.wallets.length} wallets, ${(snapshot.entities ?? []).length} entities, ${total.toLocaleString()} transactions)...`,
    });

    this.db.pragma('foreign_keys = OFF');
    try {
      const tx = this.db.transaction((): SnapshotRestoreResult => {
        // Clear existing data cleanly
        this.db.prepare('DELETE FROM transaction_splits').run();
        this.db.prepare('DELETE FROM transactions').run();
        this.db.prepare('DELETE FROM recurring_subscriptions').run();
        this.db.prepare('DELETE FROM entities').run();
        this.db.prepare('DELETE FROM wallets').run();

        const hasCategories = Array.isArray(snapshot.categories) && snapshot.categories.length > 0;
        if (hasCategories) {
          this.db.prepare('DELETE FROM categories').run();
        }
        const hasFxRates = Array.isArray(snapshot.fx_rates_cache) && snapshot.fx_rates_cache.length > 0;
        if (hasFxRates) {
          this.db.prepare('DELETE FROM fx_rates_cache').run();
        }

        // 1. Settings
        const snapSettings = snapshot.settings?.[0];
        if (snapSettings) {
          const validLang =
            snapSettings.ui_language === 'fa' || snapSettings.ui_language === 'tr'
              ? snapSettings.ui_language
              : 'en';
          const validCal = snapSettings.calendar_system === 'JALALI' ? 'JALALI' : 'GREGORIAN';
          const validSched =
            snapSettings.backup_schedule === 'DAILY' ||
            snapSettings.backup_schedule === 'WEEKLY' ||
            snapSettings.backup_schedule === 'MONTHLY'
              ? snapSettings.backup_schedule
              : 'NONE';

          this.db
            .prepare(
              `INSERT INTO settings (id, base_currency, ui_language, calendar_system, smtp_config_json, backup_schedule, theme, last_backup_at)
               VALUES (1, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 base_currency = excluded.base_currency,
                 ui_language = excluded.ui_language,
                 calendar_system = excluded.calendar_system,
                 smtp_config_json = excluded.smtp_config_json,
                 backup_schedule = excluded.backup_schedule,
                 theme = excluded.theme,
                 last_backup_at = excluded.last_backup_at`
            )
            .run(
              (snapSettings.base_currency || 'TRY').toUpperCase(),
              validLang,
              validCal,
              snapSettings.smtp_config_json ?? '{}',
              validSched,
              snapSettings.theme ?? 'SYSTEM',
              snapSettings.last_backup_at ?? null
            );
        }

        // 2. Categories
        const validCategoryIds = new Set<number>();
        let restoredCategories = 0;
        if (hasCategories) {
          const snapCatIds = new Set(
            snapshot.categories!.filter((c) => typeof c.id === 'number').map((c) => c.id)
          );
          const insertCat = this.db.prepare(
            `INSERT INTO categories (id, name_en, name_fa, name_tr, parent_id, flow_type, monthly_budget)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          );
          for (const c of snapshot.categories!) {
            if (!c || !c.name_en) continue;
            const flow = c.flow_type === 'INCOME' ? 'INCOME' : 'EXPENSE';
            const parentId =
              c.parent_id != null && snapCatIds.has(c.parent_id) && c.parent_id !== c.id
                ? c.parent_id
                : null;
            const res = insertCat.run(
              typeof c.id === 'number' ? c.id : null,
              String(c.name_en).trim(),
              String(c.name_fa ?? c.name_en).trim(),
              String(c.name_tr ?? c.name_en).trim(),
              parentId,
              flow,
              typeof c.monthly_budget === 'number' ? c.monthly_budget : 0
            );
            validCategoryIds.add(typeof c.id === 'number' ? c.id : Number(res.lastInsertRowid));
            restoredCategories++;
          }
        } else {
          for (const c of this.listCategories()) {
            validCategoryIds.add(c.id);
          }
          restoredCategories = validCategoryIds.size;
        }

        // 3. Wallets
        const validWalletIds = new Set<number>();
        let restoredWallets = 0;
        const insertWallet = this.db.prepare(
          `INSERT INTO wallets (id, name, type, base_currency, initial_balance, is_archived, credit_limit)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        const validWalletTypes = new Set([
          'CHECKING',
          'CREDIT_CARD',
          'PHYSICAL_CASH',
          'MULTI_CURRENCY_SAFE',
          'DIGITAL_WALLET',
          'TRANSIT',
        ]);
        for (const w of snapshot.wallets) {
          if (!w || !w.name) continue;
          const wType = validWalletTypes.has(String(w.type).toUpperCase())
            ? String(w.type).toUpperCase()
            : 'CHECKING';
          const res = insertWallet.run(
            typeof w.id === 'number' ? w.id : null,
            String(w.name).trim(),
            wType,
            String(w.base_currency || 'TRY').toUpperCase(),
            typeof w.initial_balance === 'number' ? w.initial_balance : 0,
            w.is_archived ? 1 : 0,
            typeof w.credit_limit === 'number' ? w.credit_limit : 0
          );
          validWalletIds.add(typeof w.id === 'number' ? w.id : Number(res.lastInsertRowid));
          restoredWallets++;
        }

        // 4. Entities
        const validEntityIds = new Set<number>();
        let restoredEntities = 0;
        const insertEntity = this.db.prepare(
          `INSERT INTO entities (id, name, entity_type, default_category_id, aliases_json)
           VALUES (?, ?, ?, ?, ?)`
        );
        const validEntTypes = new Set(['MERCHANT', 'PERSON', 'EMPLOYER_CLIENT']);
        for (const e of snapshot.entities ?? []) {
          if (!e || !e.name) continue;
          const eType = validEntTypes.has(String(e.entity_type).toUpperCase())
            ? String(e.entity_type).toUpperCase()
            : 'MERCHANT';
          const defCat =
            e.default_category_id != null && validCategoryIds.has(e.default_category_id)
              ? e.default_category_id
              : null;
          const aliasesJson =
            typeof e.aliases_json === 'string'
              ? e.aliases_json
              : JSON.stringify(Array.isArray(e.aliases_json) ? e.aliases_json : []);
          const res = insertEntity.run(
            typeof e.id === 'number' ? e.id : null,
            String(e.name).trim(),
            eType,
            defCat,
            aliasesJson
          );
          validEntityIds.add(typeof e.id === 'number' ? e.id : Number(res.lastInsertRowid));
          restoredEntities++;
        }

        // 5. FX Rates Cache
        let restoredFxRates = 0;
        if (hasFxRates) {
          const insertFx = this.db.prepare(
            `INSERT INTO fx_rates_cache (from_currency, to_currency, rate, fetched_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(from_currency, to_currency)
             DO UPDATE SET rate = excluded.rate, fetched_at = excluded.fetched_at`
          );
          for (const fx of snapshot.fx_rates_cache!) {
            if (!fx || !fx.from_currency || !fx.to_currency || !(Number(fx.rate) > 0)) continue;
            insertFx.run(
              String(fx.from_currency).toUpperCase(),
              String(fx.to_currency).toUpperCase(),
              Number(fx.rate),
              fx.fetched_at || new Date().toISOString().slice(0, 19).replace('T', ' ')
            );
            restoredFxRates++;
          }
        }

        // 6. Transactions
        const fallbackWalletId = Array.from(validWalletIds)[0];
        const validTxIds = new Set<number>();
        let restoredTransactions = 0;
        const insertTx = this.db.prepare(
          `INSERT INTO transactions (
            id, tx_date, tx_type, source_wallet_id, target_wallet_id,
            entity_id, category_id, original_amount, original_currency,
            target_amount, target_currency, base_amount, fx_rate_used,
            fx_source, split_person_id, split_amount, settlement_status, notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const validFxSources = new Set(['LIVE_API', 'HISTORICAL_CACHE', 'MANUAL']);
        const validStatuses = new Set(['SETTLED', 'PARTIAL', 'OPEN']);

        for (const row of snapshot.transactions) {
          if (!row || !row.tx_date) continue;
          const sourceWalletId = validWalletIds.has(row.source_wallet_id)
            ? row.source_wallet_id
            : fallbackWalletId;
          if (sourceWalletId == null) continue;

          const targetWalletId =
            row.target_wallet_id != null && validWalletIds.has(row.target_wallet_id)
              ? row.target_wallet_id
              : null;
          const entityId =
            row.entity_id != null && validEntityIds.has(row.entity_id) ? row.entity_id : null;
          const categoryId =
            row.category_id != null && validCategoryIds.has(row.category_id)
              ? row.category_id
              : null;
          const splitPersonId =
            row.split_person_id != null && validEntityIds.has(row.split_person_id)
              ? row.split_person_id
              : null;
          const fxSource = validFxSources.has(String(row.fx_source).toUpperCase())
            ? String(row.fx_source).toUpperCase()
            : 'MANUAL';
          const settlementStatus = validStatuses.has(String(row.settlement_status).toUpperCase())
            ? String(row.settlement_status).toUpperCase()
            : 'SETTLED';

          const res = insertTx.run(
            typeof row.id === 'number' ? row.id : null,
            String(row.tx_date),
            String(row.tx_type).toUpperCase(),
            sourceWalletId,
            targetWalletId,
            entityId,
            categoryId,
            Math.abs(Number(row.original_amount) || 0),
            String(row.original_currency || 'TRY').toUpperCase(),
            row.target_amount != null ? Math.abs(Number(row.target_amount)) : null,
            row.target_currency ? String(row.target_currency).toUpperCase() : null,
            Math.abs(Number(row.base_amount) || 0),
            Number.isFinite(Number(row.fx_rate_used)) ? Number(row.fx_rate_used) : 1,
            fxSource,
            splitPersonId,
            Math.abs(Number(row.split_amount) || 0),
            settlementStatus,
            String(row.notes ?? ''),
            row.created_at || new Date().toISOString().slice(0, 19).replace('T', ' ')
          );
          validTxIds.add(typeof row.id === 'number' ? row.id : Number(res.lastInsertRowid));
          restoredTransactions++;

          if (onProgress && (restoredTransactions % 250 === 0 || restoredTransactions === total)) {
            onProgress({
              task: 'import',
              current: restoredTransactions,
              total,
              percent: Math.min(
                99,
                Math.max(10, Math.round((restoredTransactions / Math.max(1, total)) * 89) + 10)
              ),
              message: `Restoring transactions (${restoredTransactions.toLocaleString()} / ${total.toLocaleString()})...`,
            });
          }
        }

        // 7. Transaction Splits
        if (Array.isArray(snapshot.transaction_splits) && snapshot.transaction_splits.length > 0) {
          const insertSplit = this.db.prepare(
            `INSERT INTO transaction_splits (id, transaction_id, person_id, amount_base)
             VALUES (?, ?, ?, ?)`
          );
          for (const sp of snapshot.transaction_splits) {
            if (
              !sp ||
              !validTxIds.has(sp.transaction_id) ||
              !validEntityIds.has(sp.person_id) ||
              !(Number(sp.amount_base) > 0)
            ) {
              continue;
            }
            insertSplit.run(
              typeof sp.id === 'number' ? sp.id : null,
              sp.transaction_id,
              sp.person_id,
              Math.abs(Number(sp.amount_base))
            );
          }
        }

        // 8. Recurring Subscriptions
        let restoredSubscriptions = 0;
        if (
          Array.isArray(snapshot.recurring_subscriptions) &&
          snapshot.recurring_subscriptions.length > 0
        ) {
          const insertSub = this.db.prepare(
            `INSERT INTO recurring_subscriptions (
              id, name, wallet_id, amount, currency, billing_cycle,
              next_renewal_date, auto_log, category_id, entity_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const sub of snapshot.recurring_subscriptions) {
            if (!sub || !sub.name || !validWalletIds.has(sub.wallet_id)) continue;
            const cycle = sub.billing_cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
            insertSub.run(
              typeof sub.id === 'number' ? sub.id : null,
              String(sub.name).trim(),
              sub.wallet_id,
              Math.abs(Number(sub.amount) || 0),
              String(sub.currency || 'TRY').toUpperCase(),
              cycle,
              String(sub.next_renewal_date),
              sub.auto_log ? 1 : 0,
              sub.category_id != null && validCategoryIds.has(sub.category_id)
                ? sub.category_id
                : null,
              sub.entity_id != null && validEntityIds.has(sub.entity_id) ? sub.entity_id : null
            );
            restoredSubscriptions++;
          }
        }

        return {
          wallets: restoredWallets,
          categories: restoredCategories,
          entities: restoredEntities,
          transactions: restoredTransactions,
          subscriptions: restoredSubscriptions,
          fxRates: restoredFxRates,
        };
      });

      const result = tx();
      seedDefaults(this.db);
      return result;
    } finally {
      this.db.pragma('foreign_keys = ON');
    }
  }

  // --- Atomic Import Commit ---
  commitImport(
    payload: ImportCommitPayload,
    onProgress?: (progress: TaskProgress) => void
  ): { inserted: number } {
    const total = payload.transactions.length;
    onProgress?.({
      task: 'import',
      current: 0,
      total,
      percent: 5,
      message: `Preparing wallets & entities for ${total.toLocaleString()} rows...`,
    });

    const tx = this.db.transaction(() => {
      const settings = this.getSettings();

      // 0. Upsert FX rates if provided
      if (payload.fxRates && payload.fxRates.length > 0) {
        for (const fx of payload.fxRates) {
          if (fx.from_currency && fx.to_currency && fx.rate > 0) {
            this.upsertFxRate(fx.from_currency, fx.to_currency, fx.rate);
          }
        }
      }

      // 1. Categories map + newCategories
      const categoryMap = new Map<string, number>();
      for (const c of this.listCategories()) {
        categoryMap.set(c.name_en.toLowerCase(), c.id);
        categoryMap.set(c.name_fa.toLowerCase(), c.id);
        categoryMap.set(c.name_tr.toLowerCase(), c.id);
      }

      if (payload.newCategories && payload.newCategories.length > 0) {
        for (const nc of payload.newCategories) {
          const key = nc.name_en.trim().toLowerCase();
          if (!key) continue;
          const existingId = categoryMap.get(key);
          if (existingId !== undefined) {
            if (nc.monthly_budget && nc.monthly_budget > 0) {
              this.updateCategoryBudget(existingId, nc.monthly_budget);
            }
          } else {
            const created = this.createCategory({
              name_en: nc.name_en.trim(),
              name_fa: (nc.name_fa || nc.name_en).trim(),
              name_tr: (nc.name_tr || nc.name_en).trim(),
              parent_id: null,
              flow_type: nc.flow_type === 'INCOME' ? 'INCOME' : 'EXPENSE',
              monthly_budget: nc.monthly_budget ?? 0,
            });
            if (nc.monthly_budget && nc.monthly_budget > 0) {
              this.updateCategoryBudget(created.id, nc.monthly_budget);
            }
            categoryMap.set(created.name_en.toLowerCase(), created.id);
            categoryMap.set(created.name_fa.toLowerCase(), created.id);
            categoryMap.set(created.name_tr.toLowerCase(), created.id);
          }
        }
      }

      const ensureCategory = (rawName: string, txType: string): number => {
        const clean = rawName.trim();
        const key = clean.toLowerCase();
        const existing = categoryMap.get(key);
        if (existing !== undefined) return existing;

        const flowType: Category['flow_type'] = txType === 'INCOME' ? 'INCOME' : 'EXPENSE';
        const created = this.createCategory({
          name_en: clean,
          name_fa: clean,
          name_tr: clean,
          parent_id: null,
          flow_type: flowType,
        });
        categoryMap.set(key, created.id);
        return created.id;
      };

      // 2. Wallets
      const walletMap = new Map<string, number>();
      for (const w of this.listWallets(true)) {
        walletMap.set(w.name.toLowerCase(), w.id);
      }

      // Compute predominant currency per wallet from payload.transactions
      const walletCurrCounts = new Map<string, Map<string, number>>();
      for (const row of payload.transactions) {
        const wName = (row.source_wallet_name || '').trim().toLowerCase();
        if (!wName) continue;
        let counts = walletCurrCounts.get(wName);
        if (!counts) {
          counts = new Map<string, number>();
          walletCurrCounts.set(wName, counts);
        }
        const curr = (row.original_currency || settings.base_currency).toUpperCase();
        counts.set(curr, (counts.get(curr) ?? 0) + 1);
      }

      const inferPredominantCurrency = (rawName: string, fallback: string): string => {
        if (/safe|گاوصندوق/i.test(rawName)) {
          const counts = walletCurrCounts.get(rawName.trim().toLowerCase());
          if (counts && counts.size >= 2) return 'MULTI';
        }
        const counts = walletCurrCounts.get(rawName.trim().toLowerCase());
        if (!counts || counts.size === 0) return fallback;
        let bestCurr = fallback;
        let bestCount = -1;
        for (const [c, n] of counts.entries()) {
          if (n > bestCount) {
            bestCount = n;
            bestCurr = c;
          }
        }
        return bestCurr;
      };

      const ensureWallet = (
        rawName: string,
        currency = settings.base_currency,
        preferredType?: Wallet['type']
      ): number => {
        const clean = rawName.trim();
        const key = clean.toLowerCase();
        const existing = walletMap.get(key);
        if (existing !== undefined) return existing;

        const inferredType: Wallet['type'] =
          preferredType ??
          (/kredi|credit/i.test(clean)
            ? 'CREDIT_CARD'
            : /cash|نقد/i.test(clean)
            ? 'PHYSICAL_CASH'
            : /safe|گاوصندوق/i.test(clean)
            ? 'MULTI_CURRENCY_SAFE'
            : 'CHECKING');
        const resolvedCurr = inferPredominantCurrency(clean, currency || settings.base_currency);
        const created = this.createWallet({
          name: clean,
          type: inferredType,
          base_currency: resolvedCurr,
          initial_balance: 0,
        });
        walletMap.set(key, created.id);
        return created.id;
      };

      for (const nw of payload.newWallets) {
        if (nw.name.trim()) {
          const clean = nw.name.trim();
          const key = clean.toLowerCase();
          const existingId = walletMap.get(key);
          if (existingId !== undefined) {
            const txCount = (
              this.db
                .prepare(
                  'SELECT COUNT(*) as c FROM transactions WHERE source_wallet_id = ? OR target_wallet_id = ?'
                )
                .get(existingId, existingId) as { c: number }
            ).c;
            if (txCount === 0) {
              const patch: Partial<Omit<Wallet, 'id'>> = {};
              if (nw.base_currency) patch.base_currency = nw.base_currency;
              if (nw.type) patch.type = nw.type;
              if (nw.initial_balance !== undefined) patch.initial_balance = nw.initial_balance;
              if (nw.is_archived !== undefined) patch.is_archived = nw.is_archived;
              if (nw.credit_limit !== undefined) patch.credit_limit = nw.credit_limit;
              if (Object.keys(patch).length > 0) {
                this.updateWallet(existingId, patch);
              }
            }
          } else {
            const created = this.createWallet({
              name: clean,
              type: nw.type,
              base_currency: nw.base_currency || settings.base_currency,
              initial_balance: nw.initial_balance ?? 0,
              credit_limit: nw.credit_limit ?? 0,
            });
            if (nw.is_archived) {
              this.updateWallet(created.id, { is_archived: 1 });
            }
            walletMap.set(key, created.id);
          }
        }
      }

      // 3. Entities
      const entityMap = new Map<string, number>();
      for (const e of this.listEntities()) {
        entityMap.set(e.name.toLowerCase(), e.id);
        const aliases: string[] = JSON.parse(e.aliases_json || '[]');
        for (const a of aliases) {
          entityMap.set(a.toLowerCase(), e.id);
        }
      }

      const ensureEntity = (
        rawName: string,
        entityType: Entity['entity_type'] = 'MERCHANT'
      ): number => {
        const clean = rawName.trim();
        const key = clean.toLowerCase();
        const existing = entityMap.get(key);
        if (existing !== undefined) return existing;

        const created = this.createEntity({
          name: clean,
          entity_type: entityType,
          aliases: [],
        });
        entityMap.set(key, created.id);
        return created.id;
      };

      for (const upd of payload.entityAliasUpdates) {
        const existing = this.db
          .prepare('SELECT * FROM entities WHERE id = ?')
          .get(upd.entityId) as Entity | undefined;
        if (existing) {
          const prev: string[] = JSON.parse(existing.aliases_json || '[]');
          const merged = Array.from(new Set([...prev, ...upd.aliases]));
          this.updateEntity(upd.entityId, { aliases: merged });
          for (const a of merged) {
            entityMap.set(a.toLowerCase(), existing.id);
          }
        }
      }

      for (const ne of payload.newEntities) {
        const key = ne.name.trim().toLowerCase();
        if (!key) continue;
        if (!entityMap.has(key)) {
          const defaultCatId = ne.default_category_name
            ? categoryMap.get(ne.default_category_name.trim().toLowerCase()) ?? null
            : null;
          const created = this.createEntity({
            name: ne.name.trim(),
            entity_type: ne.entity_type,
            default_category_id: defaultCatId,
            aliases: ne.aliases,
          });
          entityMap.set(created.name.toLowerCase(), created.id);
          for (const a of ne.aliases) {
            entityMap.set(a.toLowerCase(), created.id);
          }
        }
      }

      // 4. Transactions
      const fallbackWalletId = this.listWallets(false)[0]?.id ?? this.listWallets(true)[0]?.id ?? 1;
      const insertExtraSplit = this.db.prepare(
        'INSERT INTO transaction_splits (transaction_id, person_id, amount_base) VALUES (?, ?, ?)'
      );
      let inserted = 0;
      for (const row of payload.transactions) {
        const isPaidByPerson = row.tx_type === 'EXPENSE_BY_PERSON';
        const sourceKey = (row.source_wallet_name || '').trim().toLowerCase();
        const sourceId = isPaidByPerson
          ? (sourceKey && walletMap.has(sourceKey) ? walletMap.get(sourceKey)! : fallbackWalletId)
          : ensureWallet(row.source_wallet_name || 'Main Checking', row.original_currency);
        const targetId =
          !isPaidByPerson && row.target_wallet_name
            ? ensureWallet(row.target_wallet_name, row.target_currency || row.original_currency)
            : null;

        const defaultEntType: Entity['entity_type'] =
          row.entity_type ??
          (row.tx_type === 'RECEIVABLE' || row.tx_type === 'PAYABLE' || row.tx_type === 'DEBT_SETTLEMENT'
            ? 'PERSON'
            : row.tx_type === 'INCOME'
            ? 'EMPLOYER_CLIENT'
            : 'MERCHANT');

        const entityId = row.entity_name
          ? ensureEntity(row.entity_name, defaultEntType)
          : null;
        const payingPersonName = isPaidByPerson
          ? row.split_person_name || row.source_wallet_name
          : row.split_person_name;
        const splitPersonId = payingPersonName
          ? ensureEntity(payingPersonName, 'PERSON')
          : null;
        const categoryId =
          row.category_id ??
          (row.category_name ? ensureCategory(row.category_name, row.tx_type) : null);

        const createdTx = this.createTransaction({
          tx_date: row.tx_date,
          tx_type: row.tx_type,
          source_wallet_id: sourceId,
          target_wallet_id: targetId,
          entity_id: entityId,
          category_id: categoryId,
          original_amount: row.original_amount,
          original_currency: row.original_currency,
          target_amount: row.target_amount ?? null,
          target_currency: row.target_currency ?? null,
          base_amount: row.base_amount,
          fx_rate_used: row.fx_rate_used,
          fx_source: row.fx_source,
          split_person_id: splitPersonId,
          split_amount: row.split_amount ?? 0,
          settlement_status: row.settlement_status ?? 'SETTLED',
          notes: row.notes ?? '',
        });

        if (row.extra_splits && row.extra_splits.length > 0) {
          for (const sp of row.extra_splits) {
            if (sp.person_name && sp.amount_base > 0) {
              const pId = ensureEntity(sp.person_name, 'PERSON');
              insertExtraSplit.run(createdTx.id, pId, Math.abs(sp.amount_base));
            }
          }
        }

        inserted++;
        if (onProgress && (inserted % 200 === 0 || inserted === total)) {
          onProgress({
            task: 'import',
            current: inserted,
            total,
            percent: Math.min(99, Math.max(5, Math.round((inserted / Math.max(1, total)) * 95) + 5)),
            message: `Inserting transactions (${inserted.toLocaleString()} / ${total.toLocaleString()})...`,
          });
        }
      }

      // 5. Subscriptions
      if (payload.newSubscriptions && payload.newSubscriptions.length > 0) {
        for (const sub of payload.newSubscriptions) {
          const wId = ensureWallet(sub.wallet_name || 'Main Checking', sub.currency);
          const subCatId = sub.category_name
            ? categoryMap.get(sub.category_name.trim().toLowerCase()) ?? null
            : null;
          const subEntId = sub.entity_name ? ensureEntity(sub.entity_name, 'MERCHANT') : null;
          this.createRecurring({
            name: sub.name,
            wallet_id: wId,
            amount: Math.abs(sub.amount),
            currency: sub.currency,
            billing_cycle: sub.billing_cycle,
            next_renewal_date: sub.next_renewal_date,
            auto_log: sub.auto_log ?? 1,
            category_id: subCatId,
            entity_id: subEntId,
          });
        }
      }

      return { inserted };
    });

    return tx();
  }
}
