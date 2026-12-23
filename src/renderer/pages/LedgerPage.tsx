import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Search, Copy, Pencil, Trash2, X, Users, ChevronLeft, ChevronRight, RotateCcw, BarChart3 } from 'lucide-react';
import { formatMoney } from '../../shared/currencies';
import { formatDisplayDate } from '../../shared/calendar';
import { SmartDatePicker } from '../components/SmartDatePicker';
import type {
  AppSettings,
  Category,
  Entity,
  ReportFilter,
  Transaction,
  TxType,
  WalletWithBalance,
} from '../../shared/types';

interface LedgerPageProps {
  transactions: Transaction[];
  wallets: WalletWithBalance[];
  categories: Category[];
  entities: Entity[];
  settings: AppSettings;
  categoryFilterId?: number | null;
  onChangeCategoryFilter?: (catId: number | null) => void;
  entityFilterId?: number | null;
  onChangeEntityFilter?: (entityId: number | null) => void;
  onNewTx: () => void;
  onEditTx: (tx: Transaction) => void;
  onDuplicateTx: (tx: Transaction) => void;
  onDeleteTx: (id: number) => void;
  onOpenInReports?: (filter: ReportFilter) => void;
}

const ALL_TX_TYPES: TxType[] = [
  'EXPENSE',
  'INCOME',
  'TRANSFER',
  'EXCHANGE',
  'RECEIVABLE',
  'PAYABLE',
  'DEBT_SETTLEMENT',
  'DEBT_WAIVER',
  'BALANCE_ADJUSTMENT',
  'EXPENSE_REFUND',
  'EXPENSE_BY_PERSON',
  'DEBT_ADJUSTMENT',
];

export const LedgerPage: React.FC<LedgerPageProps> = ({
  transactions,
  wallets,
  categories,
  entities,
  settings,
  categoryFilterId = null,
  onChangeCategoryFilter,
  entityFilterId = null,
  onChangeEntityFilter,
  onNewTx,
  onEditTx,
  onDuplicateTx,
  onDeleteTx,
  onOpenInReports,
}) => {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [walletFilter, setWalletFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [dbRows, setDbRows] = useState<Transaction[]>(transactions);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(100); // 0 = All

  const hasActiveFilter =
    Boolean(search.trim()) ||
    Boolean(walletFilter) ||
    Boolean(typeFilter) ||
    Boolean(startDate) ||
    Boolean(endDate) ||
    categoryFilterId !== null ||
    entityFilterId !== null;

  const clearAllFilters = () => {
    setSearch('');
    setWalletFilter('');
    setTypeFilter('');
    setStartDate('');
    setEndDate('');
    onChangeCategoryFilter?.(null);
    onChangeEntityFilter?.(null);
  };

  const walletMap = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);
  const entityMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  // Query full SQLite database whenever search or filters change (or transactions prop refreshes)
  useEffect(() => {
    const hasActiveFilter =
      Boolean(search.trim()) ||
      Boolean(walletFilter) ||
      Boolean(typeFilter) ||
      Boolean(startDate) ||
      Boolean(endDate) ||
      categoryFilterId !== null ||
      entityFilterId !== null;

    if (!hasActiveFilter) {
      setDbRows(transactions);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      window.jibamApi.transactions
        .list({
          search: search.trim() || undefined,
          walletId: walletFilter ? Number(walletFilter) : undefined,
          txType: typeFilter ? (typeFilter as TxType) : undefined,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          categoryId: categoryFilterId !== null ? categoryFilterId : undefined,
          entityId: entityFilterId !== null ? entityFilterId : undefined,
          limit: 1000,
        })
        .then((rows) => {
          if (!cancelled) setDbRows(rows);
        });
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [transactions, search, walletFilter, typeFilter, startDate, endDate, categoryFilterId, entityFilterId]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [search, walletFilter, typeFilter, startDate, endDate, categoryFilterId, entityFilterId, pageSize]);

  const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(dbRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(() => {
    if (pageSize === 0) return dbRows;
    const start = (safePage - 1) * pageSize;
    return dbRows.slice(start, start + pageSize);
  }, [dbRows, safePage, pageSize]);

  const ledgerTotals = useMemo(() => {
    let expense = 0;
    let income = 0;
    for (const tx of dbRows) {
      if (tx.tx_type === 'EXPENSE' || tx.tx_type === 'EXPENSE_BY_PERSON') {
        expense += tx.base_amount;
      } else if (tx.tx_type === 'EXPENSE_REFUND') {
        expense = Math.max(0, expense - tx.base_amount);
      } else if (tx.tx_type === 'INCOME') {
        income += tx.base_amount;
      }
    }
    return { expense, income };
  }, [dbRows]);

  // Group paginated transactions by tx_date for Daily Grouped Timeline
  const groupedByDate = useMemo(() => {
    const groups: Array<{ date: string; dailySpend: number; items: Transaction[] }> = [];
    const map = new Map<string, { date: string; dailySpend: number; items: Transaction[] }>();
    for (const tx of pagedRows) {
      let g = map.get(tx.tx_date);
      if (!g) {
        g = { date: tx.tx_date, dailySpend: 0, items: [] };
        map.set(tx.tx_date, g);
        groups.push(g);
      }
      g.items.push(tx);
      if (tx.tx_type === 'EXPENSE' || tx.tx_type === 'EXPENSE_BY_PERSON') {
        g.dailySpend += tx.base_amount;
      } else if (tx.tx_type === 'EXPENSE_REFUND') {
        g.dailySpend = Math.max(0, g.dailySpend - tx.base_amount);
      }
    }
    return groups;
  }, [pagedRows]);

  const getCatName = (id: number | null) => {
    if (!id) return '—';
    const c = catMap.get(id);
    if (!c) return '—';
    return settings.ui_language === 'fa'
      ? c.name_fa
      : settings.ui_language === 'tr'
      ? c.name_tr
      : c.name_en;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('common.search')}
              className="w-48 rounded-xl border border-slate-300 py-1.5 pe-7 ps-9 text-sm sm:w-56"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute end-2 top-2 rounded p-0.5 text-slate-400 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            value={walletFilter}
            onChange={(e) => setWalletFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">
              {t('common.all')} ({t('nav.wallets')})
            </option>
            {wallets.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">
              {t('common.all')} ({t('tx.type')})
            </option>
            {ALL_TX_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`tx.types.${type}`)}
              </option>
            ))}
          </select>

          <select
            value={categoryFilterId ?? ''}
            onChange={(e) =>
              onChangeCategoryFilter?.(e.target.value ? Number(e.target.value) : null)
            }
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">
              {t('common.all')} ({t('tx.category')})
            </option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {settings.ui_language === 'fa'
                  ? c.name_fa
                  : settings.ui_language === 'tr'
                  ? c.name_tr
                  : c.name_en}
              </option>
            ))}
          </select>

          <div className="flex flex-wrap items-center gap-1.5">
            <SmartDatePicker
              value={startDate}
              onChange={setStartDate}
              calendarSystem={settings.calendar_system}
              uiLanguage={settings.ui_language}
              allowEmpty
              placeholder={t('common.from', { defaultValue: 'From' })}
            />
            <span className="text-xs text-slate-400">→</span>
            <SmartDatePicker
              value={endDate}
              onChange={setEndDate}
              calendarSystem={settings.calendar_system}
              uiLanguage={settings.ui_language}
              allowEmpty
              placeholder={t('common.to', { defaultValue: 'To' })}
            />
          </div>

          {categoryFilterId !== null && (
            <button
              onClick={() => onChangeCategoryFilter?.(null)}
              className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700"
            >
              <span>{getCatName(categoryFilterId)}</span>
              <X className="h-3.5 w-3.5" />
            </button>
          )}

          {entityFilterId !== null && (
            <button
              onClick={() => onChangeEntityFilter?.(null)}
              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700"
            >
              <span>{entityMap.get(entityFilterId)?.name ?? `#${entityFilterId}`}</span>
              <X className="h-3.5 w-3.5" />
            </button>
          )}

          {hasActiveFilter && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t('entities.clearSelection')}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {onOpenInReports && (
            <button
              type="button"
              onClick={() =>
                onOpenInReports({
                  search: search.trim() || undefined,
                  walletIds: walletFilter ? [Number(walletFilter)] : undefined,
                  txTypes: typeFilter ? [typeFilter as TxType] : undefined,
                  startDate: startDate || undefined,
                  endDate: endDate || undefined,
                  categoryIds: categoryFilterId !== null ? [categoryFilterId] : undefined,
                  entityIds: entityFilterId !== null ? [entityFilterId] : undefined,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <BarChart3 className="h-4 w-4 text-brand-600" />
              <span>{t('reports.openInReports')}</span>
            </button>
          )}

          <button
            onClick={onNewTx}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            <Plus className="h-4 w-4" />
            {t('tx.newTransaction')}
          </button>
        </div>
      </div>

      {/* Live Summary & Pagination Strip */}
      {dbRows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-xs shadow-sm">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-slate-600">
              {t('entities.showingRange', {
                from: pageSize === 0 ? 1 : (safePage - 1) * pageSize + 1,
                to: pageSize === 0 ? dbRows.length : Math.min(safePage * pageSize, dbRows.length),
                total: dbRows.length,
              })}
            </span>
            <span className="font-semibold tabular-nums text-emerald-600">
              +{formatMoney(ledgerTotals.income, settings.base_currency, settings.ui_language)}
            </span>
            <span className="font-semibold tabular-nums text-rose-600">
              -{formatMoney(ledgerTotals.expense, settings.base_currency, settings.ui_language)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value={50}>50 / {t('entities.perPage')}</option>
              <option value={100}>100 / {t('entities.perPage')}</option>
              <option value={250}>250 / {t('entities.perPage')}</option>
              <option value={0}>{t('common.all')}</option>
            </select>
            {totalPages > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  {t('entities.prev')}
                </button>
                <span className="px-2 font-medium tabular-nums">
                  {t('entities.pageOf', { page: safePage, totalPages })}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                >
                  {t('entities.next')}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Daily Grouped Transaction Timeline */}
      <div className="space-y-4">
        {groupedByDate.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400 shadow-sm">
            {t('common.noData')}
          </div>
        ) : (
          groupedByDate.map((group) => (
            <div
              key={group.date}
              className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
            >
              <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700">
                <span>
                  {formatDisplayDate(group.date, settings.calendar_system, settings.ui_language)}
                </span>
                <span className="tabular-nums text-slate-600">
                  {t('tx.dailySpend')}:{' '}
                  <span className="text-rose-600">
                    {formatMoney(group.dailySpend, settings.base_currency, settings.ui_language)}
                  </span>
                </span>
              </div>

              <div className="divide-y divide-slate-100">
                {group.items.map((tx) => {
                  const src = walletMap.get(tx.source_wallet_id);
                  const tgt = tx.target_wallet_id ? walletMap.get(tx.target_wallet_id) : null;
                  const ent = tx.entity_id ? entityMap.get(tx.entity_id) : null;
                  const splitPerson = tx.split_person_id
                    ? entityMap.get(tx.split_person_id)
                    : null;

                  return (
                    <div
                      key={tx.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm transition hover:bg-slate-50"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            tx.tx_type === 'INCOME' || tx.tx_type === 'EXPENSE_REFUND'
                              ? 'bg-emerald-100 text-emerald-700'
                              : tx.tx_type === 'EXPENSE'
                              ? 'bg-rose-100 text-rose-700'
                              : tx.tx_type === 'TRANSFER' || tx.tx_type === 'EXCHANGE'
                              ? 'bg-blue-100 text-blue-700'
                              : 'bg-amber-100 text-amber-700'
                          }`}
                        >
                          {t(`tx.types.${tx.tx_type}`)}
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-semibold text-slate-900">
                              {ent?.name ?? (tgt ? `${src?.name} → ${tgt.name}` : src?.name)}
                            </span>
                            {tx.category_id && (
                              <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                                {getCatName(tx.category_id)}
                              </span>
                            )}
                            {splitPerson && (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                                <Users className="h-3 w-3" />
                                {splitPerson.name}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate text-xs text-slate-500">
                            {src?.name ?? tx.source_wallet_id}
                            {tgt ? ` → ${tgt.name}` : ''}
                            {tx.notes ? ` • ${tx.notes}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        <div className="text-end tabular-nums">
                          <div
                            className={`font-semibold ${
                              tx.tx_type === 'INCOME' || tx.tx_type === 'EXPENSE_REFUND'
                                ? 'text-emerald-600'
                                : tx.tx_type === 'EXPENSE'
                                ? 'text-rose-600'
                                : 'text-slate-900'
                            }`}
                          >
                            {formatMoney(
                              tx.original_amount,
                              tx.original_currency,
                              settings.ui_language
                            )}
                          </div>
                          {tx.original_currency !== settings.base_currency && tx.base_amount > 0 && (
                            <div className="text-[11px] text-slate-400">
                              ≈{' '}
                              {formatMoney(
                                tx.base_amount,
                                settings.base_currency,
                                settings.ui_language
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => onDuplicateTx(tx)}
                            title={t('tx.duplicateTransaction')}
                            aria-label={t('tx.duplicateTransaction')}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-brand-600"
                          >
                            <Copy className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => onEditTx(tx)}
                            title={t('tx.editTransaction')}
                            aria-label={t('tx.editTransaction')}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-brand-600"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => onDeleteTx(tx.id)}
                            title={t('common.delete')}
                            aria-label={t('common.delete')}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
