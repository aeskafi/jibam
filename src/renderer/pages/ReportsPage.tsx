import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FileText,
  FileSpreadsheet,
  FileCode2,
  FileJson,
  Table2,
  Copy,
  CheckCircle2,
  AlertTriangle,
  Search,
  RotateCcw,
  SlidersHorizontal,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  BarChart3,
  Columns3,
  Pencil,
  X,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { formatMoney, SUPPORTED_CURRENCIES } from '../../shared/currencies';
import { formatDisplayDate, getMonthLabel } from '../../shared/calendar';
import { SmartDatePicker } from '../components/SmartDatePicker';
import type {
  AppSettings,
  Category,
  Entity,
  ReportAmountMode,
  ReportExportFormat,
  ReportFilter,
  ReportGroupBy,
  ReportGroupRow,
  ReportResult,
  ReportSortDir,
  ReportSortField,
  SettlementStatus,
  Transaction,
  TxType,
  WalletWithBalance,
} from '../../shared/types';

interface ReportsPageProps {
  wallets: WalletWithBalance[];
  categories: Category[];
  entities: Entity[];
  settings: AppSettings;
  refreshTick?: number;
  initialFilter?: ReportFilter | null;
  onConsumeInitialFilter?: () => void;
  onEditTx: (tx: Transaction) => void;
}

type DatePreset =
  | 'ALL_TIME'
  | 'THIS_MONTH'
  | 'LAST_MONTH'
  | 'LAST_3_MONTHS'
  | 'LAST_6_MONTHS'
  | 'YTD'
  | 'LAST_YEAR'
  | 'CUSTOM';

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

const ALL_COLUMNS = [
  'tx_date',
  'tx_type',
  'entity_name',
  'category_name',
  'source_wallet_name',
  'target_wallet_name',
  'original_amount',
  'original_currency',
  'base_amount',
  'fx_rate_used',
  'split_person_name',
  'split_amount',
  'settlement_status',
  'notes',
] as const;

const DEFAULT_VISIBLE_COLUMNS = [
  'tx_date',
  'tx_type',
  'entity_name',
  'category_name',
  'source_wallet_name',
  'original_amount',
  'base_amount',
  'notes',
];

function computePresetDates(preset: DatePreset): { startDate: string; endDate: string } {
  const now = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();

  switch (preset) {
    case 'THIS_MONTH':
      return {
        startDate: iso(new Date(Date.UTC(y, m, 1))),
        endDate: iso(new Date(Date.UTC(y, m + 1, 0))),
      };
    case 'LAST_MONTH':
      return {
        startDate: iso(new Date(Date.UTC(y, m - 1, 1))),
        endDate: iso(new Date(Date.UTC(y, m, 0))),
      };
    case 'LAST_3_MONTHS':
      return {
        startDate: iso(new Date(Date.UTC(y, m - 2, 1))),
        endDate: iso(now),
      };
    case 'LAST_6_MONTHS':
      return {
        startDate: iso(new Date(Date.UTC(y, m - 5, 1))),
        endDate: iso(now),
      };
    case 'YTD':
      return {
        startDate: `${y}-01-01`,
        endDate: iso(now),
      };
    case 'LAST_YEAR':
      return {
        startDate: `${y - 1}-01-01`,
        endDate: `${y - 1}-12-31`,
      };
    default:
      return { startDate: '', endDate: '' };
  }
}

interface MultiDropdownProps {
  label: string;
  options: Array<{ value: string; label: string; sub?: string }>;
  selected: string[];
  onChange: (next: string[]) => void;
  searchable?: boolean;
  extraFooter?: React.ReactNode;
}

const MultiSelectDropdown: React.FC<MultiDropdownProps> = ({
  label,
  options,
  selected,
  onChange,
  searchable = false,
  extraFooter,
}) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(term) || (o.sub && o.sub.toLowerCase().includes(term))
    );
  }, [options, q]);

  const toggle = (val: string) => {
    if (selected.includes(val)) {
      onChange(selected.filter((x) => x !== val));
    } else {
      onChange([...selected, val]);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
          selected.length > 0
            ? 'border-brand-300 bg-brand-50 text-brand-700'
            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
        }`}
      >
        <span>{label}</span>
        {selected.length > 0 && (
          <span className="rounded-full bg-brand-600 px-1.5 py-0.2 text-[10px] font-bold text-white tabular-nums">
            {selected.length}
          </span>
        )}
        <ChevronDown className="h-3.5 w-3.5 opacity-60" />
      </button>

      {open && (
        <div className="absolute start-0 top-full z-40 mt-1.5 w-64 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xl">
          {searchable && (
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute start-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="..."
                className="w-full rounded-lg border border-slate-300 py-1 pe-2 ps-7 text-xs"
              />
            </div>
          )}
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="mb-1.5 w-full rounded-lg bg-slate-100 px-2 py-1 text-start text-[11px] font-medium text-slate-600 hover:bg-slate-200"
            >
              Clear ({selected.length})
            </button>
          )}
          <div className="max-h-56 space-y-0.5 overflow-y-auto">
            {filtered.map((opt) => (
              <label
                key={opt.value}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-slate-50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={selected.includes(opt.value)}
                    onChange={() => toggle(opt.value)}
                  />
                  <span className="truncate text-slate-800">{opt.label}</span>
                </span>
                {opt.sub && <span className="shrink-0 text-[10px] text-slate-400">{opt.sub}</span>}
              </label>
            ))}
          </div>
          {extraFooter && (
            <div className="mt-2 border-t border-slate-100 pt-2">{extraFooter}</div>
          )}
        </div>
      )}
    </div>
  );
};

export const ReportsPage: React.FC<ReportsPageProps> = ({
  wallets,
  categories,
  entities,
  settings,
  refreshTick = 0,
  initialFilter,
  onConsumeInitialFilter,
  onEditTx,
}) => {
  const { t } = useTranslation();

  // Filter state
  const [datePreset, setDatePreset] = useState<DatePreset>('ALL_TIME');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [amountMode, setAmountMode] = useState<ReportAmountMode>('BASE');
  const [search, setSearch] = useState('');
  const [walletIds, setWalletIds] = useState<number[]>([]);
  const [categoryIds, setCategoryIds] = useState<number[]>([]);
  const [includeSubcategories, setIncludeSubcategories] = useState(true);
  const [includeUncategorized, setIncludeUncategorized] = useState(false);
  const [entityIds, setEntityIds] = useState<number[]>([]);
  const [txTypes, setTxTypes] = useState<TxType[]>([]);
  const [currencies, setCurrencies] = useState<string[]>([]);
  const [settlementStatus, setSettlementStatus] = useState<'' | SettlementStatus>('');
  const [onlySplits, setOnlySplits] = useState(false);
  const [sortBy, setSortBy] = useState<ReportSortField>('tx_date');
  const [sortDir, setSortDir] = useState<ReportSortDir>('DESC');

  // View & Export configuration
  const [reportTitle, setReportTitle] = useState('');
  const [groupBy, setGroupBy] = useState<ReportGroupBy>('NONE');
  const [visibleCols, setVisibleCols] = useState<string[]>(DEFAULT_VISIBLE_COLUMNS);
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('landscape');
  const [includeBreakdowns, setIncludeBreakdowns] = useState(true);
  const [showChart, setShowChart] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(100);

  // Query results & status
  const [result, setResult] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<ReportExportFormat | null>(null);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const colMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!colMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (colMenuRef.current && !colMenuRef.current.contains(e.target as Node)) {
        setColMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [colMenuOpen]);

  // Apply incoming filter handoff (e.g. from CategoriesPage or LedgerPage)
  useEffect(() => {
    if (!initialFilter) return;
    setStartDate(initialFilter.startDate ?? '');
    setEndDate(initialFilter.endDate ?? '');
    setDatePreset(initialFilter.startDate || initialFilter.endDate ? 'CUSTOM' : 'ALL_TIME');
    setMinAmount(initialFilter.minAmount != null ? String(initialFilter.minAmount) : '');
    setMaxAmount(initialFilter.maxAmount != null ? String(initialFilter.maxAmount) : '');
    setAmountMode(initialFilter.amountMode ?? 'BASE');
    setSearch(initialFilter.search ?? '');
    setWalletIds(initialFilter.walletIds ?? []);
    setCategoryIds(initialFilter.categoryIds ?? []);
    setIncludeUncategorized(Boolean(initialFilter.includeUncategorized));
    setIncludeSubcategories(initialFilter.includeSubcategories ?? true);
    setEntityIds(initialFilter.entityIds ?? []);
    setTxTypes(initialFilter.txTypes ?? []);
    setCurrencies(initialFilter.currencies ?? []);
    setSettlementStatus(initialFilter.settlementStatus ?? '');
    setOnlySplits(Boolean(initialFilter.onlySplits));
    setGroupBy('NONE');
    onConsumeInitialFilter?.();
  }, [initialFilter, onConsumeInitialFilter]);

  const activeFilter: ReportFilter = useMemo(() => {
    const parsedMin = minAmount.trim() !== '' ? Number(minAmount) : undefined;
    const parsedMax = maxAmount.trim() !== '' ? Number(maxAmount) : undefined;
    return {
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      minAmount: parsedMin !== undefined && Number.isFinite(parsedMin) ? parsedMin : undefined,
      maxAmount: parsedMax !== undefined && Number.isFinite(parsedMax) ? parsedMax : undefined,
      amountMode,
      walletIds: walletIds.length > 0 ? walletIds : undefined,
      categoryIds: categoryIds.length > 0 ? categoryIds : undefined,
      includeSubcategories,
      includeUncategorized: includeUncategorized || undefined,
      entityIds: entityIds.length > 0 ? entityIds : undefined,
      txTypes: txTypes.length > 0 ? txTypes : undefined,
      currencies: currencies.length > 0 ? currencies : undefined,
      settlementStatus: settlementStatus || undefined,
      onlySplits: onlySplits || undefined,
      search: search.trim() || undefined,
      sortBy,
      sortDir,
    };
  }, [
    startDate,
    endDate,
    minAmount,
    maxAmount,
    amountMode,
    walletIds,
    categoryIds,
    includeSubcategories,
    includeUncategorized,
    entityIds,
    txTypes,
    currencies,
    settlementStatus,
    onlySplits,
    search,
    sortBy,
    sortDir,
  ]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (startDate || endDate) n++;
    if (minAmount.trim() !== '' || maxAmount.trim() !== '') n++;
    if (search.trim()) n++;
    if (walletIds.length > 0) n++;
    if (categoryIds.length > 0 || includeUncategorized) n++;
    if (entityIds.length > 0) n++;
    if (txTypes.length > 0) n++;
    if (currencies.length > 0) n++;
    if (settlementStatus) n++;
    if (onlySplits) n++;
    return n;
  }, [
    startDate,
    endDate,
    minAmount,
    maxAmount,
    search,
    walletIds,
    categoryIds,
    includeUncategorized,
    entityIds,
    txTypes,
    currencies,
    settlementStatus,
    onlySplits,
  ]);

  // Query live report from SQLite whenever filters or ledger data change
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      window.jibamApi.reports
        .query(activeFilter)
        .then((res) => {
          if (!cancelled) {
            setResult(res);
            setLoading(false);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setToast({ text: err instanceof Error ? err.message : String(err), isError: true });
            setLoading(false);
          }
        });
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeFilter, refreshTick]);

  useEffect(() => {
    setPage(1);
  }, [activeFilter, groupBy, pageSize]);

  const applyDatePreset = (preset: DatePreset) => {
    setDatePreset(preset);
    if (preset === 'CUSTOM') return;
    const { startDate: s, endDate: e } = computePresetDates(preset);
    setStartDate(s);
    setEndDate(e);
  };

  const resetAllFilters = () => {
    setDatePreset('ALL_TIME');
    setStartDate('');
    setEndDate('');
    setMinAmount('');
    setMaxAmount('');
    setAmountMode('BASE');
    setSearch('');
    setWalletIds([]);
    setCategoryIds([]);
    setIncludeSubcategories(true);
    setIncludeUncategorized(false);
    setEntityIds([]);
    setTxTypes([]);
    setCurrencies([]);
    setSettlementStatus('');
    setOnlySplits(false);
  };

  const getLocalizedCat = useCallback(
    (c: Pick<Category, 'name_en' | 'name_fa' | 'name_tr'>) =>
      settings.ui_language === 'fa'
        ? c.name_fa || c.name_en
        : settings.ui_language === 'tr'
        ? c.name_tr || c.name_en
        : c.name_en,
    [settings.ui_language]
  );

  const fmt = useCallback(
    (v: number, curr = settings.base_currency) => formatMoney(v, curr, settings.ui_language),
    [settings.base_currency, settings.ui_language]
  );

  const handleSort = (field: ReportSortField) => {
    if (sortBy === field) {
      setSortDir((d) => (d === 'DESC' ? 'ASC' : 'DESC'));
    } else {
      setSortBy(field);
      setSortDir('DESC');
    }
  };

  const renderSortIcon = (field: ReportSortField) => {
    if (sortBy !== field) return <ArrowUpDown className="h-3 w-3 opacity-35" />;
    return sortDir === 'ASC' ? (
      <ArrowUp className="h-3 w-3 text-brand-600" />
    ) : (
      <ArrowDown className="h-3 w-3 text-brand-600" />
    );
  };

  const toggleColumn = (col: string) => {
    setVisibleCols((prev) => {
      if (prev.includes(col)) {
        if (prev.length <= 1) return prev;
        return prev.filter((c) => c !== col);
      }
      return ALL_COLUMNS.filter((c) => prev.includes(c) || c === col);
    });
  };

  const activeGroupRows: ReportGroupRow[] = useMemo(() => {
    if (!result) return [];
    switch (groupBy) {
      case 'CATEGORY':
        return result.byCategory;
      case 'ENTITY':
        return result.byEntity;
      case 'WALLET':
        return result.byWallet;
      case 'MONTH':
        return result.byMonth;
      case 'CURRENCY':
        return result.byCurrency;
      default:
        return [];
    }
  }, [result, groupBy]);

  const rows = result?.rows ?? [];
  const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(() => {
    if (pageSize === 0) return rows;
    const start = (safePage - 1) * pageSize;
    return rows.slice(start, start + pageSize);
  }, [rows, safePage, pageSize]);

  const handleExport = async (format: ReportExportFormat) => {
    setExporting(format);
    setToast(null);
    try {
      const res = await window.jibamApi.reports.export({
        format,
        title: reportTitle.trim() || undefined,
        groupBy,
        columns: visibleCols,
        orientation,
        includeSummary: true,
        includeBreakdowns,
        filter: activeFilter,
      });
      if (res.filePath) {
        setToast({
          text: t('reports.exportedToast', { count: res.rowCount, path: res.filePath }),
        });
      }
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setExporting(null);
    }
  };

  const handleCopySheet = async () => {
    if (!result) return;
    const lines: string[] = [];
    if (groupBy === 'NONE') {
      lines.push(visibleCols.map((c) => t(`reports.colLabels.${c}`)).join('\t'));
      for (const r of result.rows) {
        const vals = visibleCols.map((c) => {
          switch (c) {
            case 'tx_date':
              return formatDisplayDate(r.tx_date, settings.calendar_system, settings.ui_language);
            case 'tx_type':
              return t(`tx.types.${r.tx_type}`);
            case 'entity_name':
              return r.entity_name ?? '';
            case 'category_name':
              return r.category_id
                ? (settings.ui_language === 'fa'
                    ? r.category_name_fa
                    : settings.ui_language === 'tr'
                    ? r.category_name_tr
                    : r.category_name_en) ?? ''
                : '';
            case 'source_wallet_name':
              return r.source_wallet_name;
            case 'target_wallet_name':
              return r.target_wallet_name ?? '';
            case 'original_amount':
              return String(r.original_amount);
            case 'original_currency':
              return r.original_currency;
            case 'base_amount':
              return r.base_amount.toFixed(2);
            case 'fx_rate_used':
              return String(r.fx_rate_used);
            case 'split_person_name':
              return r.split_person_name ?? '';
            case 'split_amount':
              return String(r.split_amount || 0);
            case 'settlement_status':
              return r.settlement_status;
            case 'notes':
              return (r.notes || '').replace(/[\t\r\n]+/g, ' ');
            default:
              return '';
          }
        });
        lines.push(vals.join('\t'));
      }
      await navigator.clipboard.writeText(lines.join('\n'));
      setToast({ text: t('reports.copiedToast', { count: result.rows.length }) });
    } else {
      lines.push(
        [
          t('entities.name'),
          t('reports.txCount'),
          t('reports.kpiIncome'),
          t('reports.kpiExpense'),
          t('reports.kpiNet'),
          t('reports.avgTx'),
          t('reports.sharePct'),
        ].join('\t')
      );
      for (const g of activeGroupRows) {
        const label =
          groupBy === 'MONTH'
            ? getMonthLabel(g.label, settings.calendar_system, settings.ui_language)
            : g.label;
        lines.push(
          [
            label,
            String(g.tx_count),
            g.income_base.toFixed(2),
            g.expense_base.toFixed(2),
            g.net_base.toFixed(2),
            g.avg_base.toFixed(2),
            `${g.share_pct.toFixed(1)}%`,
          ].join('\t')
        );
      }
      await navigator.clipboard.writeText(lines.join('\n'));
      setToast({ text: t('reports.copiedToast', { count: activeGroupRows.length }) });
    }
  };

  // Drill down from grouped sheet row into detailed transactions
  const handleDrillDown = (row: ReportGroupRow) => {
    if (groupBy === 'CATEGORY') {
      if (row.key === 'uncategorized') {
        setCategoryIds([]);
        setIncludeUncategorized(true);
      } else {
        setCategoryIds([Number(row.key)]);
        setIncludeUncategorized(false);
      }
      setGroupBy('NONE');
    } else if (groupBy === 'ENTITY' && row.key !== 'unassigned') {
      setEntityIds([Number(row.key)]);
      setGroupBy('NONE');
    } else if (groupBy === 'WALLET') {
      setWalletIds([Number(row.key)]);
      setGroupBy('NONE');
    } else if (groupBy === 'MONTH') {
      setDatePreset('CUSTOM');
      setStartDate(`${row.key}-01`);
      setEndDate(`${row.key}-31`);
      setGroupBy('NONE');
    } else if (groupBy === 'CURRENCY') {
      setCurrencies([row.key]);
      setGroupBy('NONE');
    }
  };

  const chartData = useMemo(() => {
    if (!result) return [];
    if (groupBy === 'MONTH' || result.byMonth.length > 1) {
      return [...result.byMonth]
        .reverse()
        .slice(-12)
        .map((m) => ({
          name: getMonthLabel(m.label, settings.calendar_system, settings.ui_language),
          income: Number(m.income_base.toFixed(2)),
          expense: Number(m.expense_base.toFixed(2)),
        }));
    }
    return result.byCategory.slice(0, 10).map((c) => ({
      name: c.label,
      income: Number(c.income_base.toFixed(2)),
      expense: Number(c.expense_base.toFixed(2)),
    }));
  }, [result, groupBy, settings.calendar_system, settings.ui_language]);

  const summary = result?.summary;

  return (
    <div className="space-y-5">
      {/* Top Export & Report Title Studio Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-[220px] flex-1">
            <input
              type="text"
              value={reportTitle}
              onChange={(e) => setReportTitle(e.target.value)}
              placeholder={t('reports.reportTitlePlaceholder')}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-medium"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* PDF Orientation Toggle */}
            <select
              value={orientation}
              onChange={(e) => setOrientation(e.target.value as 'portrait' | 'landscape')}
              title={t('reports.orientation')}
              className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium"
            >
              <option value="landscape">{t('reports.landscape')}</option>
              <option value="portrait">{t('reports.portrait')}</option>
            </select>

            <button
              type="button"
              disabled={exporting !== null || !result}
              onClick={() => void handleExport('pdf')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-rose-700 disabled:opacity-50"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>{exporting === 'pdf' ? '...' : t('reports.exportPdf')}</span>
            </button>

            <button
              type="button"
              disabled={exporting !== null || !result}
              onClick={() => void handleExport('xlsx')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>{exporting === 'xlsx' ? '...' : t('reports.exportExcel')}</span>
            </button>

            <button
              type="button"
              disabled={exporting !== null || !result}
              onClick={() => void handleExport('csv')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Table2 className="h-3.5 w-3.5" />
              <span>{exporting === 'csv' ? '...' : t('reports.exportCsv')}</span>
            </button>

            <button
              type="button"
              disabled={exporting !== null || !result}
              onClick={() => void handleExport('html')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              <span>{exporting === 'html' ? '...' : t('reports.exportHtml')}</span>
            </button>

            <button
              type="button"
              disabled={exporting !== null || !result}
              onClick={() => void handleExport('json')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <FileJson className="h-3.5 w-3.5" />
              <span>{exporting === 'json' ? '...' : t('reports.exportJson')}</span>
            </button>

            <button
              type="button"
              disabled={!result}
              onClick={() => void handleCopySheet()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{t('reports.copyTable')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Export / Copy Toast */}
      {toast && (
        <div
          className={`flex items-center justify-between gap-2 rounded-2xl border px-4 py-2.5 text-xs font-medium ${
            toast.isError
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.isError ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span className="break-all">{toast.text}</span>
          </div>
          <button type="button" onClick={() => setToast(null)} className="p-0.5 opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Multi-Dimensional Filter Panel */}
      <div className="space-y-3.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        {/* Row 1: Date Presets + SmartDatePicker + Price Range */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <SlidersHorizontal className="me-1 h-4 w-4 text-brand-600" />
            {(
              [
                'ALL_TIME',
                'THIS_MONTH',
                'LAST_MONTH',
                'LAST_3_MONTHS',
                'LAST_6_MONTHS',
                'YTD',
                'LAST_YEAR',
              ] as DatePreset[]
            ).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => applyDatePreset(preset)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  datePreset === preset
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {t(`reports.presets.${preset}`)}
              </button>
            ))}
          </div>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t('reports.resetFilters')}</span>
              <span className="rounded-full bg-brand-600 px-1.5 text-[10px] font-bold text-white tabular-nums">
                {activeFilterCount}
              </span>
            </button>
          )}
        </div>

        {/* Row 2: Custom Date Range + Price Range + Search */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          {/* Date Range Pickers */}
          <div className="flex flex-wrap items-center gap-1.5 lg:col-span-4">
            <SmartDatePicker
              value={startDate}
              onChange={(d) => {
                setStartDate(d);
                setDatePreset('CUSTOM');
              }}
              calendarSystem={settings.calendar_system}
              uiLanguage={settings.ui_language}
              allowEmpty
              placeholder={t('common.from')}
            />
            <span className="text-xs text-slate-400">→</span>
            <SmartDatePicker
              value={endDate}
              onChange={(d) => {
                setEndDate(d);
                setDatePreset('CUSTOM');
              }}
              calendarSystem={settings.calendar_system}
              uiLanguage={settings.ui_language}
              allowEmpty
              placeholder={t('common.to')}
            />
          </div>

          {/* Price Range Filter */}
          <div className="flex flex-wrap items-center gap-1.5 lg:col-span-4">
            <input
              type="number"
              step="any"
              min="0"
              value={minAmount}
              onChange={(e) => setMinAmount(e.target.value)}
              placeholder={t('reports.minPrice')}
              className="w-28 rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
            />
            <span className="text-xs text-slate-400">–</span>
            <input
              type="number"
              step="any"
              min="0"
              value={maxAmount}
              onChange={(e) => setMaxAmount(e.target.value)}
              placeholder={t('reports.maxPrice')}
              className="w-28 rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
            />
            <select
              value={amountMode}
              onChange={(e) => setAmountMode(e.target.value as ReportAmountMode)}
              className="rounded-xl border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium"
            >
              <option value="BASE">
                {t('reports.amountModeBase')} ({settings.base_currency})
              </option>
              <option value="ORIGINAL">{t('reports.amountModeOriginal')}</option>
            </select>
          </div>

          {/* Free-text Search */}
          <div className="relative lg:col-span-4">
            <Search className="pointer-events-none absolute start-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('reports.searchPlaceholder')}
              className="w-full rounded-xl border border-slate-300 py-1.5 pe-7 ps-8 text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute end-2 top-2 text-slate-400 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Row 3: Multi-Select Facets */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <MultiSelectDropdown
            label={t('reports.categories')}
            searchable
            options={categories.map((c) => ({
              value: String(c.id),
              label: getLocalizedCat(c),
              sub: c.flow_type === 'INCOME' ? '+' : '−',
            }))}
            selected={categoryIds.map(String)}
            onChange={(vals) => setCategoryIds(vals.map(Number))}
            extraFooter={
              <div className="space-y-1.5 text-xs text-slate-600">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={includeSubcategories}
                    onChange={(e) => setIncludeSubcategories(e.target.checked)}
                  />
                  <span>{t('reports.includeSubcategories')}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={includeUncategorized}
                    onChange={(e) => setIncludeUncategorized(e.target.checked)}
                  />
                  <span>{t('reports.includeUncategorized')}</span>
                </label>
              </div>
            }
          />

          <MultiSelectDropdown
            label={t('reports.wallets')}
            searchable
            options={wallets.map((w) => ({
              value: String(w.id),
              label: w.name,
              sub: w.base_currency,
            }))}
            selected={walletIds.map(String)}
            onChange={(vals) => setWalletIds(vals.map(Number))}
          />

          <MultiSelectDropdown
            label={t('reports.entities')}
            searchable
            options={entities.map((e) => ({
              value: String(e.id),
              label: e.name,
              sub: t(`entities.types.${e.entity_type}`),
            }))}
            selected={entityIds.map(String)}
            onChange={(vals) => setEntityIds(vals.map(Number))}
          />

          <MultiSelectDropdown
            label={t('reports.txTypes')}
            options={ALL_TX_TYPES.map((type) => ({
              value: type,
              label: t(`tx.types.${type}`),
            }))}
            selected={txTypes}
            onChange={(vals) => setTxTypes(vals as TxType[])}
          />

          <MultiSelectDropdown
            label={t('reports.currencies')}
            options={SUPPORTED_CURRENCIES.map((c) => ({
              value: c.code,
              label: `${c.code} (${c.symbol})`,
            }))}
            selected={currencies}
            onChange={setCurrencies}
          />

          <select
            value={settlementStatus}
            onChange={(e) => setSettlementStatus(e.target.value as '' | SettlementStatus)}
            className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="">{t('entities.allStatuses')}</option>
            <option value="SETTLED">SETTLED</option>
            <option value="PARTIAL">PARTIAL</option>
            <option value="OPEN">OPEN</option>
          </select>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={onlySplits}
              onChange={(e) => setOnlySplits(e.target.checked)}
            />
            <span>{t('reports.onlySplits')}</span>
          </label>

          <label className="ms-auto inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={includeBreakdowns}
              onChange={(e) => setIncludeBreakdowns(e.target.checked)}
            />
            <span>{t('reports.includeBreakdowns')}</span>
          </label>
        </div>
      </div>

      {/* Executive KPI Summary Strip */}
      {summary && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="text-[11px] font-medium text-slate-500">{t('reports.kpiCount')}</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-slate-900">
              {summary.total_count.toLocaleString()}
            </div>
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 shadow-sm">
            <div className="text-[11px] font-medium text-emerald-700">{t('reports.kpiIncome')}</div>
            <div className="mt-1 truncate text-base font-bold tabular-nums text-emerald-700">
              {fmt(summary.total_income_base)}
            </div>
          </div>

          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 shadow-sm">
            <div className="text-[11px] font-medium text-rose-700">{t('reports.kpiExpense')}</div>
            <div className="mt-1 truncate text-base font-bold tabular-nums text-rose-700">
              {fmt(summary.total_expense_base)}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="text-[11px] font-medium text-slate-500">{t('reports.kpiNet')}</div>
            <div
              className={`mt-1 truncate text-base font-bold tabular-nums ${
                summary.net_cashflow_base >= 0 ? 'text-emerald-600' : 'text-rose-600'
              }`}
            >
              {fmt(summary.net_cashflow_base)}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="text-[11px] font-medium text-slate-500">{t('reports.kpiAverage')}</div>
            <div className="mt-1 truncate text-base font-bold tabular-nums text-slate-800">
              {fmt(summary.avg_base)}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="text-[11px] font-medium text-slate-500">{t('reports.kpiRange')}</div>
            <div className="mt-1 truncate text-xs font-semibold tabular-nums text-slate-700">
              {fmt(summary.min_base)} / {fmt(summary.max_base)}
            </div>
          </div>
        </div>
      )}

      {/* Collapsible Visual Breakdown Chart */}
      {showChart && chartData.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val: number, name: string) => [fmt(val), name]} />
                <Bar dataKey="income" name={t('reports.kpiIncome')} fill="#10b981" radius={[5, 5, 0, 0]} />
                <Bar dataKey="expense" name={t('reports.kpiExpense')} fill="#ef4444" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Sheet Mode Tabs + Column Chooser + Pagination Controls */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
          {/* Group-by Sheet Switcher */}
          <div className="flex flex-wrap items-center gap-1">
            {(
              ['NONE', 'CATEGORY', 'ENTITY', 'WALLET', 'MONTH', 'CURRENCY'] as ReportGroupBy[]
            ).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setGroupBy(mode)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  groupBy === mode
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                }`}
              >
                {t(`reports.groupModes.${mode}`)}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowChart((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                showChart
                  ? 'border-brand-300 bg-brand-50 text-brand-700'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>{showChart ? t('reports.hideChart') : t('reports.showChart')}</span>
            </button>

            {groupBy === 'NONE' && (
              <div className="relative" ref={colMenuRef}>
                <button
                  type="button"
                  onClick={() => setColMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Columns3 className="h-3.5 w-3.5" />
                  <span>{t('reports.columns')}</span>
                </button>

                {colMenuOpen && (
                  <div className="absolute end-0 top-full z-40 mt-1.5 w-52 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xl">
                    <div className="space-y-1">
                      {ALL_COLUMNS.map((col) => (
                        <label
                          key={col}
                          className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                        >
                          <input
                            type="checkbox"
                            checked={visibleCols.includes(col)}
                            onChange={() => toggleColumn(col)}
                          />
                          <span>{t(`reports.colLabels.${col}`)}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Main Table Sheet */}
        <div className="max-h-[600px] overflow-auto">
          {loading && !result ? (
            <div className="py-16 text-center text-sm text-slate-400">{t('common.loading')}</div>
          ) : groupBy === 'NONE' ? (
            rows.length === 0 ? (
              <div className="px-6 py-16 text-center text-sm text-slate-400">
                {t('reports.noRowsHint')}
              </div>
            ) : (
              <table className="w-full border-collapse text-start text-xs">
                <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-[11px] font-semibold text-slate-700">
                  <tr>
                    <th className="w-10 border-e border-slate-200 px-3 py-2.5 text-center text-slate-400">
                      #
                    </th>
                    {visibleCols.map((col) => {
                      const sortableField = (
                        [
                          'tx_date',
                          'tx_type',
                          'entity_name',
                          'category_name',
                          'source_wallet_name',
                          'original_amount',
                          'base_amount',
                          'settlement_status',
                        ] as ReportSortField[]
                      ).includes(col as ReportSortField)
                        ? (col as ReportSortField)
                        : null;
                      const isNum =
                        col === 'original_amount' ||
                        col === 'base_amount' ||
                        col === 'fx_rate_used' ||
                        col === 'split_amount';
                      return (
                        <th
                          key={col}
                          className={`whitespace-nowrap border-e border-slate-200 px-3 py-2.5 ${
                            isNum ? 'text-end' : 'text-start'
                          }`}
                        >
                          {sortableField ? (
                            <button
                              type="button"
                              onClick={() => handleSort(sortableField)}
                              className={`inline-flex items-center gap-1 hover:text-brand-600 ${
                                isNum ? 'flex-row-reverse' : ''
                              }`}
                            >
                              <span>{t(`reports.colLabels.${col}`)}</span>
                              {renderSortIcon(sortableField)}
                            </button>
                          ) : (
                            t(`reports.colLabels.${col}`)
                          )}
                        </th>
                      );
                    })}
                    <th className="w-10 px-2 py-2.5 text-center"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedRows.map((tx, idx) => {
                    const rowNumber = pageSize === 0 ? idx + 1 : (safePage - 1) * pageSize + idx + 1;
                    const catName = tx.category_id
                      ? (settings.ui_language === 'fa'
                          ? tx.category_name_fa
                          : settings.ui_language === 'tr'
                          ? tx.category_name_tr
                          : tx.category_name_en) || tx.category_name_en
                      : '—';
                    return (
                      <tr
                        key={tx.id}
                        className="odd:bg-white even:bg-slate-50/60 hover:bg-brand-50/40"
                      >
                        <td className="border-e border-slate-100 px-3 py-2 text-center font-mono text-[11px] tabular-nums text-slate-400">
                          {rowNumber}
                        </td>
                        {visibleCols.map((col) => {
                          switch (col) {
                            case 'tx_date':
                              return (
                                <td
                                  key={col}
                                  className="whitespace-nowrap border-e border-slate-100 px-3 py-2 font-medium tabular-nums text-slate-700"
                                >
                                  {formatDisplayDate(
                                    tx.tx_date,
                                    settings.calendar_system,
                                    settings.ui_language
                                  )}
                                </td>
                              );
                            case 'tx_type':
                              return (
                                <td key={col} className="whitespace-nowrap border-e border-slate-100 px-3 py-2">
                                  <span
                                    className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                      tx.tx_type === 'INCOME' || tx.tx_type === 'EXPENSE_REFUND'
                                        ? 'bg-emerald-100 text-emerald-700'
                                        : tx.tx_type === 'EXPENSE' ||
                                          tx.tx_type === 'EXPENSE_BY_PERSON'
                                        ? 'bg-rose-100 text-rose-700'
                                        : tx.tx_type === 'TRANSFER' || tx.tx_type === 'EXCHANGE'
                                        ? 'bg-blue-100 text-blue-700'
                                        : 'bg-amber-100 text-amber-700'
                                    }`}
                                  >
                                    {t(`tx.types.${tx.tx_type}`)}
                                  </span>
                                </td>
                              );
                            case 'entity_name':
                              return (
                                <td
                                  key={col}
                                  className="max-w-[180px] truncate border-e border-slate-100 px-3 py-2 font-semibold text-slate-900"
                                >
                                  {tx.entity_name || '—'}
                                </td>
                              );
                            case 'category_name':
                              return (
                                <td
                                  key={col}
                                  className="max-w-[160px] truncate border-e border-slate-100 px-3 py-2 text-slate-700"
                                >
                                  {catName}
                                </td>
                              );
                            case 'source_wallet_name':
                              return (
                                <td
                                  key={col}
                                  className="max-w-[150px] truncate border-e border-slate-100 px-3 py-2 text-slate-600"
                                >
                                  {tx.source_wallet_name}
                                </td>
                              );
                            case 'target_wallet_name':
                              return (
                                <td
                                  key={col}
                                  className="max-w-[150px] truncate border-e border-slate-100 px-3 py-2 text-slate-600"
                                >
                                  {tx.target_wallet_name || '—'}
                                </td>
                              );
                            case 'original_amount':
                              return (
                                <td
                                  key={col}
                                  className="whitespace-nowrap border-e border-slate-100 px-3 py-2 text-end font-semibold tabular-nums text-slate-800"
                                >
                                  {fmt(tx.original_amount, tx.original_currency)}
                                </td>
                              );
                            case 'original_currency':
                              return (
                                <td
                                  key={col}
                                  className="whitespace-nowrap border-e border-slate-100 px-3 py-2 font-mono text-slate-600"
                                >
                                  {tx.original_currency}
                                </td>
                              );
                            case 'base_amount':
                              return (
                                <td
                                  key={col}
                                  className={`whitespace-nowrap border-e border-slate-100 px-3 py-2 text-end font-bold tabular-nums ${
                                    tx.tx_type === 'INCOME' || tx.tx_type === 'EXPENSE_REFUND'
                                      ? 'text-emerald-600'
                                      : tx.tx_type === 'EXPENSE' ||
                                        tx.tx_type === 'EXPENSE_BY_PERSON'
                                      ? 'text-rose-600'
                                      : 'text-slate-800'
                                  }`}
                                >
                                  {fmt(tx.base_amount)}
                                </td>
                              );
                            case 'fx_rate_used':
                              return (
                                <td
                                  key={col}
                                  className="whitespace-nowrap border-e border-slate-100 px-3 py-2 text-end font-mono tabular-nums text-slate-500"
                                >
                                  {Number(tx.fx_rate_used || 1).toFixed(4)}
                                </td>
                              );
                            case 'split_person_name':
                              return (
                                <td
                                  key={col}
                                  className="max-w-[140px] truncate border-e border-slate-100 px-3 py-2 text-slate-600"
                                >
                                  {tx.split_person_name || '—'}
                                </td>
                              );
                            case 'split_amount':
                              return (
                                <td
                                  key={col}
                                  className="whitespace-nowrap border-e border-slate-100 px-3 py-2 text-end tabular-nums text-slate-600"
                                >
                                  {tx.split_amount > 0
                                    ? fmt(tx.split_amount, tx.original_currency)
                                    : '—'}
                                </td>
                              );
                            case 'settlement_status':
                              return (
                                <td
                                  key={col}
                                  className="whitespace-nowrap border-e border-slate-100 px-3 py-2 text-slate-600"
                                >
                                  {tx.settlement_status}
                                </td>
                              );
                            case 'notes':
                              return (
                                <td
                                  key={col}
                                  className="max-w-[260px] truncate border-e border-slate-100 px-3 py-2 text-slate-500"
                                  title={tx.notes}
                                >
                                  {tx.notes || ''}
                                </td>
                              );
                            default:
                              return <td key={col} />;
                          }
                        })}
                        <td className="px-2 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => onEditTx(tx)}
                            title={t('common.edit')}
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-brand-600"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {summary && (
                  <tfoot className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 font-bold text-slate-900">
                    <tr>
                      <td className="border-e border-slate-200 px-3 py-2.5 text-center">Σ</td>
                      {visibleCols.map((col, idx) => {
                        if (idx === 0) {
                          return (
                            <td
                              key={col}
                              className="whitespace-nowrap border-e border-slate-200 px-3 py-2.5"
                            >
                              {t('reports.grandTotal')} ({summary.total_count.toLocaleString()})
                            </td>
                          );
                        }
                        if (col === 'base_amount') {
                          return (
                            <td
                              key={col}
                              className="whitespace-nowrap border-e border-slate-200 px-3 py-2.5 text-end tabular-nums"
                            >
                              {fmt(summary.total_volume_base)}
                            </td>
                          );
                        }
                        return <td key={col} className="border-e border-slate-200 px-3 py-2.5" />;
                      })}
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            )
          ) : activeGroupRows.length === 0 ? (
            <div className="px-6 py-16 text-center text-sm text-slate-400">
              {t('reports.noRowsHint')}
            </div>
          ) : (
            <table className="w-full border-collapse text-start text-xs">
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-[11px] font-semibold text-slate-700">
                <tr>
                  <th className="border-e border-slate-200 px-4 py-2.5 text-start">
                    {t('entities.name')}
                  </th>
                  <th className="border-e border-slate-200 px-4 py-2.5 text-start">
                    {t('reports.detail')}
                  </th>
                  <th className="border-e border-slate-200 px-4 py-2.5 text-end">
                    {t('reports.txCount')}
                  </th>
                  {groupBy === 'CURRENCY' && (
                    <th className="border-e border-slate-200 px-4 py-2.5 text-end">
                      {t('reports.originalTotal')}
                    </th>
                  )}
                  <th className="border-e border-slate-200 px-4 py-2.5 text-end">
                    {t('reports.kpiIncome')}
                  </th>
                  <th className="border-e border-slate-200 px-4 py-2.5 text-end">
                    {t('reports.kpiExpense')}
                  </th>
                  <th className="border-e border-slate-200 px-4 py-2.5 text-end">
                    {t('reports.kpiNet')}
                  </th>
                  <th className="border-e border-slate-200 px-4 py-2.5 text-end">
                    {t('reports.avgTx')}
                  </th>
                  <th className="border-e border-slate-200 px-4 py-2.5 text-end">
                    {t('reports.sharePct')}
                  </th>
                  {groupBy === 'CATEGORY' && (
                    <th className="px-4 py-2.5 text-end">{t('reports.budget')}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeGroupRows.map((g) => {
                  const displayLabel =
                    groupBy === 'MONTH'
                      ? getMonthLabel(g.label, settings.calendar_system, settings.ui_language)
                      : g.label;
                  return (
                    <tr
                      key={g.key}
                      onClick={() => handleDrillDown(g)}
                      className="cursor-pointer odd:bg-white even:bg-slate-50/60 hover:bg-brand-50/40"
                    >
                      <td className="border-e border-slate-100 px-4 py-2.5 font-semibold text-brand-700 hover:underline">
                        {displayLabel}
                      </td>
                      <td className="border-e border-slate-100 px-4 py-2.5 text-slate-500">
                        {g.sublabel || '—'}
                      </td>
                      <td className="border-e border-slate-100 px-4 py-2.5 text-end font-medium tabular-nums">
                        {g.tx_count.toLocaleString()}
                      </td>
                      {groupBy === 'CURRENCY' && (
                        <td className="border-e border-slate-100 px-4 py-2.5 text-end font-semibold tabular-nums text-slate-800">
                          {fmt(g.original_total ?? 0, g.original_currency)}
                        </td>
                      )}
                      <td className="border-e border-slate-100 px-4 py-2.5 text-end font-semibold tabular-nums text-emerald-600">
                        {fmt(g.income_base)}
                      </td>
                      <td className="border-e border-slate-100 px-4 py-2.5 text-end font-semibold tabular-nums text-rose-600">
                        {fmt(g.expense_base)}
                      </td>
                      <td
                        className={`border-e border-slate-100 px-4 py-2.5 text-end font-bold tabular-nums ${
                          g.net_base >= 0 ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {fmt(g.net_base)}
                      </td>
                      <td className="border-e border-slate-100 px-4 py-2.5 text-end tabular-nums text-slate-700">
                        {fmt(g.avg_base)}
                      </td>
                      <td className="border-e border-slate-100 px-4 py-2.5 text-end tabular-nums">
                        <div className="flex items-center justify-end gap-2">
                          <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-200">
                            <div
                              className="h-full rounded-full bg-brand-600"
                              style={{ width: `${Math.min(100, g.share_pct)}%` }}
                            />
                          </div>
                          <span className="w-10 text-end font-medium text-slate-700">
                            {g.share_pct.toFixed(1)}%
                          </span>
                        </div>
                      </td>
                      {groupBy === 'CATEGORY' && (
                        <td className="px-4 py-2.5 text-end tabular-nums text-slate-600">
                          {g.budget_base && g.budget_base > 0 ? fmt(g.budget_base) : '—'}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              {summary && (
                <tfoot className="sticky bottom-0 z-10 border-t-2 border-slate-300 bg-slate-100 font-bold text-slate-900">
                  <tr>
                    <td colSpan={2} className="border-e border-slate-200 px-4 py-2.5">
                      {t('reports.grandTotal')}
                    </td>
                    <td className="border-e border-slate-200 px-4 py-2.5 text-end tabular-nums">
                      {summary.total_count.toLocaleString()}
                    </td>
                    {groupBy === 'CURRENCY' && (
                      <td className="border-e border-slate-200 px-4 py-2.5 text-end">—</td>
                    )}
                    <td className="border-e border-slate-200 px-4 py-2.5 text-end tabular-nums text-emerald-700">
                      {fmt(summary.total_income_base)}
                    </td>
                    <td className="border-e border-slate-200 px-4 py-2.5 text-end tabular-nums text-rose-700">
                      {fmt(summary.total_expense_base)}
                    </td>
                    <td
                      className={`border-e border-slate-200 px-4 py-2.5 text-end tabular-nums ${
                        summary.net_cashflow_base >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {fmt(summary.net_cashflow_base)}
                    </td>
                    <td className="border-e border-slate-200 px-4 py-2.5 text-end tabular-nums">
                      {fmt(summary.avg_base)}
                    </td>
                    <td className="border-e border-slate-200 px-4 py-2.5 text-end tabular-nums">
                      100.0%
                    </td>
                    {groupBy === 'CATEGORY' && <td className="px-4 py-2.5 text-end">—</td>}
                  </tr>
                </tfoot>
              )}
            </table>
          )}
        </div>

        {/* Pagination Bar for Detailed Transactions Sheet */}
        {groupBy === 'NONE' && rows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
            <div>
              {t('entities.showingRange', {
                from: pageSize === 0 ? 1 : (safePage - 1) * pageSize + 1,
                to: pageSize === 0 ? rows.length : Math.min(safePage * pageSize, rows.length),
                total: rows.length,
              })}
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
      </div>
    </div>
  );
};
