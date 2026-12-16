import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2, RefreshCw } from 'lucide-react';
import { SUPPORTED_CURRENCIES, formatMoney } from '../../shared/currencies';
import { formatDisplayDate } from '../../shared/calendar';
import type {
  AppSettings,
  BillingCycle,
  RecurringSubscription,
  WalletWithBalance,
} from '../../shared/types';
import { SmartDatePicker } from '../components/SmartDatePicker';

interface RecurringPageProps {
  subscriptions: RecurringSubscription[];
  wallets: WalletWithBalance[];
  settings: AppSettings;
  onRefresh: () => void;
}

export const RecurringPage: React.FC<RecurringPageProps> = ({
  subscriptions,
  wallets,
  settings,
  onRefresh,
}) => {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [walletId, setWalletId] = useState<number>(wallets[0]?.id ?? 1);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(settings.base_currency);
  const [cycle, setCycle] = useState<BillingCycle>('MONTHLY');
  const [nextDate, setNextDate] = useState(new Date().toISOString().slice(0, 10));
  const [autoLog, setAutoLog] = useState(true);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !amount) return;
    await window.jibamApi.recurring.create({
      name: name.trim(),
      wallet_id: walletId,
      amount: Number(amount),
      currency,
      billing_cycle: cycle,
      next_renewal_date: nextDate,
      auto_log: autoLog ? 1 : 0,
    });
    setName('');
    setAmount('');
    onRefresh();
  };

  const handleProcessDue = async () => {
    await window.jibamApi.recurring.processDue();
    onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">{t('recurring.title')}</h2>
        <button
          onClick={handleProcessDue}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" />
          {t('recurring.processDue')}
        </button>
      </div>

      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('recurring.name')}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('recurring.name')}
              required
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('tx.sourceWallet')}
            </label>
            <select
              value={walletId}
              onChange={(e) => setWalletId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('common.amount')}
            </label>
            <div className="flex gap-1.5">
              <input
                type="number"
                step="any"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                required
                className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-20 shrink-0 rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('recurring.cycle')}
            </label>
            <select
              value={cycle}
              onChange={(e) => setCycle(e.target.value as BillingCycle)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="MONTHLY">{t('recurring.MONTHLY')}</option>
              <option value="YEARLY">{t('recurring.YEARLY')}</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('recurring.nextDate')}
            </label>
            <SmartDatePicker
              value={nextDate}
              onChange={setNextDate}
              calendarSystem={settings.calendar_system}
              uiLanguage={settings.ui_language}
              className="w-full"
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={autoLog}
              onChange={(e) => setAutoLog(e.target.checked)}
            />
            <span>{t('recurring.autoLog')}</span>
          </label>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            <Plus className="h-4 w-4" />
            {t('recurring.add')}
          </button>
        </div>
      </form>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-start text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 text-start">{t('recurring.name')}</th>
                <th className="px-4 py-3 text-start">{t('recurring.cycle')}</th>
                <th className="px-4 py-3 text-start">{t('recurring.nextDate')}</th>
                <th className="px-4 py-3 text-end">{t('common.amount')}</th>
                <th className="px-4 py-3 text-end">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {subscriptions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    {t('common.noData')}
                  </td>
                </tr>
              ) : (
                subscriptions.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-slate-800">{s.name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{t(`recurring.${s.billing_cycle}`)}</td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {formatDisplayDate(s.next_renewal_date, settings.calendar_system, settings.ui_language)}
                    </td>
                    <td className="px-4 py-2.5 text-end font-semibold text-slate-900">
                      {formatMoney(s.amount, s.currency, settings.ui_language)}
                    </td>
                    <td className="px-4 py-2.5 text-end">
                      <button
                        onClick={async () => {
                          await window.jibamApi.recurring.delete(s.id);
                          onRefresh();
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
