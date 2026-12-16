import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Plus,
  Archive,
  RotateCcw,
  Scale,
  Trash2,
  X,
  ArrowLeftRight,
  CreditCard,
  Landmark,
  Shield,
  Banknote,
  Eye,
  EyeOff,
  Pencil,
  Search,
} from 'lucide-react';
import { SUPPORTED_CURRENCIES, formatMoney } from '../../shared/currencies';
import type { AppSettings, TxType, WalletType, WalletWithBalance } from '../../shared/types';

interface WalletsPageProps {
  wallets: WalletWithBalance[];
  settings: AppSettings;
  onRefresh: () => void;
  onQuickTx: (walletId: number, txType: TxType) => void;
}

const WALLET_TYPES: WalletType[] = [
  'CHECKING',
  'CREDIT_CARD',
  'PHYSICAL_CASH',
  'MULTI_CURRENCY_SAFE',
  'DIGITAL_WALLET',
  'TRANSIT',
];

export const WalletsPage: React.FC<WalletsPageProps> = ({
  wallets,
  settings,
  onRefresh,
  onQuickTx,
}) => {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [type, setType] = useState<WalletType>('CHECKING');
  const [currency, setCurrency] = useState(settings.base_currency);
  const [initialBalance, setInitialBalance] = useState('0');
  const [creditLimit, setCreditLimit] = useState('0');
  const [reconcileTarget, setReconcileTarget] = useState<WalletWithBalance | null>(null);
  const [actualBalance, setActualBalance] = useState('');
  const [reconcileNotes, setReconcileNotes] = useState('Manual balance reconciliation');
  const [notice, setNotice] = useState<string | null>(null);

  // Filter & archive visibility state
  const [showArchived, setShowArchived] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('');

  // Edit Wallet modal state
  const [editTarget, setEditTarget] = useState<WalletWithBalance | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<WalletType>('CHECKING');
  const [editCurrency, setEditCurrency] = useState(settings.base_currency);
  const [editInitialBalance, setEditInitialBalance] = useState('0');
  const [editCreditLimit, setEditCreditLimit] = useState('0');

  const archivedCount = useMemo(
    () => wallets.filter((w) => w.is_archived).length,
    [wallets]
  );

  const activeSummary = useMemo(() => {
    const active = wallets.filter((w) => !w.is_archived);
    const totalBase = active.reduce((sum, w) => sum + (w.base_currency_balance || 0), 0);
    const totalCardDebt = active
      .filter((w) => w.type === 'CREDIT_CARD' && w.base_currency_balance < 0)
      .reduce((sum, w) => sum + Math.abs(w.base_currency_balance), 0);
    return { count: active.length, totalBase, totalCardDebt };
  }, [wallets]);

  const visibleWallets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return wallets.filter((w) => {
      if (!showArchived && w.is_archived) return false;
      if (typeFilter && w.type !== typeFilter) return false;
      if (q && !w.name.toLowerCase().includes(q) && !w.base_currency.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [wallets, showArchived, typeFilter, searchQuery]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await window.jibamApi.wallets.create({
      name: name.trim(),
      type,
      base_currency: currency,
      initial_balance: Number(initialBalance) || 0,
      credit_limit: type === 'CREDIT_CARD' ? Number(creditLimit) || 0 : 0,
    });
    setName('');
    setInitialBalance('0');
    setCreditLimit('0');
    onRefresh();
  };

  const toggleArchive = async (w: WalletWithBalance) => {
    await window.jibamApi.wallets.update(w.id, { is_archived: w.is_archived ? 0 : 1 });
    onRefresh();
  };

  const handleDelete = async (w: WalletWithBalance) => {
    const res = await window.jibamApi.wallets.delete(w.id);
    if (!res.deleted) {
      setNotice(res.reason || 'Cannot delete wallet with existing transactions.');
    } else {
      setNotice(null);
      onRefresh();
    }
  };

  const openEditWallet = (w: WalletWithBalance) => {
    setEditTarget(w);
    setEditName(w.name);
    setEditType(w.type);
    setEditCurrency(w.base_currency);
    setEditInitialBalance(String(w.initial_balance ?? 0));
    setEditCreditLimit(String(w.credit_limit ?? 0));
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !editName.trim()) return;
    try {
      await window.jibamApi.wallets.update(editTarget.id, {
        name: editName.trim(),
        type: editType,
        base_currency: editCurrency,
        initial_balance: Number(editInitialBalance) || 0,
        credit_limit: editType === 'CREDIT_CARD' ? Number(editCreditLimit) || 0 : 0,
      });
      setEditTarget(null);
      onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleEditLimit = (w: WalletWithBalance) => {
    openEditWallet(w);
  };

  const openReconcile = (w: WalletWithBalance) => {
    setReconcileTarget(w);
    setActualBalance(String(Number(w.current_balance.toFixed(2))));
    setReconcileNotes('Manual balance reconciliation');
  };

  const handleReconcileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reconcileTarget) return;
    const val = Number(actualBalance);
    if (!Number.isFinite(val)) return;
    try {
      await window.jibamApi.wallets.reconcile(reconcileTarget.id, val, reconcileNotes);
      setReconcileTarget(null);
      onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const getWalletIcon = (wt: WalletType) => {
    switch (wt) {
      case 'CREDIT_CARD':
        return <CreditCard className="h-4 w-4 text-rose-500" />;
      case 'MULTI_CURRENCY_SAFE':
        return <Shield className="h-4 w-4 text-emerald-600" />;
      case 'PHYSICAL_CASH':
        return <Banknote className="h-4 w-4 text-amber-600" />;
      default:
        return <Landmark className="h-4 w-4 text-brand-600" />;
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div className="flex items-center justify-between rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="text-amber-600 hover:text-amber-800">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-6"
      >
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('wallets.name')}
          required
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm lg:col-span-2"
        />
        <select
          value={type}
          onChange={(e) => setType(e.target.value as WalletType)}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          {WALLET_TYPES.map((wt) => (
            <option key={wt} value={wt}>
              {t(`wallets.types.${wt}`)}
            </option>
          ))}
        </select>
        <div className="flex gap-2">
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            className="w-24 shrink-0 rounded-xl border border-slate-300 bg-white px-2 py-2 text-sm"
          >
            <option value="MULTI">MULTI</option>
            {SUPPORTED_CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </select>
          <input
            type="number"
            step="any"
            value={initialBalance}
            onChange={(e) => setInitialBalance(e.target.value)}
            placeholder={t('wallets.initialBalance')}
            className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        {type === 'CREDIT_CARD' ? (
          <input
            type="number"
            step="any"
            value={creditLimit}
            onChange={(e) => setCreditLimit(e.target.value)}
            placeholder={t('wallets.creditLimit')}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        ) : (
          <div className="hidden lg:block" />
        )}
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          <Plus className="h-4 w-4" />
          {t('wallets.addWallet')}
        </button>
      </form>

      {/* Summary KPI Bar + Filter / Archive Toggle Toolbar */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">{t('wallets.activeWallets')}</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-slate-900">
            {activeSummary.count}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">{t('wallets.totalBalance')}</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-slate-900">
            {formatMoney(activeSummary.totalBase, settings.base_currency, settings.ui_language)}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">{t('wallets.totalDebt')}</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-rose-600">
            {formatMoney(activeSummary.totalCardDebt, settings.base_currency, settings.ui_language)}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('wallets.searchPlaceholder')}
              className="w-48 rounded-xl border border-slate-300 py-1.5 pe-3 ps-9 text-sm sm:w-56"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">{t('wallets.allTypes')}</option>
            {WALLET_TYPES.map((wt) => (
              <option key={wt} value={wt}>
                {t(`wallets.types.${wt}`)}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setShowArchived((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
            showArchived
              ? 'border-brand-300 bg-brand-50 text-brand-700'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          {showArchived ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          <span>
            {showArchived ? t('wallets.hideArchived') : t('wallets.showArchived')} ({archivedCount})
          </span>
        </button>
      </div>

      {visibleWallets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          {t('wallets.noWalletsMatch')}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visibleWallets.map((w) => {
          const isCC = w.type === 'CREDIT_CARD';
          const debt = isCC && w.current_balance < 0 ? Math.abs(w.current_balance) : 0;
          const limit = w.credit_limit ?? 0;
          const pct = limit > 0 ? Math.min(100, Math.round((debt / limit) * 100)) : 0;

          return (
            <div
              key={w.id}
              className={`flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-sm transition hover:shadow-md ${
                w.is_archived ? 'border-slate-200 opacity-60' : 'border-slate-200'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-50 ring-1 ring-slate-200">
                      {getWalletIcon(w.type)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-base font-semibold text-slate-900">
                          {w.name}
                        </span>
                        {w.is_archived ? (
                          <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            {t('wallets.archivedBadge')}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-xs text-slate-500">
                        {t(`wallets.types.${w.type}`)} • {w.base_currency}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditWallet(w)}
                      title={t('wallets.editWallet')}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleArchive(w)}
                      title={w.is_archived ? t('wallets.unarchive') : t('wallets.archive')}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      {w.is_archived ? (
                        <RotateCcw className="h-4 w-4" />
                      ) : (
                        <Archive className="h-4 w-4" />
                      )}
                    </button>
                    <button
                      onClick={() => handleDelete(w)}
                      title={t('wallets.deleteEmpty')}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-4">
                  <div className="text-xs text-slate-500">{t('wallets.currentBalance')}</div>
                  {w.base_currency === 'MULTI' && w.sub_balances ? (
                    <>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {Object.entries(w.sub_balances).length === 0 ? (
                          <span className="text-lg font-bold tabular-nums text-slate-900">
                            {formatMoney(0, settings.base_currency, settings.ui_language)}
                          </span>
                        ) : (
                          Object.entries(w.sub_balances).map(([curr, bal]) => (
                            <span
                              key={curr}
                              className="rounded-xl bg-slate-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-slate-800"
                            >
                              {formatMoney(bal, curr, settings.ui_language)}
                            </span>
                          ))
                        )}
                      </div>
                      <div className="mt-1.5 text-xs tabular-nums text-slate-500">
                        ≈{' '}
                        {formatMoney(
                          w.base_currency_balance,
                          settings.base_currency,
                          settings.ui_language
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-2xl font-bold tabular-nums text-slate-900">
                        {formatMoney(w.current_balance, w.base_currency, settings.ui_language)}
                      </div>
                      {w.base_currency !== settings.base_currency && (
                        <div className="mt-0.5 text-xs tabular-nums text-slate-500">
                          ≈{' '}
                          {formatMoney(
                            w.base_currency_balance,
                            settings.base_currency,
                            settings.ui_language
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Credit Card Utilization Progress Bar */}
                {isCC && (
                  <div className="mt-4 rounded-xl bg-slate-50 p-3">
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="text-slate-600">
                        {limit > 0
                          ? `${t('wallets.debt')}: ${formatMoney(debt, w.base_currency, settings.ui_language)} / ${formatMoney(limit, w.base_currency, settings.ui_language)}`
                          : t('wallets.noCreditLimit')}
                      </span>
                      <button
                        onClick={() => void handleEditLimit(w)}
                        className="font-semibold text-brand-600 hover:underline"
                      >
                        {limit > 0 ? `${pct}%` : t('wallets.setLimit')}
                      </button>
                    </div>
                    {limit > 0 && (
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className={`h-full rounded-full transition-all ${
                            pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-500' : 'bg-emerald-500'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                <button
                  onClick={() => onQuickTx(w.id, 'EXPENSE')}
                  className="inline-flex items-center gap-1 rounded-xl bg-brand-50 px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t('wallets.quickTx')}
                </button>
                <button
                  onClick={() => onQuickTx(w.id, 'TRANSFER')}
                  className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  {t('wallets.quickTransfer')}
                </button>
                <button
                  onClick={() => openReconcile(w)}
                  className="ms-auto inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Scale className="h-3.5 w-3.5 text-brand-600" />
                  {t('wallets.reconcile')}
                </button>
              </div>
            </div>
          );
        })}
        </div>
      )}

      {/* Edit Wallet Modal */}
      {editTarget && (
        <div
          onClick={() => setEditTarget(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleEditSubmit}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {t('wallets.editWallet')}: {editTarget.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('wallets.name')}
              </label>
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('wallets.type')}
                </label>
                <select
                  value={editType}
                  onChange={(e) => setEditType(e.target.value as WalletType)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {WALLET_TYPES.map((wt) => (
                    <option key={wt} value={wt}>
                      {t(`wallets.types.${wt}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('wallets.currency')}
                </label>
                <select
                  value={editCurrency}
                  onChange={(e) => setEditCurrency(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                  <option value="MULTI">MULTI</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('wallets.initialBalance')}
                </label>
                <input
                  type="number"
                  step="any"
                  value={editInitialBalance}
                  onChange={(e) => setEditInitialBalance(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </div>
              {editType === 'CREDIT_CARD' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('wallets.creditLimit')}
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={editCreditLimit}
                    onChange={(e) => setEditCreditLimit(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
              >
                {t('common.save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reconcile Balance Modal */}
      {reconcileTarget && (
        <div
          onClick={() => setReconcileTarget(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleReconcileSubmit}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {t('wallets.reconcileTitle')}: {reconcileTarget.name}
              </h3>
              <button
                type="button"
                onClick={() => setReconcileTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
              {t('wallets.computedBalance')}:{' '}
              <span className="font-semibold tabular-nums text-slate-900">
                {formatMoney(
                  reconcileTarget.current_balance,
                  reconcileTarget.base_currency === 'MULTI'
                    ? settings.base_currency
                    : reconcileTarget.base_currency,
                  settings.ui_language
                )}
              </span>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('wallets.actualBalance')} (
                {reconcileTarget.base_currency === 'MULTI'
                  ? settings.base_currency
                  : reconcileTarget.base_currency}
                )
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  step="any"
                  required
                  value={actualBalance}
                  onChange={(e) => setActualBalance(e.target.value)}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => setActualBalance('0')}
                  className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {t('wallets.zeroOut')}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('common.notes')}
              </label>
              <input
                type="text"
                value={reconcileNotes}
                onChange={(e) => setReconcileNotes(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReconcileTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
              >
                {t('wallets.applyAdjustment')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
