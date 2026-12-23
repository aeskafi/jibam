import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Wifi, WifiOff, Users, Plus, Check } from 'lucide-react';
import { SUPPORTED_CURRENCIES } from '../../shared/currencies';
import type {
  AppSettings,
  Category,
  Entity,
  EntityType,
  FlowType,
  FxSource,
  Transaction,
  TransactionInput,
  TxType,
  WalletType,
  WalletWithBalance,
} from '../../shared/types';
import { SmartDatePicker } from './SmartDatePicker';

interface TransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
  settings: AppSettings;
  wallets: WalletWithBalance[];
  categories: Category[];
  entities: Entity[];
  editingTx?: Transaction | null;
  duplicateTx?: Transaction | null;
  initialPreset?: { txType?: TxType; sourceWalletId?: number } | null;
}

type SegmentMode = 'EXPENSE' | 'INCOME' | 'TRANSFER_FX';

export const TransactionModal: React.FC<TransactionModalProps> = ({
  isOpen,
  onClose,
  onSaved,
  settings,
  wallets,
  categories,
  entities,
  editingTx,
  duplicateTx,
  initialPreset,
}) => {
  const { t } = useTranslation();

  const [mode, setMode] = useState<SegmentMode>('EXPENSE');
  const [txDate, setTxDate] = useState(new Date().toISOString().slice(0, 10));
  const [txType, setTxType] = useState<TxType>('EXPENSE');
  const [sourceWalletId, setSourceWalletId] = useState<number>(wallets[0]?.id ?? 1);
  const [targetWalletId, setTargetWalletId] = useState<number | ''>('');
  const [entityId, setEntityId] = useState<number | ''>('');
  const [categoryId, setCategoryId] = useState<number | ''>('');
  const [originalAmount, setOriginalAmount] = useState<string>('');
  const [originalCurrency, setOriginalCurrency] = useState<string>(settings.base_currency);
  const [targetAmount, setTargetAmount] = useState<string>('');
  const [fxRate, setFxRate] = useState<string>('1');
  const [fxSource, setFxSource] = useState<FxSource>('MANUAL');
  const [isOfflineFx, setIsOfflineFx] = useState(false);
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitMode, setSplitMode] = useState<'HALF' | 'THIRD' | 'EQUAL' | 'CUSTOM'>('EQUAL');
  const [splitEntries, setSplitEntries] = useState<Array<{ person_id: number; amount: string }>>(
    []
  );
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Inline quick-add state for dropdowns (+ buttons)
  const [quickAddTarget, setQuickAddTarget] = useState<null | 'WALLET' | 'ENTITY' | 'CATEGORY' | 'SPLIT_PERSON'>(null);
  const [quickName, setQuickName] = useState('');
  const [quickEntityType, setQuickEntityType] = useState<EntityType>('MERCHANT');
  const [quickWalletType, setQuickWalletType] = useState<WalletType>('CHECKING');
  const [quickWalletCurrency, setQuickWalletCurrency] = useState(settings.base_currency);
  const [quickFlowType, setQuickFlowType] = useState<FlowType>('EXPENSE');
  const [quickCreating, setQuickCreating] = useState(false);
  const [extraEntities, setExtraEntities] = useState<Entity[]>([]);
  const [extraCategories, setExtraCategories] = useState<Category[]>([]);
  const [extraWallets, setExtraWallets] = useState<WalletWithBalance[]>([]);

  const allWallets = React.useMemo(() => {
    const ids = new Set(wallets.map((w) => w.id));
    return [...wallets, ...extraWallets.filter((w) => !ids.has(w.id))];
  }, [wallets, extraWallets]);

  const allCategories = React.useMemo(() => {
    const ids = new Set(categories.map((c) => c.id));
    return [...categories, ...extraCategories.filter((c) => !ids.has(c.id))];
  }, [categories, extraCategories]);

  const allEntities = React.useMemo(() => {
    const ids = new Set(entities.map((e) => e.id));
    return [...entities, ...extraEntities.filter((e) => !ids.has(e.id))];
  }, [entities, extraEntities]);

  const openQuickAdd = (target: 'WALLET' | 'ENTITY' | 'CATEGORY' | 'SPLIT_PERSON') => {
    setQuickAddTarget((prev) => (prev === target ? null : target));
    setQuickName('');
    setQuickEntityType(
      target === 'SPLIT_PERSON' || txType === 'EXPENSE_BY_PERSON' || txType === 'RECEIVABLE' || txType === 'DEBT_SETTLEMENT'
        ? 'PERSON'
        : 'MERCHANT'
    );
    setQuickFlowType(mode === 'INCOME' ? 'INCOME' : 'EXPENSE');
    setQuickWalletType('CHECKING');
    setQuickWalletCurrency(settings.base_currency);
  };

  const handleQuickCreate = async () => {
    const trimmed = quickName.trim();
    if (!trimmed || !quickAddTarget) return;
    setQuickCreating(true);
    setErrorMsg(null);
    try {
      if (quickAddTarget === 'ENTITY' || quickAddTarget === 'SPLIT_PERSON') {
        const created = await window.jibamApi.entities.create({
          name: trimmed,
          entity_type: quickAddTarget === 'SPLIT_PERSON' ? 'PERSON' : quickEntityType,
        });
        setExtraEntities((prev) => [...prev, created]);
        if (quickAddTarget === 'SPLIT_PERSON') {
          setSplitEnabled(true);
          setSplitEntries((prev) => [...prev, { person_id: created.id, amount: '' }]);
        } else {
          setEntityId(created.id);
        }
      } else if (quickAddTarget === 'CATEGORY') {
        const created = await window.jibamApi.categories.create({
          name_en: trimmed,
          name_fa: trimmed,
          name_tr: trimmed,
          parent_id: null,
          flow_type: quickFlowType,
          monthly_budget: 0,
        });
        setExtraCategories((prev) => [...prev, created]);
        setCategoryId(created.id);
      } else if (quickAddTarget === 'WALLET') {
        const created = await window.jibamApi.wallets.create({
          name: trimmed,
          type: quickWalletType,
          base_currency: quickWalletCurrency,
          initial_balance: 0,
          credit_limit: 0,
        });
        setExtraWallets((prev) => [
          ...prev,
          { ...created, current_balance: created.initial_balance, base_currency_balance: created.initial_balance },
        ]);
        setSourceWalletId(created.id);
        if (!editingTx && created.base_currency !== 'MULTI') {
          setOriginalCurrency(created.base_currency);
        }
      }
      setQuickAddTarget(null);
      setQuickName('');
      onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setQuickCreating(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const seedTx = editingTx ?? duplicateTx;
    if (seedTx) {
      const m: SegmentMode =
        seedTx.tx_type === 'TRANSFER' || seedTx.tx_type === 'EXCHANGE'
          ? 'TRANSFER_FX'
          : seedTx.tx_type === 'INCOME' || seedTx.tx_type === 'EXPENSE_REFUND'
          ? 'INCOME'
          : 'EXPENSE';
      setMode(m);
      setTxDate(editingTx ? editingTx.tx_date : new Date().toISOString().slice(0, 10));
      setTxType(seedTx.tx_type);
      setSourceWalletId(seedTx.source_wallet_id);
      setTargetWalletId(seedTx.target_wallet_id ?? '');
      setEntityId(seedTx.entity_id ?? '');
      setCategoryId(seedTx.category_id ?? '');
      setOriginalAmount(String(seedTx.original_amount));
      setOriginalCurrency(seedTx.original_currency);
      setTargetAmount(seedTx.target_amount != null ? String(seedTx.target_amount) : '');
      setFxRate(String(seedTx.fx_rate_used));
      setFxSource(seedTx.fx_source);
      setSplitEnabled(Boolean(seedTx.split_person_id));
      setSplitMode('CUSTOM');
      setSplitEntries(
        seedTx.split_person_id
          ? [{ person_id: seedTx.split_person_id, amount: String(seedTx.split_amount ?? 0) }]
          : []
      );
      setNotes(seedTx.notes);
    } else {
      const presetWallet =
        wallets.find((w) => w.id === initialPreset?.sourceWalletId) ?? wallets[0];
      const presetType = initialPreset?.txType ?? 'EXPENSE';
      const m: SegmentMode =
        presetType === 'TRANSFER' || presetType === 'EXCHANGE'
          ? 'TRANSFER_FX'
          : presetType === 'INCOME'
          ? 'INCOME'
          : 'EXPENSE';
      setMode(m);
      setTxDate(new Date().toISOString().slice(0, 10));
      setTxType(presetType);
      setSourceWalletId(presetWallet?.id ?? 1);
      setTargetWalletId(wallets.find((w) => w.id !== presetWallet?.id)?.id ?? '');
      setEntityId('');
      setCategoryId('');
      setOriginalAmount('');
      setOriginalCurrency(
        presetWallet?.base_currency && presetWallet.base_currency !== 'MULTI'
          ? presetWallet.base_currency
          : settings.base_currency
      );
      setTargetAmount('');
      setFxRate('1');
      setFxSource('MANUAL');
      setSplitEnabled(false);
      setSplitMode('EQUAL');
      setSplitEntries([]);
      setNotes('');
    }
  }, [isOpen, editingTx, duplicateTx, initialPreset, wallets, settings.base_currency]);

  const targetWallet = wallets.find((w) => w.id === Number(targetWalletId));

  // Auto-fetch live/cached FX rate when currency != base_currency (or Transfer/FX between different currencies)
  useEffect(() => {
    if (!isOpen) return;
    const destCurrency =
      mode === 'TRANSFER_FX' && targetWallet && targetWallet.base_currency !== 'MULTI'
        ? targetWallet.base_currency
        : settings.base_currency;

    if (originalCurrency === destCurrency) {
      setFxRate('1');
      setFxSource('MANUAL');
      setIsOfflineFx(false);
      if (mode === 'TRANSFER_FX' && originalAmount) {
        setTargetAmount(originalAmount);
      }
      return;
    }

    let cancelled = false;
    window.jibamApi.fx.getRate(originalCurrency, destCurrency).then((res) => {
      if (cancelled) return;
      const rateStr = String(Number(res.rate.toFixed(6)));
      setFxRate(rateStr);
      setFxSource(res.source);
      setIsOfflineFx(res.is_offline_fallback);
      if (mode === 'TRANSFER_FX' && originalAmount) {
        setTargetAmount(String(Number(((Number(originalAmount) || 0) * res.rate).toFixed(2))));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, mode, originalCurrency, targetWallet?.base_currency, settings.base_currency]);

  if (!isOpen) return null;

  const numAmount = Number(originalAmount) || 0;
  const numRate = Number(fxRate) || 1;
  const baseAmount = numAmount * numRate;
  const people = allEntities.filter((e) => e.entity_type === 'PERSON');

  const handleModeSwitch = (nextMode: SegmentMode) => {
    setMode(nextMode);
    if (nextMode === 'EXPENSE') {
      setTxType('EXPENSE');
    } else if (nextMode === 'INCOME') {
      setTxType('INCOME');
    } else {
      const src = wallets.find((w) => w.id === sourceWalletId);
      const tgt = wallets.find((w) => w.id === Number(targetWalletId));
      setTxType(
        src && tgt && src.base_currency !== tgt.base_currency ? 'EXCHANGE' : 'TRANSFER'
      );
    }
  };

  const getCategoryLabel = (c: Category) =>
    settings.ui_language === 'fa'
      ? c.name_fa
      : settings.ui_language === 'tr'
      ? c.name_tr
      : c.name_en;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (numAmount <= 0) {
      setErrorMsg('Amount must be greater than zero.');
      return;
    }
    setErrorMsg(null);
    setSaving(true);
    try {
      const isTransferOrExchange = mode === 'TRANSFER_FX';
      const resolvedTxType: TxType = isTransferOrExchange
        ? targetWallet && targetWallet.base_currency !== originalCurrency
          ? 'EXCHANGE'
          : 'TRANSFER'
        : txType;

      const parsedTargetAmount = isTransferOrExchange
        ? Number(targetAmount) || numAmount * numRate
        : null;

      const activeSplits =
        mode === 'EXPENSE' && (splitEnabled || resolvedTxType === 'EXPENSE_BY_PERSON')
          ? splitEntries
              .map((se) => ({
                person_id: se.person_id,
                amount:
                  resolvedTxType === 'EXPENSE_BY_PERSON'
                    ? numAmount
                    : Number(se.amount) || 0,
              }))
              .filter((se) => se.person_id > 0 && se.amount > 0)
          : [];

      const primarySplit = activeSplits[0];
      const extraSplits = activeSplits.slice(1);

      const payload: TransactionInput = {
        tx_date: txDate,
        tx_type: resolvedTxType,
        source_wallet_id: Number(sourceWalletId),
        target_wallet_id: isTransferOrExchange && targetWalletId ? Number(targetWalletId) : null,
        entity_id: !isTransferOrExchange && entityId ? Number(entityId) : null,
        category_id: !isTransferOrExchange && categoryId ? Number(categoryId) : null,
        original_amount: numAmount,
        original_currency: originalCurrency,
        target_amount: parsedTargetAmount,
        target_currency: isTransferOrExchange && targetWallet ? targetWallet.base_currency : null,
        base_amount:
          originalCurrency === settings.base_currency
            ? numAmount
            : isTransferOrExchange && targetWallet?.base_currency === settings.base_currency
            ? parsedTargetAmount ?? baseAmount
            : baseAmount,
        fx_rate_used: numRate,
        fx_source: fxSource,
        split_person_id: primarySplit ? primarySplit.person_id : null,
        split_amount:
          resolvedTxType === 'EXPENSE_BY_PERSON'
            ? 0
            : primarySplit
            ? primarySplit.amount
            : 0,
        extra_splits: resolvedTxType === 'EXPENSE_BY_PERSON' ? [] : extraSplits,
        settlement_status:
          activeSplits.length > 0 && resolvedTxType !== 'EXPENSE_BY_PERSON'
            ? 'OPEN'
            : 'SETTLED',
        notes,
      };

      if (fxSource === 'MANUAL' && originalCurrency !== settings.base_currency && numRate > 0) {
        await window.jibamApi.fx.setManualRate(originalCurrency, settings.base_currency, numRate);
      }

      if (editingTx) {
        await window.jibamApi.transactions.update(editingTx.id, payload);
      } else {
        await window.jibamApi.transactions.create(payload);
      }
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onClick={() => !saving && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
      >
        <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-lg font-semibold text-slate-900">
            {editingTx
              ? t('tx.editTransaction')
              : duplicateTx
              ? t('tx.duplicateTransaction')
              : t('tx.newTransaction')}
          </h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        {errorMsg && (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}

        {/* 3 Segmented Mode Tabs */}
        <div className="mb-5 grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-100 p-1">
          {(['EXPENSE', 'INCOME', 'TRANSFER_FX'] as SegmentMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => handleModeSwitch(m)}
              className={`rounded-xl py-2 text-xs font-semibold transition sm:text-sm ${
                mode === m
                  ? 'bg-white text-brand-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t(`tx.modes.${m}`)}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('common.date')}</label>
              <SmartDatePicker
                value={txDate}
                onChange={setTxDate}
                calendarSystem={settings.calendar_system}
                uiLanguage={settings.ui_language}
              />
            </div>

            {mode !== 'TRANSFER_FX' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('tx.type')}</label>
                <select
                  value={txType}
                  onChange={(e) => setTxType(e.target.value as TxType)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {mode === 'EXPENSE' ? (
                    <>
                      <option value="EXPENSE">{t('tx.types.EXPENSE')}</option>
                      <option value="EXPENSE_BY_PERSON">{t('tx.types.EXPENSE_BY_PERSON')}</option>
                      <option value="RECEIVABLE">{t('tx.types.RECEIVABLE')}</option>
                    </>
                  ) : (
                    <>
                      <option value="INCOME">{t('tx.types.INCOME')}</option>
                      <option value="EXPENSE_REFUND">{t('tx.types.EXPENSE_REFUND')}</option>
                      <option value="PAYABLE">{t('tx.types.PAYABLE')}</option>
                      <option value="DEBT_SETTLEMENT">{t('tx.types.DEBT_SETTLEMENT')}</option>
                    </>
                  )}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('tx.sourceWallet')}
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  value={sourceWalletId}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    setSourceWalletId(id);
                    const w = allWallets.find((x) => x.id === id);
                    if (w && !editingTx && w.base_currency !== 'MULTI') {
                      setOriginalCurrency(w.base_currency);
                    }
                  }}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {allWallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.base_currency})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => openQuickAdd('WALLET')}
                  title={t('wallets.addWallet')}
                  className="shrink-0 rounded-xl border border-slate-300 bg-slate-50 p-2 text-slate-600 hover:bg-brand-50 hover:text-brand-600"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              {quickAddTarget === 'WALLET' && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50/50 p-2">
                  <input
                    type="text"
                    value={quickName}
                    onChange={(e) => setQuickName(e.target.value)}
                    placeholder={t('wallets.name')}
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                  <select
                    value={quickWalletCurrency}
                    onChange={(e) => setQuickWalletCurrency(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={quickCreating}
                    onClick={() => void handleQuickCreate()}
                    className="rounded-lg bg-brand-600 p-1.5 text-white hover:bg-brand-700"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickAddTarget(null)}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {mode === 'TRANSFER_FX' ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('tx.targetWallet')}
                </label>
                <select
                  value={targetWalletId}
                  onChange={(e) => setTargetWalletId(Number(e.target.value))}
                  required
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">--</option>
                  {allWallets
                    .filter((w) => w.id !== sourceWalletId)
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.base_currency})
                      </option>
                    ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('tx.entity')}
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={entityId}
                    onChange={(e) => {
                      const id = e.target.value ? Number(e.target.value) : '';
                      setEntityId(id);
                      const ent = allEntities.find((x) => x.id === id);
                      if (ent?.default_category_id) setCategoryId(ent.default_category_id);
                    }}
                    className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">--</option>
                    {allEntities.map((ent) => (
                      <option key={ent.id} value={ent.id}>
                        {ent.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => openQuickAdd('ENTITY')}
                    title={t('entities.addEntity')}
                    className="shrink-0 rounded-xl border border-slate-300 bg-slate-50 p-2 text-slate-600 hover:bg-brand-50 hover:text-brand-600"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
                {quickAddTarget === 'ENTITY' && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50/50 p-2">
                    <input
                      type="text"
                      value={quickName}
                      onChange={(e) => setQuickName(e.target.value)}
                      placeholder={t('entities.name')}
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                    />
                    <select
                      value={quickEntityType}
                      onChange={(e) => setQuickEntityType(e.target.value as EntityType)}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="MERCHANT">{t('entities.types.MERCHANT')}</option>
                      <option value="PERSON">{t('entities.types.PERSON')}</option>
                      <option value="EMPLOYER_CLIENT">{t('entities.types.EMPLOYER_CLIENT')}</option>
                    </select>
                    <button
                      type="button"
                      disabled={quickCreating}
                      onClick={() => void handleQuickCreate()}
                      className="rounded-lg bg-brand-600 p-1.5 text-white hover:bg-brand-700"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickAddTarget(null)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('tx.originalAmount')}
              </label>
              <input
                type="number"
                step="any"
                required
                value={originalAmount}
                onChange={(e) => {
                  setOriginalAmount(e.target.value);
                  if (mode === 'TRANSFER_FX') {
                    const v = Number(e.target.value) || 0;
                    setTargetAmount(String(Number((v * numRate).toFixed(2))));
                  }
                }}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
                placeholder="0.00"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('common.currency')}
              </label>
              <select
                value={originalCurrency}
                onChange={(e) => setOriginalCurrency(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} ({c.symbol})
                  </option>
                ))}
              </select>
            </div>

            {mode === 'TRANSFER_FX' && targetWallet ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('tx.targetAmount')} ({targetWallet.base_currency})
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('tx.category')}
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : '')}
                    className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">--</option>
                    {allCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {getCategoryLabel(c)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => openQuickAdd('CATEGORY')}
                    title={t('tx.category')}
                    className="shrink-0 rounded-xl border border-slate-300 bg-slate-50 p-2 text-slate-600 hover:bg-brand-50 hover:text-brand-600"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
                {quickAddTarget === 'CATEGORY' && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50/50 p-2">
                    <input
                      type="text"
                      value={quickName}
                      onChange={(e) => setQuickName(e.target.value)}
                      placeholder={t('tx.category')}
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                    />
                    <select
                      value={quickFlowType}
                      onChange={(e) => setQuickFlowType(e.target.value as FlowType)}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="EXPENSE">EXPENSE</option>
                      <option value="INCOME">INCOME</option>
                    </select>
                    <button
                      type="button"
                      disabled={quickCreating}
                      onClick={() => void handleQuickCreate()}
                      className="rounded-lg bg-brand-600 p-1.5 text-white hover:bg-brand-700"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickAddTarget(null)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {(originalCurrency !== settings.base_currency ||
            (mode === 'TRANSFER_FX' &&
              targetWallet &&
              targetWallet.base_currency !== originalCurrency)) && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  {t('tx.fxRate')} (1 {originalCurrency} →{' '}
                  {mode === 'TRANSFER_FX' && targetWallet && targetWallet.base_currency !== 'MULTI'
                    ? targetWallet.base_currency
                    : settings.base_currency}
                  )
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                    isOfflineFx
                      ? 'bg-amber-100 text-amber-800'
                      : fxSource === 'LIVE_API'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {isOfflineFx ? <WifiOff className="h-3 w-3" /> : <Wifi className="h-3 w-3" />}
                  {t(`tx.fxSources.${fxSource}`)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  step="any"
                  value={fxRate}
                  onChange={(e) => {
                    setFxRate(e.target.value);
                    setFxSource('MANUAL');
                    const r = Number(e.target.value) || 0;
                    if (mode === 'TRANSFER_FX') {
                      setTargetAmount(String(Number((numAmount * r).toFixed(2))));
                    }
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm tabular-nums"
                />
                <div className="flex items-center justify-end text-sm font-semibold tabular-nums text-slate-800">
                  {t('tx.baseAmount')}: {baseAmount.toFixed(2)} {settings.base_currency}
                </div>
              </div>
            </div>
          )}

          {/* Multi-Person & Equal Split Expense Controls */}
          {mode === 'EXPENSE' && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={splitEnabled || txType === 'EXPENSE_BY_PERSON'}
                      onChange={(e) => setSplitEnabled(e.target.checked)}
                    />
                    <Users className="h-3.5 w-3.5 text-brand-600" />
                    <span>
                      {txType === 'EXPENSE_BY_PERSON'
                        ? t('tx.types.EXPENSE_BY_PERSON')
                        : t('tx.splitToggle')}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => openQuickAdd('SPLIT_PERSON')}
                    title={t('entities.addEntity')}
                    className="inline-flex items-center gap-0.5 rounded-lg border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-brand-50 hover:text-brand-600"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{t('entities.types.PERSON')}</span>
                  </button>
                </div>

                {(splitEnabled || txType === 'EXPENSE_BY_PERSON') && txType !== 'EXPENSE_BY_PERSON' && (
                  <div className="flex items-center gap-1 rounded-xl bg-white p-0.5 ring-1 ring-slate-200">
                    {(
                      [
                        ['HALF', '1/2'],
                        ['THIRD', '1/3'],
                        ['EQUAL', '1/N'],
                        ['CUSTOM', 'Custom'],
                      ] as const
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setSplitMode(m);
                          if (m !== 'CUSTOM' && splitEntries.length > 0) {
                            const div =
                              m === 'HALF'
                                ? 2
                                : m === 'THIRD'
                                ? 3
                                : splitEntries.length + 1;
                            const share = String(Number((numAmount / div).toFixed(2)));
                            setSplitEntries((prev) =>
                              prev.map((item) => ({ ...item, amount: share }))
                            );
                          }
                        }}
                        className={`rounded-lg px-2 py-0.5 text-[11px] font-medium ${
                          splitMode === m
                            ? 'bg-brand-600 text-white'
                            : 'text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {quickAddTarget === 'SPLIT_PERSON' && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-brand-200 bg-white p-2">
                  <input
                    type="text"
                    value={quickName}
                    onChange={(e) => setQuickName(e.target.value)}
                    placeholder={t('entities.name')}
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  />
                  <button
                    type="button"
                    disabled={quickCreating}
                    onClick={() => void handleQuickCreate()}
                    className="rounded-lg bg-brand-600 p-1.5 text-white hover:bg-brand-700"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickAddTarget(null)}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {(splitEnabled || txType === 'EXPENSE_BY_PERSON') && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {people.map((p) => {
                      const selected = splitEntries.some((se) => se.person_id === p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            let nextList: Array<{ person_id: number; amount: string }>;
                            if (txType === 'EXPENSE_BY_PERSON') {
                              nextList = [{ person_id: p.id, amount: String(numAmount) }];
                            } else if (selected) {
                              nextList = splitEntries.filter((se) => se.person_id !== p.id);
                            } else {
                              nextList = [...splitEntries, { person_id: p.id, amount: '0' }];
                            }
                            if (txType !== 'EXPENSE_BY_PERSON' && splitMode !== 'CUSTOM' && nextList.length > 0) {
                              const div =
                                splitMode === 'HALF'
                                  ? 2
                                  : splitMode === 'THIRD'
                                  ? 3
                                  : nextList.length + 1;
                              const share = String(Number((numAmount / div).toFixed(2)));
                              nextList = nextList.map((item) => ({ ...item, amount: share }));
                            }
                            setSplitEntries(nextList);
                          }}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                            selected
                              ? 'bg-brand-600 text-white'
                              : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-brand-50'
                          }`}
                        >
                          {p.name}
                        </button>
                      );
                    })}
                  </div>

                  {txType !== 'EXPENSE_BY_PERSON' && splitEntries.length > 0 && (
                    <div className="space-y-2">
                      {splitEntries.map((entry) => {
                        const personName =
                          people.find((p) => p.id === entry.person_id)?.name ?? '';
                        return (
                          <div key={entry.person_id} className="flex items-center gap-2">
                            <span className="w-32 truncate text-xs font-medium text-slate-700">
                              {personName}
                            </span>
                            <input
                              type="number"
                              step="any"
                              value={entry.amount}
                              onChange={(e) => {
                                setSplitMode('CUSTOM');
                                const val = e.target.value;
                                setSplitEntries((prev) =>
                                  prev.map((item) =>
                                    item.person_id === entry.person_id
                                      ? { ...item, amount: val }
                                      : item
                                  )
                                );
                              }}
                              placeholder={`${t('tx.splitAmount')} (${originalCurrency})`}
                              className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs tabular-nums"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('common.notes')}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-brand-600 px-5 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {saving ? t('common.loading') : t('common.save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
