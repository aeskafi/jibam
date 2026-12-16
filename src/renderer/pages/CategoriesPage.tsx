import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Plus,
  GitMerge,
  Search,
  Pencil,
  Trash2,
  X,
  FolderTree,
  List,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  CornerDownRight,
  BarChart3,
  ExternalLink,
  Tag,
} from 'lucide-react';
import { formatMoney } from '../../shared/currencies';
import type {
  AppSettings,
  CategoryWithStats,
  DuplicateCategoryCluster,
  FlowType,
} from '../../shared/types';

interface CategoriesPageProps {
  settings: AppSettings;
  refreshTick?: number;
  onRefresh: () => void;
  onOpenReportForCategory: (categoryId: number) => void;
  onViewInTransactions: (categoryId: number) => void;
}

type UsageFilter = 'ALL' | 'USED' | 'UNUSED' | 'BUDGETED';

export const CategoriesPage: React.FC<CategoriesPageProps> = ({
  settings,
  refreshTick = 0,
  onRefresh,
  onOpenReportForCategory,
  onViewInTransactions,
}) => {
  const { t } = useTranslation();

  const [categories, setCategories] = useState<CategoryWithStats[]>([]);
  const [duplicates, setDuplicates] = useState<DuplicateCategoryCluster[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  // Create form state
  const [nameEn, setNameEn] = useState('');
  const [nameFa, setNameFa] = useState('');
  const [nameTr, setNameTr] = useState('');
  const [showMultilingual, setShowMultilingual] = useState(false);
  const [flowType, setFlowType] = useState<FlowType>('EXPENSE');
  const [parentId, setParentId] = useState<number | ''>('');
  const [monthlyBudget, setMonthlyBudget] = useState('');

  // Filter & view state
  const [search, setSearch] = useState('');
  const [flowFilter, setFlowFilter] = useState<'' | FlowType>('');
  const [usageFilter, setUsageFilter] = useState<UsageFilter>('ALL');
  const [viewMode, setViewMode] = useState<'TREE' | 'FLAT'>('TREE');

  // Quick merge bar state
  const [mergeSource, setMergeSource] = useState<number | ''>('');
  const [mergeTarget, setMergeTarget] = useState<number | ''>('');
  const [sumBudgets, setSumBudgets] = useState(false);

  // Duplicate cluster target selection map
  const [clusterTargets, setClusterTargets] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);

  // Multi-select bulk actions
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkMergeTargetId, setBulkMergeTargetId] = useState<number | ''>('');
  const [bulkParentId, setBulkParentId] = useState<string>('TOP');
  const [bulkFlowType, setBulkFlowType] = useState<FlowType>('EXPENSE');

  // Edit modal
  const [editTarget, setEditTarget] = useState<CategoryWithStats | null>(null);
  const [editNameEn, setEditNameEn] = useState('');
  const [editNameFa, setEditNameFa] = useState('');
  const [editNameTr, setEditNameTr] = useState('');
  const [editFlowType, setEditFlowType] = useState<FlowType>('EXPENSE');
  const [editParentId, setEditParentId] = useState<number | ''>('');
  const [editBudget, setEditBudget] = useState('');

  // Delete / Reassign modal
  const [deleteTarget, setDeleteTarget] = useState<CategoryWithStats | null>(null);
  const [reassignId, setReassignId] = useState<number | ''>('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [list, dups] = await Promise.all([
        window.jibamApi.categories.listWithStats(),
        window.jibamApi.categories.detectDuplicates(),
      ]);
      setCategories(list);
      setDuplicates(dups);
      setClusterTargets((prev) => {
        const next: Record<string, number> = {};
        for (const cl of dups) {
          const validPrev = prev[cl.id] && cl.categories.some((c) => c.id === prev[cl.id]);
          next[cl.id] = validPrev ? prev[cl.id] : cl.suggestedTargetId;
        }
        return next;
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTick]);

  const getLocalizedName = useCallback(
    (c: Pick<CategoryWithStats, 'name_en' | 'name_fa' | 'name_tr'>) => {
      if (settings.ui_language === 'fa') return c.name_fa || c.name_en;
      if (settings.ui_language === 'tr') return c.name_tr || c.name_en;
      return c.name_en;
    },
    [settings.ui_language]
  );

  const fmt = (v: number) => formatMoney(v, settings.base_currency, settings.ui_language);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const kpis = useMemo(() => {
    const expenseCount = categories.filter((c) => c.flow_type === 'EXPENSE').length;
    const incomeCount = categories.filter((c) => c.flow_type === 'INCOME').length;
    return {
      total: categories.length,
      expenseCount,
      incomeCount,
      duplicateClusters: duplicates.length,
    };
  }, [categories, duplicates]);

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories.filter((c) => {
      if (flowFilter && c.flow_type !== flowFilter) return false;
      if (usageFilter === 'USED' && c.tx_count === 0) return false;
      if (usageFilter === 'UNUSED' && c.tx_count > 0) return false;
      if (usageFilter === 'BUDGETED' && !(c.monthly_budget && c.monthly_budget > 0)) return false;
      if (q) {
        const match =
          c.name_en.toLowerCase().includes(q) ||
          c.name_fa.toLowerCase().includes(q) ||
          c.name_tr.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [categories, search, flowFilter, usageFilter]);

  // Build ordered hierarchy rows with depth when viewMode === 'TREE'
  const displayRows = useMemo(() => {
    if (viewMode === 'FLAT') {
      return filteredCategories.map((c) => ({ cat: c, depth: 0 }));
    }
    const visibleIds = new Set(filteredCategories.map((c) => c.id));
    const childrenMap = new Map<number | null, CategoryWithStats[]>();
    for (const c of filteredCategories) {
      const effectiveParent = c.parent_id != null && visibleIds.has(c.parent_id) ? c.parent_id : null;
      const list = childrenMap.get(effectiveParent) ?? [];
      list.push(c);
      childrenMap.set(effectiveParent, list);
    }

    const sortList = (list: CategoryWithStats[]) =>
      list.sort((a, b) => {
        if (a.flow_type !== b.flow_type) return a.flow_type.localeCompare(b.flow_type);
        return getLocalizedName(a).localeCompare(getLocalizedName(b));
      });

    const out: Array<{ cat: CategoryWithStats; depth: number }> = [];
    const visited = new Set<number>();
    const walk = (pid: number | null, depth: number) => {
      const kids = sortList([...(childrenMap.get(pid) ?? [])]);
      for (const kid of kids) {
        if (visited.has(kid.id)) continue;
        visited.add(kid.id);
        out.push({ cat: kid, depth });
        walk(kid.id, depth + 1);
      }
    };
    walk(null, 0);
    // Safety fallback for any disconnected nodes
    for (const c of filteredCategories) {
      if (!visited.has(c.id)) out.push({ cat: c, depth: 0 });
    }
    return out;
  }, [filteredCategories, viewMode, getLocalizedName]);

  const selectedList = useMemo(
    () => categories.filter((c) => selectedIds.has(c.id)),
    [categories, selectedIds]
  );

  // Descendant helper for Edit modal to prevent cycles in parent dropdown
  const getDescendantIds = useCallback(
    (rootId: number): Set<number> => {
      const desc = new Set<number>([rootId]);
      let added = true;
      while (added) {
        added = false;
        for (const c of categories) {
          if (c.parent_id != null && desc.has(c.parent_id) && !desc.has(c.id)) {
            desc.add(c.id);
            added = true;
          }
        }
      }
      return desc;
    },
    [categories]
  );

  const editExcludedParentIds = useMemo(
    () => (editTarget ? getDescendantIds(editTarget.id) : new Set<number>()),
    [editTarget, getDescendantIds]
  );

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    const allSelected =
      displayRows.length > 0 && displayRows.every((r) => selectedIds.has(r.cat.id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(displayRows.map((r) => r.cat.id)));
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const primary = nameEn.trim();
    if (!primary) return;
    setNotice(null);
    try {
      await window.jibamApi.categories.create({
        name_en: primary,
        name_fa: nameFa.trim() || primary,
        name_tr: nameTr.trim() || primary,
        parent_id: parentId === '' ? null : Number(parentId),
        flow_type: flowType,
        monthly_budget: Number(monthlyBudget) || 0,
      });
      setNameEn('');
      setNameFa('');
      setNameTr('');
      setParentId('');
      setMonthlyBudget('');
      setNotice({ text: t('categories.createdSuccess', { name: primary }) });
      await loadData();
      onRefresh();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    }
  };

  const openEdit = (c: CategoryWithStats) => {
    setEditTarget(c);
    setEditNameEn(c.name_en);
    setEditNameFa(c.name_fa);
    setEditNameTr(c.name_tr);
    setEditFlowType(c.flow_type);
    setEditParentId(c.parent_id ?? '');
    setEditBudget(c.monthly_budget ? String(c.monthly_budget) : '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !editNameEn.trim()) return;
    setNotice(null);
    try {
      await window.jibamApi.categories.update(editTarget.id, {
        name_en: editNameEn.trim(),
        name_fa: editNameFa.trim() || editNameEn.trim(),
        name_tr: editNameTr.trim() || editNameEn.trim(),
        flow_type: editFlowType,
        parent_id: editParentId === '' ? null : Number(editParentId),
        monthly_budget: Number(editBudget) || 0,
      });
      setEditTarget(null);
      setNotice({ text: t('categories.updatedSuccess') });
      await loadData();
      onRefresh();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    }
  };

  const handleQuickMerge = async () => {
    if (!mergeSource || !mergeTarget || mergeSource === mergeTarget) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await window.jibamApi.categories.merge(
        [Number(mergeSource)],
        Number(mergeTarget),
        { sumBudgets }
      );
      setMergeSource('');
      setMergeTarget('');
      setNotice({
        text: t('categories.mergedSuccess', {
          merged: res.mergedCount,
          target: getLocalizedName(res.target as CategoryWithStats),
          txs: res.reassignedTransactions,
        }),
      });
      await loadData();
      onRefresh();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleMergeCluster = async (cluster: DuplicateCategoryCluster) => {
    const targetId = clusterTargets[cluster.id] ?? cluster.suggestedTargetId;
    const sourceIds = cluster.categories.map((c) => c.id).filter((id) => id !== targetId);
    if (sourceIds.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await window.jibamApi.categories.merge(sourceIds, targetId, { sumBudgets });
      setNotice({
        text: t('categories.mergedSuccess', {
          merged: res.mergedCount,
          target: getLocalizedName(res.target as CategoryWithStats),
          txs: res.reassignedTransactions,
        }),
      });
      setSelectedIds(new Set());
      await loadData();
      onRefresh();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleBulkMerge = async () => {
    if (selectedIds.size < 2) return;
    const targetId =
      bulkMergeTargetId && selectedIds.has(Number(bulkMergeTargetId))
        ? Number(bulkMergeTargetId)
        : selectedList[0]?.id;
    if (!targetId) return;
    const sourceIds = Array.from(selectedIds).filter((id) => id !== targetId);
    setBusy(true);
    setNotice(null);
    try {
      const res = await window.jibamApi.categories.merge(sourceIds, targetId, { sumBudgets });
      setSelectedIds(new Set());
      setBulkMergeTargetId('');
      setNotice({
        text: t('categories.mergedSuccess', {
          merged: res.mergedCount,
          target: getLocalizedName(res.target as CategoryWithStats),
          txs: res.reassignedTransactions,
        }),
      });
      await loadData();
      onRefresh();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleBulkMoveParent = async () => {
    if (selectedIds.size === 0) return;
    const targetParent = bulkParentId === 'TOP' ? null : Number(bulkParentId);
    setBusy(true);
    setNotice(null);
    try {
      for (const id of Array.from(selectedIds)) {
        if (targetParent !== null && id === targetParent) continue;
        await window.jibamApi.categories.update(id, { parent_id: targetParent });
      }
      setSelectedIds(new Set());
      setNotice({ text: t('categories.updatedSuccess') });
      await loadData();
      onRefresh();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleBulkApplyFlow = async () => {
    if (selectedIds.size === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      await Promise.all(
        Array.from(selectedIds).map((id) =>
          window.jibamApi.categories.update(id, { flow_type: bulkFlowType })
        )
      );
      setSelectedIds(new Set());
      setNotice({ text: t('categories.updatedSuccess') });
      await loadData();
      onRefresh();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      for (const id of Array.from(selectedIds)) {
        await window.jibamApi.categories.delete(id, null);
      }
      setSelectedIds(new Set());
      setNotice({ text: t('categories.deletedSuccess') });
      await loadData();
      onRefresh();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    setNotice(null);
    try {
      await window.jibamApi.categories.delete(
        deleteTarget.id,
        reassignId === '' ? null : Number(reassignId)
      );
      setDeleteTarget(null);
      setReassignId('');
      setNotice({ text: t('categories.deletedSuccess') });
      await loadData();
      onRefresh();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(false);
    }
  };

  const reasonLabel = (reason: DuplicateCategoryCluster['reason']) => {
    if (reason === 'EXACT_MATCH') return t('categories.reasonExact');
    if (reason === 'SUBSTRING_MATCH') return t('categories.reasonSubstring');
    return t('categories.reasonSimilar');
  };

  return (
    <div className="space-y-6">
      {/* Header & KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>{t('categories.totalCategories')}</span>
            <Tag className="h-4 w-4 text-brand-600" />
          </div>
          <div className="mt-1.5 text-xl font-bold tabular-nums text-slate-900">{kpis.total}</div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">{t('categories.expenseCount')}</div>
          <div className="mt-1.5 text-xl font-bold tabular-nums text-rose-600">
            {kpis.expenseCount}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">{t('categories.incomeCount')}</div>
          <div className="mt-1.5 text-xl font-bold tabular-nums text-emerald-600">
            {kpis.incomeCount}
          </div>
        </div>

        <div
          className={`rounded-2xl border p-4 shadow-sm ${
            kpis.duplicateClusters > 0
              ? 'border-amber-200 bg-amber-50'
              : 'border-emerald-200 bg-emerald-50'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-600">
            <span>{t('categories.duplicatesFound')}</span>
            {kpis.duplicateClusters > 0 ? (
              <Sparkles className="h-4 w-4 text-amber-600" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            )}
          </div>
          <div
            className={`mt-1.5 text-xl font-bold tabular-nums ${
              kpis.duplicateClusters > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {kpis.duplicateClusters}
          </div>
        </div>
      </div>

      {/* Status Notice */}
      {notice && (
        <div
          className={`flex items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-sm ${
            notice.isError
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.isError ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Smart Duplicate Detector Panel */}
      {duplicates.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                <Sparkles className="h-4 w-4 text-amber-600" />
                <span>{t('categories.duplicatesBannerTitle')}</span>
                <span className="rounded-full bg-amber-200 px-2 py-0.5 text-xs font-bold text-amber-900 tabular-nums">
                  {duplicates.length}
                </span>
              </h3>
              <p className="mt-0.5 text-xs text-amber-800">{t('categories.duplicatesBannerHint')}</p>
            </div>

            <label className="flex items-center gap-1.5 text-xs font-medium text-amber-900">
              <input
                type="checkbox"
                checked={sumBudgets}
                onChange={(e) => setSumBudgets(e.target.checked)}
              />
              <span>{t('categories.sumBudgets')}</span>
            </label>
          </div>

          <div className="space-y-2.5">
            {duplicates.map((cl) => (
              <div
                key={cl.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200/80 bg-white p-3.5"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                      {reasonLabel(cl.reason)} ({Math.round(cl.score * 100)}%)
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      {cl.categories[0]?.flow_type === 'INCOME'
                        ? t('categories.flowIncome')
                        : t('categories.flowExpense')}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {cl.categories.map((cat) => {
                      const isTarget =
                        (clusterTargets[cl.id] ?? cl.suggestedTargetId) === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() =>
                            setClusterTargets((prev) => ({ ...prev, [cl.id]: cat.id }))
                          }
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition ${
                            isTarget
                              ? 'border-brand-400 bg-brand-50 font-semibold text-brand-700'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span>{getLocalizedName(cat)}</span>
                          <span className="text-[10px] opacity-70 tabular-nums">
                            ({cat.tx_count})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-500">{t('categories.keepTarget')}:</span>
                  <select
                    value={clusterTargets[cl.id] ?? cl.suggestedTargetId}
                    onChange={(e) =>
                      setClusterTargets((prev) => ({ ...prev, [cl.id]: Number(e.target.value) }))
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
                  >
                    {cl.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {getLocalizedName(c)} ({c.tx_count})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleMergeCluster(cl)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-900 disabled:opacity-50"
                  >
                    <GitMerge className="h-3.5 w-3.5" />
                    <span>{t('categories.mergeCluster')}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add Category Form */}
      <form
        onSubmit={handleCreate}
        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-800">{t('categories.addCategory')}</h3>
          <button
            type="button"
            onClick={() => setShowMultilingual((v) => !v)}
            className="text-xs font-medium text-brand-600 hover:underline"
          >
            {showMultilingual ? '− EN / FA / TR' : '+ EN / FA / TR'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            type="text"
            value={nameEn}
            onChange={(e) => setNameEn(e.target.value)}
            placeholder={t('categories.nameEn')}
            required
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />

          <select
            value={flowType}
            onChange={(e) => setFlowType(e.target.value as FlowType)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="EXPENSE">{t('categories.flowExpense')}</option>
            <option value="INCOME">{t('categories.flowIncome')}</option>
          </select>

          <select
            value={parentId}
            onChange={(e) => setParentId(e.target.value ? Number(e.target.value) : '')}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">{t('categories.topLevel')}</option>
            {categories
              .filter((c) => c.flow_type === flowType)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {getLocalizedName(c)}
                </option>
              ))}
          </select>

          <input
            type="number"
            step="any"
            min="0"
            value={monthlyBudget}
            onChange={(e) => setMonthlyBudget(e.target.value)}
            placeholder={`${t('categories.monthlyBudget')} (${settings.base_currency})`}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
          />

          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            <Plus className="h-4 w-4" />
            <span>{t('categories.addCategory')}</span>
          </button>
        </div>

        {showMultilingual && (
          <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
            <input
              type="text"
              dir="rtl"
              value={nameFa}
              onChange={(e) => setNameFa(e.target.value)}
              placeholder={t('categories.nameFa')}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="text"
              value={nameTr}
              onChange={(e) => setNameTr(e.target.value)}
              placeholder={t('categories.nameTr')}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        )}
      </form>

      {/* Filter Toolbar + Quick Merge Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('categories.searchPlaceholder')}
              className="w-52 rounded-xl border border-slate-300 py-1.5 pe-3 ps-9 text-sm"
            />
          </div>

          <select
            value={flowFilter}
            onChange={(e) => setFlowFilter(e.target.value as '' | FlowType)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">
              {t('common.all')} ({t('categories.flowType')})
            </option>
            <option value="EXPENSE">{t('categories.flowExpense')}</option>
            <option value="INCOME">{t('categories.flowIncome')}</option>
          </select>

          <select
            value={usageFilter}
            onChange={(e) => setUsageFilter(e.target.value as UsageFilter)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="ALL">{t('categories.usageAll')}</option>
            <option value="USED">{t('categories.usageUsed')}</option>
            <option value="UNUSED">{t('categories.usageUnused')}</option>
            <option value="BUDGETED">{t('categories.usageBudgeted')}</option>
          </select>

          <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('TREE')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
                viewMode === 'TREE'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FolderTree className="h-3.5 w-3.5" />
              <span>{t('categories.treeView')}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('FLAT')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
                viewMode === 'FLAT'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span>{t('categories.flatView')}</span>
            </button>
          </div>
        </div>

        {/* Quick 1-to-1 Merge */}
        {categories.length >= 2 && (
          <div className="flex flex-wrap items-center gap-2">
            <GitMerge className="h-4 w-4 text-slate-500" />
            <select
              value={mergeSource}
              onChange={(e) => setMergeSource(e.target.value ? Number(e.target.value) : '')}
              className="max-w-[160px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">{t('categories.mergeSource')}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {getLocalizedName(c)} ({c.tx_count})
                </option>
              ))}
            </select>
            <span className="text-slate-400">→</span>
            <select
              value={mergeTarget}
              onChange={(e) => setMergeTarget(e.target.value ? Number(e.target.value) : '')}
              className="max-w-[160px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">{t('categories.mergeTarget')}</option>
              {categories
                .filter((c) => c.id !== mergeSource)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {getLocalizedName(c)} ({c.tx_count})
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={busy || !mergeSource || !mergeTarget || mergeSource === mergeTarget}
              onClick={() => void handleQuickMerge()}
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-900 disabled:opacity-40"
            >
              {t('categories.mergeSelected')}
            </button>
          </div>
        )}
      </div>

      {/* Floating Sticky Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-300 bg-brand-50/95 px-4 py-3 shadow-lg ring-1 ring-brand-200/80 backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-brand-800">
            <span className="rounded-full bg-brand-600 px-2.5 py-0.5 text-white tabular-nums">
              {t('entities.selectedCount', { count: selectedIds.size })}
            </span>
            <span className="max-w-[220px] truncate font-normal text-brand-700">
              {selectedList
                .slice(0, 3)
                .map((c) => getLocalizedName(c))
                .join(', ')}
              {selectedList.length > 3 ? ` +${selectedList.length - 3}` : ''}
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
            {/* Bulk Move Parent */}
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-600">{t('categories.bulkMoveParent')}:</span>
              <select
                value={bulkParentId}
                onChange={(e) => setBulkParentId(e.target.value)}
                className="max-w-[150px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                <option value="TOP">{t('categories.topLevel')}</option>
                {categories
                  .filter((c) => !selectedIds.has(c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {getLocalizedName(c)}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBulkMoveParent()}
                className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {t('categories.bulkApplyParent')}
              </button>
            </div>

            {/* Bulk Flow Type */}
            <div className="flex items-center gap-1.5 border-s border-brand-200 ps-2">
              <span className="text-xs text-slate-600">{t('categories.bulkFlowType')}:</span>
              <select
                value={bulkFlowType}
                onChange={(e) => setBulkFlowType(e.target.value as FlowType)}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                <option value="EXPENSE">{t('categories.flowExpense')}</option>
                <option value="INCOME">{t('categories.flowIncome')}</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBulkApplyFlow()}
                className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {t('categories.bulkApplyFlow')}
              </button>
            </div>

            {/* Bulk Merge (2+ selected) */}
            {selectedIds.size >= 2 && (
              <div className="flex items-center gap-1.5 border-s border-brand-200 ps-2">
                <GitMerge className="h-3.5 w-3.5 text-brand-700" />
                <span className="text-xs text-slate-600">{t('categories.bulkMergeInto')}:</span>
                <select
                  value={bulkMergeTargetId || selectedList[0]?.id || ''}
                  onChange={(e) => setBulkMergeTargetId(Number(e.target.value))}
                  className="max-w-[150px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  {selectedList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {getLocalizedName(c)} ({c.tx_count})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleBulkMerge()}
                  className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-900 disabled:opacity-50"
                >
                  {t('categories.mergeSelected')}
                </button>
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleBulkDelete()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t('categories.bulkDelete')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Categories Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="w-10 px-4 py-3 text-center">
                  <input
                    type="checkbox"
                    checked={
                      displayRows.length > 0 &&
                      displayRows.every((r) => selectedIds.has(r.cat.id))
                    }
                    onChange={toggleSelectAll}
                  />
                </th>
                <th className="px-4 py-3 text-start">{t('entities.name')}</th>
                <th className="px-4 py-3 text-start">{t('categories.flowType')}</th>
                <th className="px-4 py-3 text-start">{t('categories.parentCategory')}</th>
                <th className="px-4 py-3 text-end">{t('categories.txCount')}</th>
                <th className="px-4 py-3 text-end">{t('categories.totalVolume')}</th>
                <th className="px-4 py-3 text-end">{t('categories.monthlyBudget')}</th>
                <th className="px-4 py-3 text-end">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    {t('common.loading')}
                  </td>
                </tr>
              ) : displayRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    {t('categories.noCategoriesMatch')}
                  </td>
                </tr>
              ) : (
                displayRows.map(({ cat, depth }) => {
                  const parentCat = cat.parent_id ? catMap.get(cat.parent_id) : null;
                  const primaryName = getLocalizedName(cat);
                  const altNames = Array.from(
                    new Set([cat.name_en, cat.name_fa, cat.name_tr].filter((n) => n && n !== primaryName))
                  );
                  return (
                    <tr
                      key={cat.id}
                      className={`transition hover:bg-slate-50 ${
                        selectedIds.has(cat.id) ? 'bg-brand-50/40' : ''
                      }`}
                    >
                      <td className="px-4 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(cat.id)}
                          onChange={() => toggleSelect(cat.id)}
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <div
                          className="flex items-center gap-2"
                          style={{ paddingInlineStart: `${depth * 20}px` }}
                        >
                          {depth > 0 && (
                            <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900">{primaryName}</span>
                              {cat.child_count > 0 && (
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                  {cat.child_count} {t('categories.subcategories')}
                                </span>
                              )}
                            </div>
                            {altNames.length > 0 && (
                              <div className="truncate text-[11px] text-slate-400">
                                {altNames.join(' • ')}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            cat.flow_type === 'INCOME'
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-rose-100 text-rose-700'
                          }`}
                        >
                          {cat.flow_type === 'INCOME'
                            ? t('categories.flowIncome')
                            : t('categories.flowExpense')}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">
                        {parentCat ? (
                          <span className="rounded-lg bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                            {getLocalizedName(parentCat)}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-end font-semibold tabular-nums text-slate-800">
                        {cat.tx_count > 0 ? (
                          <button
                            type="button"
                            onClick={() => onViewInTransactions(cat.id)}
                            className="inline-flex items-center gap-1 text-brand-600 hover:underline"
                          >
                            <span>{cat.tx_count.toLocaleString()}</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-end font-semibold tabular-nums text-slate-800">
                        {cat.total_base > 0 ? fmt(cat.total_base) : <span className="text-slate-400">—</span>}
                      </td>
                      <td className="px-4 py-2.5 text-end text-xs tabular-nums text-slate-700">
                        {cat.monthly_budget && cat.monthly_budget > 0 ? (
                          <span className="rounded-lg bg-brand-50 px-2 py-0.5 font-semibold text-brand-700">
                            {fmt(cat.monthly_budget)}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-end">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenReportForCategory(cat.id)}
                            title={t('categories.viewReport')}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-brand-50 hover:text-brand-600"
                          >
                            <BarChart3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(cat)}
                            title={t('common.edit')}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-brand-600"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteTarget(cat);
                              setReassignId('');
                            }}
                            title={t('common.delete')}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Category Modal */}
      {editTarget && (
        <div
          onClick={() => setEditTarget(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-semibold text-slate-900">
                {t('categories.editCategory')}
              </h4>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('categories.nameEn')}
                </label>
                <input
                  type="text"
                  required
                  value={editNameEn}
                  onChange={(e) => setEditNameEn(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('categories.nameFa')}
                </label>
                <input
                  type="text"
                  dir="rtl"
                  value={editNameFa}
                  onChange={(e) => setEditNameFa(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('categories.nameTr')}
                </label>
                <input
                  type="text"
                  value={editNameTr}
                  onChange={(e) => setEditNameTr(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('categories.flowType')}
                </label>
                <select
                  value={editFlowType}
                  onChange={(e) => setEditFlowType(e.target.value as FlowType)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="EXPENSE">{t('categories.flowExpense')}</option>
                  <option value="INCOME">{t('categories.flowIncome')}</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('categories.monthlyBudget')} ({settings.base_currency})
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={editBudget}
                  onChange={(e) => setEditBudget(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('categories.parentCategory')}
                </label>
                <select
                  value={editParentId}
                  onChange={(e) => setEditParentId(e.target.value ? Number(e.target.value) : '')}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">{t('categories.topLevel')}</option>
                  {categories
                    .filter((c) => !editExcludedParentIds.has(c.id))
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {getLocalizedName(c)} ({c.flow_type === 'INCOME' ? t('categories.flowIncome') : t('categories.flowExpense')})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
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

      {/* Safe Delete / Reassign Modal */}
      {deleteTarget && (
        <div
          onClick={() => setDeleteTarget(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center gap-2.5 text-rose-600">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h4 className="text-base font-semibold text-slate-900">
                {t('categories.deleteCategory')}: {getLocalizedName(deleteTarget)}
              </h4>
            </div>

            <p className="text-sm text-slate-600">
              {t('categories.deleteHint', { count: deleteTarget.tx_count })}
            </p>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('categories.reassignTo')}
              </label>
              <select
                value={reassignId}
                onChange={(e) => setReassignId(e.target.value ? Number(e.target.value) : '')}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">{t('categories.leaveUncategorized')}</option>
                {categories
                  .filter((c) => c.id !== deleteTarget.id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {getLocalizedName(c)}
                    </option>
                  ))}
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmDelete()}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {t('common.delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
