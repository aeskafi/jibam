import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Plus,
  GitMerge,
  CheckCircle2,
  FileText,
  X,
  HeartHandshake,
  Search,
  Pencil,
  Trash2,
  ExternalLink,
  Eye,
  EyeOff,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { formatMoney } from '../../shared/currencies';
import { formatDisplayDate } from '../../shared/calendar';
import { SmartDatePicker } from '../components/SmartDatePicker';
import type {
  AppSettings,
  Entity,
  EntityStatement,
  EntityType,
  PersonBalance,
  Transaction,
  WalletWithBalance,
} from '../../shared/types';

interface EntitiesPageProps {
  entities: Entity[];
  personBalances: PersonBalance[];
  wallets: WalletWithBalance[];
  settings: AppSettings;
  refreshTick?: number;
  onRefresh: () => void;
  onEditTx: (tx: Transaction) => void;
  onDeleteTx: (id: number) => Promise<void>;
  onViewInTransactions: (entityId: number) => void;
}

export const EntitiesPage: React.FC<EntitiesPageProps> = ({
  entities,
  personBalances,
  wallets,
  settings,
  refreshTick = 0,
  onRefresh,
  onEditTx,
  onDeleteTx,
  onViewInTransactions,
}) => {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [entityType, setEntityType] = useState<EntityType>('MERCHANT');
  const [aliasesText, setAliasesText] = useState('');
  const [mergeSource, setMergeSource] = useState<number | ''>('');
  const [mergeTarget, setMergeTarget] = useState<number | ''>('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('');

  // Person Balances filtering, sorting & pagination state
  const [hideSettled, setHideSettled] = useState(true);
  const [balanceFilter, setBalanceFilter] = useState<'ALL' | 'OWED_TO_YOU' | 'YOU_OWE'>('ALL');
  const [peopleSearch, setPeopleSearch] = useState('');
  const [peopleSort, setPeopleSort] = useState<'BALANCE' | 'NAME'>('BALANCE');
  const [peoplePage, setPeoplePage] = useState(1);
  const [peoplePageSize, setPeoplePageSize] = useState<number>(24); // 0 = All

  // Entities table pagination state
  const [entitiesPage, setEntitiesPage] = useState(1);
  const [entitiesPageSize, setEntitiesPageSize] = useState<number>(100); // 0 = All

  // Edit Entity modal state
  const [editEntity, setEditEntity] = useState<Entity | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<EntityType>('MERCHANT');
  const [editAliases, setEditAliases] = useState('');

  // Multi-select bulk actions state
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkType, setBulkType] = useState<EntityType>('PERSON');
  const [bulkMergeTargetId, setBulkMergeTargetId] = useState<number | ''>('');
  const [bulkBusy, setBulkBusy] = useState(false);

  // Statement Drawer state
  const [statement, setStatement] = useState<EntityStatement | null>(null);
  const [stmtStatusFilter, setStmtStatusFilter] = useState<string>('');
  const [stmtStartDate, setStmtStartDate] = useState<string>('');
  const [stmtEndDate, setStmtEndDate] = useState<string>('');
  const [settleWalletId, setSettleWalletId] = useState<number>(wallets[0]?.id ?? 1);
  const [settleAmount, setSettleAmount] = useState<string>('');
  const [waiveAmount, setWaiveAmount] = useState<string>('');
  const [reconcileBalanceVal, setReconcileBalanceVal] = useState<string>('0');
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const filteredEntities = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entities.filter((e) => {
      if (typeFilter && e.entity_type !== typeFilter) return false;
      if (
        q &&
        !e.name.toLowerCase().includes(q) &&
        !(e.aliases_json || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [entities, typeFilter, search]);

  const debtSummary = useMemo(() => {
    let totalOwedToYou = 0;
    let totalYouOwe = 0;
    let settledCount = 0;
    for (const pb of personBalances) {
      if (pb.net_balance > 0.01) totalOwedToYou += pb.net_balance;
      else if (pb.net_balance < -0.01) totalYouOwe += Math.abs(pb.net_balance);
      else settledCount += 1;
    }
    return {
      totalOwedToYou,
      totalYouOwe,
      netPosition: totalOwedToYou - totalYouOwe,
      settledCount,
    };
  }, [personBalances]);

  const filteredPersonBalances = useMemo(() => {
    const q = peopleSearch.trim().toLowerCase();
    return personBalances
      .filter((pb) => {
        if (hideSettled && Math.abs(pb.net_balance) < 0.01) return false;
        if (balanceFilter === 'OWED_TO_YOU' && pb.net_balance <= 0.01) return false;
        if (balanceFilter === 'YOU_OWE' && pb.net_balance >= -0.01) return false;
        if (q && !pb.person_name.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (peopleSort === 'NAME') return a.person_name.localeCompare(b.person_name);
        return Math.abs(b.net_balance) - Math.abs(a.net_balance);
      });
  }, [personBalances, hideSettled, balanceFilter, peopleSearch, peopleSort]);

  const openEditEntity = (e: Entity) => {
    setEditEntity(e);
    setEditName(e.name);
    setEditType(e.entity_type);
    try {
      const parsed: string[] = JSON.parse(e.aliases_json || '[]');
      setEditAliases(parsed.join(', '));
    } catch {
      setEditAliases('');
    }
  };

  const handleSaveEditEntity = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!editEntity || !editName.trim()) return;
    const aliases = editAliases
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await window.jibamApi.entities.update(editEntity.id, {
      name: editName.trim(),
      entity_type: editType,
      aliases,
    });
    setEditEntity(null);
    onRefresh();
  };

  // Reset pagination when filters change
  useEffect(() => {
    setPeoplePage(1);
  }, [hideSettled, balanceFilter, peopleSearch, peopleSort, peoplePageSize]);

  useEffect(() => {
    setEntitiesPage(1);
  }, [search, typeFilter, entitiesPageSize]);

  const peopleTotalPages =
    peoplePageSize === 0
      ? 1
      : Math.max(1, Math.ceil(filteredPersonBalances.length / peoplePageSize));
  const safePeoplePage = Math.min(peoplePage, peopleTotalPages);
  const visiblePersonBalances = useMemo(() => {
    if (peoplePageSize === 0) return filteredPersonBalances;
    const start = (safePeoplePage - 1) * peoplePageSize;
    return filteredPersonBalances.slice(start, start + peoplePageSize);
  }, [filteredPersonBalances, safePeoplePage, peoplePageSize]);

  const entitiesTotalPages =
    entitiesPageSize === 0
      ? 1
      : Math.max(1, Math.ceil(filteredEntities.length / entitiesPageSize));
  const safeEntitiesPage = Math.min(entitiesPage, entitiesTotalPages);
  const visibleEntities = useMemo(() => {
    if (entitiesPageSize === 0) return filteredEntities;
    const start = (safeEntitiesPage - 1) * entitiesPageSize;
    return filteredEntities.slice(start, start + entitiesPageSize);
  }, [filteredEntities, safeEntitiesPage, entitiesPageSize]);

  const selectedEntitiesList = useMemo(
    () => entities.filter((e) => selectedIds.has(e.id)),
    [entities, selectedIds]
  );

  const toggleSelectRow = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    const allSelected =
      visibleEntities.length > 0 && visibleEntities.every((e) => selectedIds.has(e.id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleEntities.map((e) => e.id)));
    }
  };

  const handleBulkApplyType = async () => {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    try {
      await Promise.all(
        Array.from(selectedIds).map((id) =>
          window.jibamApi.entities.update(id, { entity_type: bulkType })
        )
      );
      setSelectedIds(new Set());
      onRefresh();
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkMerge = async () => {
    if (selectedIds.size < 2) return;
    const targetId =
      bulkMergeTargetId && selectedIds.has(Number(bulkMergeTargetId))
        ? Number(bulkMergeTargetId)
        : selectedEntitiesList[0]?.id;
    if (!targetId) return;
    setBulkBusy(true);
    try {
      for (const id of Array.from(selectedIds)) {
        if (id !== targetId) {
          await window.jibamApi.entities.merge(id, targetId);
        }
      }
      setSelectedIds(new Set());
      setBulkMergeTargetId('');
      onRefresh();
    } finally {
      setBulkBusy(false);
    }
  };

  const openStatement = async (entityId: number) => {
    const stmt = await window.jibamApi.entities.statement(entityId);
    setStatement(stmt);
    setStmtStatusFilter('');
    setStmtStartDate('');
    setStmtEndDate('');
    setSettleWalletId(wallets[0]?.id ?? 1);
    setSettleAmount(stmt.net_balance > 0 ? String(Number(stmt.net_balance.toFixed(2))) : '');
    setWaiveAmount(stmt.net_balance > 0 ? String(Number(stmt.net_balance.toFixed(2))) : '');
    setReconcileBalanceVal(String(Number(stmt.net_balance.toFixed(2))));
  };

  // Auto-refresh open Statement Drawer whenever transactions/wallets change (e.g., after Edit/Delete modal)
  useEffect(() => {
    if (!statement) return;
    let cancelled = false;
    window.jibamApi.entities.statement(statement.entity.id).then((stmt) => {
      if (!cancelled) {
        setStatement(stmt);
        setReconcileBalanceVal(String(Number(stmt.net_balance.toFixed(2))));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  const handleTypeChange = async (entityId: number, newType: EntityType) => {
    await window.jibamApi.entities.update(entityId, { entity_type: newType });
    if (statement && statement.entity.id === entityId) {
      await openStatement(entityId);
    }
    onRefresh();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const aliases = aliasesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await window.jibamApi.entities.create({
      name: name.trim(),
      entity_type: entityType,
      aliases,
    });
    setName('');
    setAliasesText('');
    onRefresh();
  };

  const handleMerge = async () => {
    if (!mergeSource || !mergeTarget || mergeSource === mergeTarget) return;
    await window.jibamApi.entities.merge(Number(mergeSource), Number(mergeTarget));
    setMergeSource('');
    setMergeTarget('');
    onRefresh();
  };

  const handleQuickSettle = async (pb: PersonBalance) => {
    const wallet = wallets[0];
    if (!wallet || Math.abs(pb.net_balance) < 0.01) return;
    const amount = Math.abs(pb.net_balance);

    await window.jibamApi.transactions.create({
      tx_date: new Date().toISOString().slice(0, 10),
      tx_type: 'DEBT_SETTLEMENT',
      source_wallet_id: wallet.id,
      target_wallet_id: wallet.id,
      entity_id: pb.person_id,
      original_amount: amount,
      original_currency: settings.base_currency,
      base_amount: amount,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
      notes: `${t('entities.receiveRepayment')}: ${pb.person_name}`,
    });
    onRefresh();
  };

  const handleDrawerSettle = async () => {
    if (!statement) return;
    const amt = Number(settleAmount);
    if (!amt || amt <= 0) return;
    setDrawerError(null);
    try {
      await window.jibamApi.transactions.create({
        tx_date: new Date().toISOString().slice(0, 10),
        tx_type: 'DEBT_SETTLEMENT',
        source_wallet_id: settleWalletId,
        target_wallet_id: settleWalletId,
        entity_id: statement.entity.id,
        original_amount: amt,
        original_currency: settings.base_currency,
        base_amount: amt,
        fx_rate_used: 1,
        fx_source: 'MANUAL',
        notes: `Settled with ${statement.entity.name}`,
      });
      await openStatement(statement.entity.id);
      onRefresh();
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDrawerWaive = async () => {
    if (!statement) return;
    const amt = Number(waiveAmount);
    if (!amt || amt <= 0) return;
    setDrawerError(null);
    try {
      await window.jibamApi.entities.waiveDebt(
        statement.entity.id,
        amt,
        `Waived / Forgiven balance for ${statement.entity.name}`
      );
      await openStatement(statement.entity.id);
      onRefresh();
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDrawerReconcile = async (targetVal?: number) => {
    if (!statement) return;
    const val = targetVal !== undefined ? targetVal : Number(reconcileBalanceVal);
    if (!Number.isFinite(val)) return;
    setDrawerError(null);
    try {
      await window.jibamApi.entities.reconcileBalance(
        statement.entity.id,
        val,
        `Reconciled balance for ${statement.entity.name}`
      );
      await openStatement(statement.entity.id);
      onRefresh();
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : String(err));
    }
  };

  const fmt = (v: number) => formatMoney(v, settings.base_currency, settings.ui_language);

  return (
    <div className="space-y-6">
      {/* Person Split & Debt Balances */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-800">
            {t('entities.personBalances')}
          </h3>

          {personBalances.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute start-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={peopleSearch}
                  onChange={(e) => setPeopleSearch(e.target.value)}
                  placeholder={t('entities.searchPeople')}
                  className="w-36 rounded-lg border border-slate-300 py-1 pe-2.5 ps-8 text-xs sm:w-44"
                />
              </div>

              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
                {(['ALL', 'OWED_TO_YOU', 'YOU_OWE'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setBalanceFilter(mode)}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      balanceFilter === mode
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {mode === 'ALL'
                      ? t('entities.filterAll')
                      : mode === 'OWED_TO_YOU'
                      ? t('entities.filterOwedToYou')
                      : t('entities.filterYouOwe')}
                  </button>
                ))}
              </div>

              <select
                value={peopleSort}
                onChange={(e) => setPeopleSort(e.target.value as 'BALANCE' | 'NAME')}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                <option value="BALANCE">{t('entities.sortByBalance')}</option>
                <option value="NAME">{t('entities.sortByName')}</option>
              </select>

              <button
                type="button"
                onClick={() => setHideSettled((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  !hideSettled
                    ? 'border-brand-300 bg-brand-50 text-brand-700'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {hideSettled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                <span>
                  {hideSettled ? t('entities.showSettled') : t('entities.hideSettled')} (
                  {debtSummary.settledCount})
                </span>
              </button>
            </div>
          )}
        </div>

        {personBalances.length > 0 && (
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-emerald-50 p-3">
              <div className="text-[11px] font-medium text-emerald-700">
                {t('entities.totalOwedToYou')}
              </div>
              <div className="mt-0.5 text-base font-bold tabular-nums text-emerald-700">
                {fmt(debtSummary.totalOwedToYou)}
              </div>
            </div>
            <div className="rounded-xl bg-rose-50 p-3">
              <div className="text-[11px] font-medium text-rose-700">
                {t('entities.totalYouOwe')}
              </div>
              <div className="mt-0.5 text-base font-bold tabular-nums text-rose-700">
                {fmt(debtSummary.totalYouOwe)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-600">
                {t('entities.netPosition')}
              </div>
              <div
                className={`mt-0.5 text-base font-bold tabular-nums ${
                  debtSummary.netPosition >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {fmt(debtSummary.netPosition)}
              </div>
            </div>
          </div>
        )}

        {personBalances.length === 0 ? (
          <div className="py-4 text-sm text-slate-400">{t('entities.noPersonHint')}</div>
        ) : filteredPersonBalances.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-xs text-slate-500">
            {t('entities.noPeopleMatch')}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {visiblePersonBalances.map((pb) => (
                <div
                  key={pb.person_id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 p-3.5"
                >
                  <button
                    onClick={() => void openStatement(pb.person_id)}
                    className="min-w-0 text-start hover:underline"
                  >
                    <div className="truncate font-semibold text-slate-800">{pb.person_name}</div>
                    <div
                      className={`text-xs font-medium ${
                        pb.net_balance > 0.01
                          ? 'text-emerald-600'
                          : pb.net_balance < -0.01
                          ? 'text-rose-600'
                          : 'text-slate-500'
                      }`}
                    >
                      {pb.net_balance > 0.01
                        ? `${t('entities.owedToYou')}: ${fmt(pb.net_balance)}`
                        : pb.net_balance < -0.01
                        ? `${t('entities.youOwe')}: ${fmt(Math.abs(pb.net_balance))}`
                        : t('entities.settled')}
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      onClick={() => void openStatement(pb.person_id)}
                      className="rounded-lg bg-white p-1.5 text-slate-500 shadow-sm ring-1 ring-slate-200 hover:text-brand-600"
                      title="View Statement"
                    >
                      <FileText className="h-3.5 w-3.5" />
                    </button>
                    {Math.abs(pb.net_balance) >= 0.01 && (
                      <button
                        onClick={() => void handleQuickSettle(pb)}
                        className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-medium text-brand-600 shadow-sm ring-1 ring-slate-200 hover:bg-brand-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {t('entities.settleDebt')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {filteredPersonBalances.length > 12 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs text-slate-600">
                <div>
                  {t('entities.showingRange', {
                    from: peoplePageSize === 0 ? 1 : (safePeoplePage - 1) * peoplePageSize + 1,
                    to:
                      peoplePageSize === 0
                        ? filteredPersonBalances.length
                        : Math.min(safePeoplePage * peoplePageSize, filteredPersonBalances.length),
                    total: filteredPersonBalances.length,
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={peoplePageSize}
                    onChange={(e) => setPeoplePageSize(Number(e.target.value))}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    <option value={12}>12 / {t('entities.perPage')}</option>
                    <option value={24}>24 / {t('entities.perPage')}</option>
                    <option value={48}>48 / {t('entities.perPage')}</option>
                    <option value={0}>{t('common.all')}</option>
                  </select>
                  {peopleTotalPages > 1 && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={safePeoplePage <= 1}
                        onClick={() => setPeoplePage((p) => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        {t('entities.prev')}
                      </button>
                      <span className="px-2 font-medium tabular-nums">
                        {t('entities.pageOf', {
                          page: safePeoplePage,
                          totalPages: peopleTotalPages,
                        })}
                      </span>
                      <button
                        type="button"
                        disabled={safePeoplePage >= peopleTotalPages}
                        onClick={() => setPeoplePage((p) => Math.min(peopleTotalPages, p + 1))}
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
          </>
        )}
      </div>

      {/* Add Entity */}
      <form
        onSubmit={handleCreate}
        className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-4"
      >
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('entities.name')}
          required
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <select
          value={entityType}
          onChange={(e) => setEntityType(e.target.value as EntityType)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="MERCHANT">{t('entities.types.MERCHANT')}</option>
          <option value="PERSON">{t('entities.types.PERSON')}</option>
          <option value="EMPLOYER_CLIENT">{t('entities.types.EMPLOYER_CLIENT')}</option>
        </select>
        <input
          type="text"
          value={aliasesText}
          onChange={(e) => setAliasesText(e.target.value)}
          placeholder={`${t('entities.aliases')} (a, b)`}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          <Plus className="h-4 w-4" />
          {t('entities.addEntity')}
        </button>
      </form>

      {/* Filter + Merge Duplicate Entities */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('common.search')}
              className="rounded-lg border border-slate-300 py-1.5 pe-3 ps-9 text-sm"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">{t('common.all')} ({t('entities.type')})</option>
            <option value="MERCHANT">{t('entities.types.MERCHANT')}</option>
            <option value="PERSON">{t('entities.types.PERSON')}</option>
            <option value="EMPLOYER_CLIENT">{t('entities.types.EMPLOYER_CLIENT')}</option>
          </select>
        </div>

        {entities.length >= 2 && (
          <div className="flex flex-wrap items-center gap-2">
            <GitMerge className="h-4 w-4 text-slate-500" />
            <select
              value={mergeSource}
              onChange={(e) => setMergeSource(Number(e.target.value))}
              className="max-w-[160px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">{t('entities.source')}</option>
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <span className="text-slate-400">→</span>
            <select
              value={mergeTarget}
              onChange={(e) => setMergeTarget(Number(e.target.value))}
              className="max-w-[160px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">{t('entities.target')}</option>
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <button
              onClick={handleMerge}
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-900"
            >
              {t('entities.mergeSelected')}
            </button>
          </div>
        )}
      </div>

      {/* Floating Sticky Bulk Action Bar when 1+ rows selected */}
      {selectedIds.size > 0 && (
        <div className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-300 bg-brand-50/95 px-4 py-3 shadow-lg ring-1 ring-brand-200/80 backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-2.5 text-xs font-semibold text-brand-800">
            <span className="rounded-full bg-brand-600 px-2.5 py-0.5 text-white tabular-nums">
              {t('entities.selectedCount', { count: selectedIds.size })}
            </span>
            <span className="max-w-[240px] truncate font-normal text-brand-700">
              {selectedEntitiesList
                .slice(0, 3)
                .map((e) => e.name)
                .join(', ')}
              {selectedEntitiesList.length > 3 ? ` +${selectedEntitiesList.length - 3}` : ''}
            </span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="rounded-lg border border-brand-200 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              {t('entities.clearSelection')}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-600">{t('entities.bulkChangeType')}:</span>
              <select
                value={bulkType}
                onChange={(e) => setBulkType(e.target.value as EntityType)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                <option value="MERCHANT">{t('entities.types.MERCHANT')}</option>
                <option value="PERSON">{t('entities.types.PERSON')}</option>
                <option value="EMPLOYER_CLIENT">{t('entities.types.EMPLOYER_CLIENT')}</option>
              </select>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void handleBulkApplyType()}
                className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {t('entities.bulkApplyType')}
              </button>
            </div>

            {selectedIds.size >= 2 && (
              <div className="flex items-center gap-1.5 border-s border-brand-200 ps-2">
                <GitMerge className="h-3.5 w-3.5 text-brand-700" />
                <span className="text-xs text-slate-600">{t('entities.bulkMergeInto')}:</span>
                <select
                  value={bulkMergeTargetId || selectedEntitiesList[0]?.id || ''}
                  onChange={(e) => setBulkMergeTargetId(Number(e.target.value))}
                  className="max-w-[160px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  {selectedEntitiesList.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkMerge()}
                  className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-900 disabled:opacity-50"
                >
                  {t('entities.bulkMergeBtn')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Entities Table with Inline Type Selector */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-start text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="w-10 px-4 py-3 text-center">
                  <input
                    type="checkbox"
                    checked={
                      visibleEntities.length > 0 &&
                      visibleEntities.every((e) => selectedIds.has(e.id))
                    }
                    onChange={toggleSelectAllVisible}
                    aria-label="Select all entities"
                  />
                </th>
                <th className="px-4 py-3 text-start">{t('entities.name')}</th>
                <th className="px-4 py-3 text-start">{t('entities.type')}</th>
                <th className="px-4 py-3 text-start">{t('entities.aliases')}</th>
                <th className="px-4 py-3 text-end">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleEntities.map((e) => {
                const aliases: string[] = JSON.parse(e.aliases_json || '[]');
                const isSelected = selectedIds.has(e.id);
                return (
                  <tr
                    key={e.id}
                    className={isSelected ? 'bg-brand-50/40' : 'hover:bg-slate-50'}
                  >
                    <td className="px-4 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectRow(e.id)}
                        aria-label={`Select ${e.name}`}
                      />
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">
                      <button
                        onClick={() => void openStatement(e.id)}
                        className="text-start hover:text-brand-600 hover:underline"
                      >
                        {e.name}
                      </button>
                    </td>
                    <td className="px-4 py-2.5">
                      <select
                        value={e.entity_type}
                        onChange={(ev) =>
                          void handleTypeChange(e.id, ev.target.value as EntityType)
                        }
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                          e.entity_type === 'PERSON'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : e.entity_type === 'EMPLOYER_CLIENT'
                            ? 'border-blue-200 bg-blue-50 text-blue-800'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        <option value="MERCHANT">{t('entities.types.MERCHANT')}</option>
                        <option value="PERSON">{t('entities.types.PERSON')}</option>
                        <option value="EMPLOYER_CLIENT">
                          {t('entities.types.EMPLOYER_CLIENT')}
                        </option>
                      </select>
                    </td>
                    <td className="max-w-[220px] truncate px-4 py-2.5 text-slate-500">
                      {aliases.length > 0 ? aliases.join(', ') : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-end">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditEntity(e)}
                          title={t('entities.editEntity')}
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void openStatement(e.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          {t('entities.statement')}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Entities Table Pagination Footer */}
        {filteredEntities.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            <div>
              {t('entities.showingRange', {
                from: entitiesPageSize === 0 ? 1 : (safeEntitiesPage - 1) * entitiesPageSize + 1,
                to:
                  entitiesPageSize === 0
                    ? filteredEntities.length
                    : Math.min(safeEntitiesPage * entitiesPageSize, filteredEntities.length),
                total: filteredEntities.length,
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={entitiesPageSize}
                onChange={(e) => setEntitiesPageSize(Number(e.target.value))}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                <option value={50}>50 / {t('entities.perPage')}</option>
                <option value={100}>100 / {t('entities.perPage')}</option>
                <option value={250}>250 / {t('entities.perPage')}</option>
                <option value={0}>{t('common.all')}</option>
              </select>
              {entitiesTotalPages > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safeEntitiesPage <= 1}
                    onClick={() => setEntitiesPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium hover:bg-slate-100 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    {t('entities.prev')}
                  </button>
                  <span className="px-2 font-medium tabular-nums">
                    {t('entities.pageOf', {
                      page: safeEntitiesPage,
                      totalPages: entitiesTotalPages,
                    })}
                  </span>
                  <button
                    type="button"
                    disabled={safeEntitiesPage >= entitiesTotalPages}
                    onClick={() => setEntitiesPage((p) => Math.min(entitiesTotalPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium hover:bg-slate-100 disabled:opacity-40"
                  >
                    {t('entities.next')}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Entity Financial Statement Modal/Drawer */}
      {statement && (
        <div
          onClick={() => setStatement(null)}
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/50"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 p-5">
              <div>
                <h3 className="text-lg font-bold text-slate-900">{statement.entity.name}</h3>
                <div className="text-xs text-slate-500">
                  {t(`entities.types.${statement.entity.entity_type}`)} •{' '}
                  {statement.transactions.length} {t('entities.transactionsCount')}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    const id = statement.entity.id;
                    setStatement(null);
                    onViewInTransactions(id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  View in Full Transactions
                </button>
                <button
                  onClick={() => setStatement(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {drawerError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {drawerError}
                </div>
              )}
              {/* Statement KPIs */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">{t('entities.totalCharged')}</div>
                  <div className="mt-1 text-sm font-bold text-slate-900">
                    {fmt(statement.total_charged)}
                  </div>
                </div>
                <div className="rounded-xl bg-emerald-50 p-3">
                  <div className="text-[11px] text-emerald-700">{t('entities.totalSettled')}</div>
                  <div className="mt-1 text-sm font-bold text-emerald-700">
                    {fmt(statement.total_settled)}
                  </div>
                </div>
                <div className="rounded-xl bg-amber-50 p-3">
                  <div className="text-[11px] text-amber-700">{t('entities.totalWaived')}</div>
                  <div className="mt-1 text-sm font-bold text-amber-700">
                    {fmt(statement.total_waived)}
                  </div>
                </div>
                <div className="rounded-xl bg-brand-50 p-3">
                  <div className="text-[11px] text-brand-700">{t('entities.netBalance')}</div>
                  <div className="mt-1 text-sm font-bold text-brand-700">
                    {fmt(statement.net_balance)}
                  </div>
                </div>
              </div>

              {/* Settle Up & Waive Balance Actions */}
              {statement.entity.entity_type === 'PERSON' && (
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-700">
                      {t('entities.settleUpCash')}
                    </div>
                    <select
                      value={settleWalletId}
                      onChange={(e) => setSettleWalletId(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {wallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.base_currency})
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        step="any"
                        value={settleAmount}
                        onChange={(e) => setSettleAmount(e.target.value)}
                        placeholder={settings.base_currency}
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <button
                        onClick={handleDrawerSettle}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {t('entities.settleDebt')}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-700">
                      {t('entities.waiveSection')}
                    </div>
                    <p className="text-[11px] text-slate-500">{t('entities.waiveHint')}</p>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        step="any"
                        value={waiveAmount}
                        onChange={(e) => setWaiveAmount(e.target.value)}
                        placeholder={settings.base_currency}
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <button
                        onClick={handleDrawerWaive}
                        className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
                      >
                        <HeartHandshake className="h-3.5 w-3.5" />
                        {t('entities.waiveBtn')}
                      </button>
                    </div>
                  </div>

                  {/* Reconcile / Set Current Balance */}
                  <div className="space-y-2 border-t border-slate-200 pt-3 sm:col-span-2">
                    <div className="text-xs font-semibold text-slate-700">
                      {t('entities.reconcileSection')}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="number"
                        step="any"
                        value={reconcileBalanceVal}
                        onChange={(e) => setReconcileBalanceVal(e.target.value)}
                        placeholder={settings.base_currency}
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums"
                      />
                      <button
                        onClick={() => void handleDrawerReconcile(0)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {t('wallets.zeroOut')} (0.00)
                      </button>
                      <button
                        onClick={() => void handleDrawerReconcile()}
                        className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
                      >
                        {t('entities.setBalanceBtn')}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Chronological Transactions */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-700">{t('entities.txHistory')}</h4>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SmartDatePicker
                      value={stmtStartDate}
                      onChange={setStmtStartDate}
                      calendarSystem={settings.calendar_system}
                      uiLanguage={settings.ui_language}
                      allowEmpty
                      placeholder={t('common.from', { defaultValue: 'From' })}
                    />
                    <span className="text-xs text-slate-400">→</span>
                    <SmartDatePicker
                      value={stmtEndDate}
                      onChange={setStmtEndDate}
                      calendarSystem={settings.calendar_system}
                      uiLanguage={settings.ui_language}
                      allowEmpty
                      placeholder={t('common.to', { defaultValue: 'To' })}
                    />
                    <select
                      value={stmtStatusFilter}
                      onChange={(e) => setStmtStatusFilter(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="">{t('entities.allStatuses')}</option>
                      <option value="OPEN">OPEN</option>
                      <option value="PARTIAL">PARTIAL</option>
                      <option value="SETTLED">SETTLED</option>
                    </select>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {statement.transactions
                    .filter((tx) => {
                      if (stmtStatusFilter && tx.settlement_status !== stmtStatusFilter) return false;
                      if (stmtStartDate && tx.tx_date < stmtStartDate) return false;
                      if (stmtEndDate && tx.tx_date > stmtEndDate) return false;
                      return true;
                    })
                    .map((tx) => (
                      <div
                        key={tx.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800">
                            {t(`tx.types.${tx.tx_type}`)} •{' '}
                            {formatDisplayDate(
                              tx.tx_date,
                              settings.calendar_system,
                              settings.ui_language
                            )}
                          </div>
                          <div className="truncate text-slate-500">{tx.notes || '—'}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5">
                          <div className="text-end tabular-nums">
                            <div className="font-semibold text-slate-900">
                              {formatMoney(tx.original_amount, tx.original_currency, settings.ui_language)}
                            </div>
                            <div className="text-[10px] text-slate-400">{tx.settlement_status}</div>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => onEditTx(tx)}
                              title={t('common.edit')}
                              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-brand-600"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={async () => {
                                await onDeleteTx(tx.id);
                                await openStatement(statement.entity.id);
                              }}
                              title={t('common.delete')}
                              className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Entity Modal */}
      {editEntity && (
        <div
          onClick={() => setEditEntity(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveEditEntity}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {t('entities.editEntity')}
              </h3>
              <button
                type="button"
                onClick={() => setEditEntity(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('entities.name')}
              </label>
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('entities.type')}
              </label>
              <select
                value={editType}
                onChange={(e) => setEditType(e.target.value as EntityType)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="MERCHANT">{t('entities.types.MERCHANT')}</option>
                <option value="PERSON">{t('entities.types.PERSON')}</option>
                <option value="EMPLOYER_CLIENT">{t('entities.types.EMPLOYER_CLIENT')}</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('entities.aliases')}
              </label>
              <input
                type="text"
                value={editAliases}
                onChange={(e) => setEditAliases(e.target.value)}
                placeholder="a, b, c"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditEntity(null)}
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
    </div>
  );
};
