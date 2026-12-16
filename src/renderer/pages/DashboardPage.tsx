import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  AreaChart,
  Area,
} from 'recharts';
import {
  TrendingUp,
  TrendingDown,
  Wallet as WalletIcon,
  PiggyBank,
  ArrowUpRight,
  ArrowDownLeft,
  Calendar,
  Target,
} from 'lucide-react';
import { formatMoney } from '../../shared/currencies';
import { formatDisplayDate, getMonthLabel } from '../../shared/calendar';
import type {
  AppSettings,
  Category,
  DashboardFilter,
  DashboardSummary,
  Transaction,
  WalletWithBalance,
} from '../../shared/types';
import { SmartDatePicker } from '../components/SmartDatePicker';

interface DashboardPageProps {
  summary: DashboardSummary | null;
  recentTx: Transaction[];
  wallets: WalletWithBalance[];
  categories: Category[];
  settings: AppSettings;
  filter: DashboardFilter;
  onChangeFilter: (next: DashboardFilter) => void;
  onSelectCategory: (categoryId: number | null) => void;
  onRefresh: () => void;
  onNewTx: () => void;
}

const PIE_COLORS = ['#337dff', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899'];

export const DashboardPage: React.FC<DashboardPageProps> = ({
  summary,
  recentTx,
  wallets,
  categories,
  settings,
  filter,
  onChangeFilter,
  onSelectCategory,
  onRefresh,
  onNewTx,
}) => {
  const { t } = useTranslation();
  const [budgetCatId, setBudgetCatId] = useState<number | ''>('');
  const [budgetValue, setBudgetValue] = useState('');

  if (!summary) {
    return <div className="p-8 text-center text-slate-500">{t('common.loading')}</div>;
  }

  const expenseCategories = categories.filter((c) => c.flow_type === 'EXPENSE');

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!budgetCatId) return;
    const val = Number(budgetValue) || 0;
    await window.jibamApi.categories.updateBudget(Number(budgetCatId), val);
    setBudgetValue('');
    onRefresh();
  };

  const fmt = (v: number) => formatMoney(v, summary.base_currency, settings.ui_language);

  const trendData = summary.monthly_trend.map((m) => ({
    ...m,
    label: getMonthLabel(m.month, settings.calendar_system, settings.ui_language),
  }));

  const pieData = summary.category_breakdown.slice(0, 7).map((c) => ({
    category_id: c.category_id,
    name:
      settings.ui_language === 'fa'
        ? c.name_fa
        : settings.ui_language === 'tr'
        ? c.name_tr
        : c.name_en,
    value: c.total_base,
  }));

  return (
    <div className="space-y-6">
      {/* Period & Wallet Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <Calendar className="h-4 w-4 text-brand-600" />
            <span>{summary.active_period_label}</span>
          </span>

          <select
            value={filter.preset ?? 'LAST_ACTIVE_MONTH'}
            onChange={(e) =>
              onChangeFilter({
                ...filter,
                preset: e.target.value as DashboardFilter['preset'],
              })
            }
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
          >
            <option value="LAST_ACTIVE_MONTH">{t('dashboard.presets.LAST_ACTIVE_MONTH')}</option>
            <option value="THIS_MONTH">{t('dashboard.presets.THIS_MONTH')}</option>
            <option value="LAST_3_MONTHS">{t('dashboard.presets.LAST_3_MONTHS')}</option>
            <option value="LAST_6_MONTHS">{t('dashboard.presets.LAST_6_MONTHS')}</option>
            <option value="YTD">{t('dashboard.presets.YTD')}</option>
            <option value="ALL_TIME">{t('dashboard.presets.ALL_TIME')}</option>
            <option value="CUSTOM">{t('dashboard.presets.CUSTOM')}</option>
          </select>

          {filter.preset === 'CUSTOM' && (
            <div className="flex flex-wrap items-center gap-2">
              <SmartDatePicker
                value={filter.startDate || summary.start_date}
                onChange={(d) => onChangeFilter({ ...filter, startDate: d })}
                calendarSystem={settings.calendar_system}
                uiLanguage={settings.ui_language}
              />
              <span className="text-xs text-slate-400">→</span>
              <SmartDatePicker
                value={filter.endDate || summary.end_date}
                onChange={(d) => onChangeFilter({ ...filter, endDate: d })}
                calendarSystem={settings.calendar_system}
                uiLanguage={settings.ui_language}
              />
            </div>
          )}
        </div>

        <select
          value={filter.walletId ?? ''}
          onChange={(e) =>
            onChangeFilter({
              ...filter,
              walletId: e.target.value ? Number(e.target.value) : undefined,
            })
          }
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
        >
          <option value="">{t('common.all')} ({t('nav.wallets')})</option>
          {wallets.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name} ({w.base_currency})
            </option>
          ))}
        </select>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>{t('dashboard.netWorth')}</span>
            <WalletIcon className="h-4 w-4 text-brand-600" />
          </div>
          <div className="mt-2 truncate text-lg font-bold text-slate-900">
            {fmt(summary.net_worth_base)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>{t('dashboard.monthlyIncome')}</span>
            <TrendingUp className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 truncate text-lg font-bold text-emerald-600">
            {fmt(summary.monthly_income_base)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>{t('dashboard.monthlyExpense')}</span>
            <TrendingDown className="h-4 w-4 text-rose-600" />
          </div>
          <div className="mt-2 truncate text-lg font-bold text-rose-600">
            {fmt(summary.monthly_expense_base)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>{t('dashboard.monthlySavings')}</span>
            <PiggyBank className="h-4 w-4 text-brand-600" />
          </div>
          <div className="mt-2 truncate text-lg font-bold text-slate-900">
            {fmt(summary.monthly_savings_base)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>{t('dashboard.receivables')}</span>
            <ArrowDownLeft className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 truncate text-lg font-bold text-emerald-700">
            {fmt(summary.total_receivables_base)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>{t('dashboard.payables')}</span>
            <ArrowUpRight className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 truncate text-lg font-bold text-amber-700">
            {fmt(summary.total_payables_base)}
          </div>
        </div>
      </div>

      {/* Charts Row 1: Trend + Category Donut */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
          <h3 className="mb-4 text-sm font-semibold text-slate-800">{t('dashboard.incomeVsExpense')}</h3>
          <div className="h-64">
            {trendData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                {t('common.noData')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trendData}>
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip
                    formatter={(val: number, name: string) => [fmt(val), name]}
                    labelFormatter={(lbl) => `Period: ${lbl}`}
                  />
                  <Bar
                    dataKey="income"
                    name={t('dashboard.monthlyIncome')}
                    fill="#10b981"
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="expense"
                    name={t('dashboard.monthlyExpense')}
                    fill="#ef4444"
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="savings"
                    name={t('dashboard.monthlySavings')}
                    fill="#337dff"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">{t('dashboard.expenseByCategory')}</h3>
            <span className="text-[11px] text-slate-400">{t('dashboard.clickSliceToFilter')}</span>
          </div>
          <div className="h-64">
            {pieData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                {t('common.noData')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={80}
                    onClick={(entry: { category_id?: number | null }) => {
                      if (entry && entry.category_id !== undefined) {
                        onSelectCategory(entry.category_id);
                      }
                    }}
                    className="cursor-pointer"
                  >
                    {pieData.map((_, i) => (
                      <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(val: number) => fmt(val)} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Charts Row 2: Top 5 Merchants + Daily Cashflow Sparkline */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-3 text-sm font-semibold text-slate-800">{t('dashboard.topMerchants')}</h3>
          {summary.top_merchants.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-400">{t('common.noData')}</div>
          ) : (
            <div className="space-y-2.5">
              {summary.top_merchants.map((m, i) => (
                <div
                  key={`${m.entity_id ?? 'none'}-${i}`}
                  className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm"
                >
                  <span className="truncate font-medium text-slate-700">{m.name}</span>
                  <span className="shrink-0 font-semibold text-rose-600">{fmt(m.total_base)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
          <h3 className="mb-3 text-sm font-semibold text-slate-800">{t('dashboard.dailyCashflow')}</h3>
          <div className="h-48">
            {summary.daily_cashflow.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                {t('common.noData')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={summary.daily_cashflow}>
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(val: number) => fmt(val)} />
                  <Area
                    type="monotone"
                    dataKey="net"
                    stroke="#337dff"
                    fill="#dbeafe"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Monthly Category Budgets Widget */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-brand-600" />
            <h3 className="text-sm font-semibold text-slate-800">{t('dashboard.monthlyBudgets')}</h3>
          </div>
          <form onSubmit={handleSaveBudget} className="flex flex-wrap items-center gap-2">
            <select
              value={budgetCatId}
              onChange={(e) => setBudgetCatId(e.target.value ? Number(e.target.value) : '')}
              className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">{t('dashboard.selectCategory')}</option>
              {expenseCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {settings.ui_language === 'fa'
                    ? c.name_fa
                    : settings.ui_language === 'tr'
                    ? c.name_tr
                    : c.name_en}
                </option>
              ))}
            </select>
            <input
              type="number"
              step="any"
              min="0"
              value={budgetValue}
              onChange={(e) => setBudgetValue(e.target.value)}
              placeholder={`${t('dashboard.targetBudget')} (${summary.base_currency})`}
              className="w-32 rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
            />
            <button
              type="submit"
              className="rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
            >
              {t('dashboard.setBudget')}
            </button>
          </form>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {summary.category_breakdown
            .filter((c) => (c.monthly_budget ?? 0) > 0 || c.total_base > 0)
            .slice(0, 6)
            .map((c, idx) => {
              const label =
                settings.ui_language === 'fa'
                  ? c.name_fa
                  : settings.ui_language === 'tr'
                  ? c.name_tr
                  : c.name_en;
              const budget = c.monthly_budget ?? 0;
              const pct = budget > 0 ? Math.round((c.total_base / budget) * 100) : 0;
              const barColor =
                pct > 100 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500';

              return (
                <div
                  key={`${c.category_id ?? 'uncat'}-${idx}`}
                  onClick={() => c.category_id !== null && onSelectCategory(c.category_id)}
                  className="cursor-pointer rounded-xl border border-slate-100 bg-slate-50 p-3 transition hover:border-brand-200"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="truncate font-semibold text-slate-800">{label}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-slate-700">
                      {budget > 0 ? `${pct}%` : fmt(c.total_base)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-slate-500">
                    <span>{t('dashboard.spent')}: {fmt(c.total_base)}</span>
                    {budget > 0 && <span>{t('dashboard.goal')}: {fmt(budget)}</span>}
                  </div>
                  {budget > 0 && (
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={`h-full rounded-full ${barColor}`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      </div>

      {/* Wallets + Recent Transactions */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-3 text-sm font-semibold text-slate-800">{t('dashboard.walletBalances')}</h3>
          <div className="space-y-2.5">
            {summary.wallets.map((w) => (
              <div key={w.id} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5">
                <div className="min-w-0 pe-2">
                  <div className="truncate text-sm font-medium text-slate-800">{w.name}</div>
                  <div className="text-xs text-slate-500">{t(`wallets.types.${w.type}`)}</div>
                </div>
                <div className="shrink-0 text-end">
                  {w.base_currency === 'MULTI' && w.sub_balances ? (
                    <>
                      <div className="text-xs font-semibold text-slate-900">
                        {Object.entries(w.sub_balances)
                          .map(([curr, bal]) => formatMoney(bal, curr, settings.ui_language))
                          .join(' • ') || fmt(0)}
                      </div>
                      <div className="text-xs text-slate-500">≈ {fmt(w.base_currency_balance)}</div>
                    </>
                  ) : (
                    <>
                      <div className="text-sm font-semibold text-slate-900">
                        {formatMoney(w.current_balance, w.base_currency, settings.ui_language)}
                      </div>
                      {w.base_currency !== summary.base_currency && (
                        <div className="text-xs text-slate-500">≈ {fmt(w.base_currency_balance)}</div>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">{t('dashboard.recentTransactions')}</h3>
            <button
              onClick={onNewTx}
              className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
            >
              + {t('tx.newTransaction')}
            </button>
          </div>
          {recentTx.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">{t('common.noData')}</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentTx.slice(0, 8).map((tx) => (
                <div key={tx.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-800">
                      {t(`tx.types.${tx.tx_type}`)}
                      {tx.notes ? ` — ${tx.notes}` : ''}
                    </div>
                    <div className="text-xs text-slate-500">
                      {formatDisplayDate(tx.tx_date, settings.calendar_system, settings.ui_language)}
                    </div>
                  </div>
                  <div
                    className={`shrink-0 font-semibold ${
                      tx.tx_type === 'INCOME' || tx.tx_type === 'EXPENSE_REFUND'
                        ? 'text-emerald-600'
                        : tx.tx_type === 'EXPENSE'
                        ? 'text-rose-600'
                        : 'text-slate-700'
                    }`}
                  >
                    {formatMoney(tx.original_amount, tx.original_currency, settings.ui_language)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
