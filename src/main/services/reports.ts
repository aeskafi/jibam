import fs from 'node:fs';
import * as XLSX from 'xlsx';
import type { LedgerRepository } from '../db/ledger';
import { formatDisplayDate, getMonthLabel } from '../../shared/calendar';
import { formatMoney } from '../../shared/currencies';
import type {
  AppSettings,
  ReportExportOptions,
  ReportGroupBy,
  ReportGroupRow,
  ReportResult,
  ReportTransactionRow,
  UiLanguage,
} from '../../shared/types';

export type PdfRenderFn = (
  html: string,
  options: { landscape: boolean; destPath: string }
) => Promise<void>;

interface LocalizedLabels {
  reportTitleDefault: string;
  generatedAt: string;
  period: string;
  allTime: string;
  filters: string;
  totalRows: string;
  totalIncome: string;
  totalExpense: string;
  netCashflow: string;
  totalTransfers: string;
  avgAmount: string;
  minMax: string;
  grandTotal: string;
  categoryBreakdown: string;
  monthlySummary: string;
  cols: Record<string, string>;
  groupCols: {
    name: string;
    detail: string;
    count: string;
    income: string;
    expense: string;
    net: string;
    volume: string;
    avg: string;
    share: string;
    budget: string;
    originalTotal: string;
  };
  txTypes: Record<string, string>;
}

function getLabels(lang: UiLanguage): LocalizedLabels {
  if (lang === 'fa') {
    return {
      reportTitleDefault: 'گزارش مالی جیبم',
      generatedAt: 'تاریخ تولید',
      period: 'بازه زمانی',
      allTime: 'کل زمان',
      filters: 'فیلترهای اعمال‌شده',
      totalRows: 'تعداد تراکنش',
      totalIncome: 'مجموع درآمد',
      totalExpense: 'مجموع هزینه',
      netCashflow: 'تراز خالص',
      totalTransfers: 'انتقال و تبدیل ارز',
      avgAmount: 'میانگین مبلغ',
      minMax: 'کمینه / بیشینه',
      grandTotal: 'جمع کل',
      categoryBreakdown: 'خلاصه بر اساس دسته‌بندی',
      monthlySummary: 'خلاصه ماهانه',
      cols: {
        tx_date: 'تاریخ',
        tx_type: 'نوع',
        entity_name: 'فروشگاه / شخص',
        category_name: 'دسته‌بندی',
        source_wallet_name: 'کیف‌پول مبدا',
        target_wallet_name: 'کیف‌پول مقصد',
        original_amount: 'مبلغ اصلی',
        original_currency: 'ارز',
        base_amount: 'معادل ارز پایه',
        fx_rate_used: 'نرخ تبدیل',
        split_person_name: 'شریک دنگ',
        split_amount: 'سهم دنگ',
        settlement_status: 'وضعیت',
        notes: 'یادداشت',
      },
      groupCols: {
        name: 'عنوان',
        detail: 'جزئیات',
        count: 'تعداد',
        income: 'درآمد',
        expense: 'هزینه',
        net: 'خالص',
        volume: 'حجم کل',
        avg: 'میانگین',
        share: 'سهم ٪',
        budget: 'بودجه ماهانه',
        originalTotal: 'جمع به ارز اصلی',
      },
      txTypes: {
        EXPENSE: 'هزینه',
        INCOME: 'درآمد',
        TRANSFER: 'انتقال',
        EXCHANGE: 'تبدیل ارز',
        RECEIVABLE: 'طلب',
        PAYABLE: 'بدهی',
        DEBT_SETTLEMENT: 'تسویه',
        DEBT_WAIVER: 'بخشش',
        BALANCE_ADJUSTMENT: 'اصلاح موجودی',
        EXPENSE_REFUND: 'بازگشت هزینه',
        EXPENSE_BY_PERSON: 'پرداخت شخص',
        DEBT_ADJUSTMENT: 'تطبیق حساب',
      },
    };
  }
  if (lang === 'tr') {
    return {
      reportTitleDefault: 'Jibam Finansal Raporu',
      generatedAt: 'Oluşturulma Tarihi',
      period: 'Dönem',
      allTime: 'Tüm Zamanlar',
      filters: 'Uygulanan Filtreler',
      totalRows: 'İşlem Sayısı',
      totalIncome: 'Toplam Gelir',
      totalExpense: 'Toplam Gider',
      netCashflow: 'Net Nakit Akışı',
      totalTransfers: 'Transfer & Döviz',
      avgAmount: 'Ortalama Tutar',
      minMax: 'Min / Maks',
      grandTotal: 'Genel Toplam',
      categoryBreakdown: 'Kategori Dağılımı',
      monthlySummary: 'Aylık Özet',
      cols: {
        tx_date: 'Tarih',
        tx_type: 'Tür',
        entity_name: 'İşyeri / Kişi',
        category_name: 'Kategori',
        source_wallet_name: 'Kaynak Cüzdan',
        target_wallet_name: 'Hedef Cüzdan',
        original_amount: 'Orijinal Tutar',
        original_currency: 'Para Birimi',
        base_amount: 'Baz Tutar',
        fx_rate_used: 'Kur',
        split_person_name: 'Bölüşülen Kişi',
        split_amount: 'Pay',
        settlement_status: 'Durum',
        notes: 'Notlar',
      },
      groupCols: {
        name: 'Ad',
        detail: 'Detay',
        count: 'Adet',
        income: 'Gelir',
        expense: 'Gider',
        net: 'Net',
        volume: 'Toplam Hacim',
        avg: 'Ortalama',
        share: 'Pay %',
        budget: 'Aylık Bütçe',
        originalTotal: 'Orijinal Toplam',
      },
      txTypes: {
        EXPENSE: 'Gider',
        INCOME: 'Gelir',
        TRANSFER: 'Transfer',
        EXCHANGE: 'Döviz',
        RECEIVABLE: 'Alacak',
        PAYABLE: 'Borç',
        DEBT_SETTLEMENT: 'Kapama',
        DEBT_WAIVER: 'Silme/Af',
        BALANCE_ADJUSTMENT: 'Bakiye Düzeltme',
        EXPENSE_REFUND: 'İade',
        EXPENSE_BY_PERSON: 'Kişi Ödedi',
        DEBT_ADJUSTMENT: 'Kişi Düzeltme',
      },
    };
  }
  return {
    reportTitleDefault: 'Jibam Financial Report',
    generatedAt: 'Generated At',
    period: 'Period',
    allTime: 'All Time',
    filters: 'Applied Filters',
    totalRows: 'Transactions',
    totalIncome: 'Total Income',
    totalExpense: 'Total Expense',
    netCashflow: 'Net Cashflow',
    totalTransfers: 'Transfers / FX',
    avgAmount: 'Average Amount',
    minMax: 'Min / Max',
    grandTotal: 'Grand Total',
    categoryBreakdown: 'Category Breakdown',
    monthlySummary: 'Monthly Summary',
    cols: {
      tx_date: 'Date',
      tx_type: 'Type',
      entity_name: 'Merchant / Person',
      category_name: 'Category',
      source_wallet_name: 'Source Wallet',
      target_wallet_name: 'Target Wallet',
      original_amount: 'Original Amount',
      original_currency: 'Currency',
      base_amount: 'Base Amount',
      fx_rate_used: 'FX Rate',
      split_person_name: 'Split Person',
      split_amount: 'Split Share',
      settlement_status: 'Status',
      notes: 'Notes',
    },
    groupCols: {
      name: 'Name',
      detail: 'Detail',
      count: 'Count',
      income: 'Income',
      expense: 'Expense',
      net: 'Net',
      volume: 'Total Volume',
      avg: 'Average',
      share: 'Share %',
      budget: 'Monthly Budget',
      originalTotal: 'Original Total',
    },
    txTypes: {
      EXPENSE: 'Expense',
      INCOME: 'Income',
      TRANSFER: 'Transfer',
      EXCHANGE: 'Exchange',
      RECEIVABLE: 'Receivable',
      PAYABLE: 'Payable',
      DEBT_SETTLEMENT: 'Debt Settlement',
      DEBT_WAIVER: 'Debt Waiver',
      BALANCE_ADJUSTMENT: 'Balance Adj.',
      EXPENSE_REFUND: 'Expense Refund',
      EXPENSE_BY_PERSON: 'Paid by Person',
      DEBT_ADJUSTMENT: 'Debt Adj.',
    },
  };
}

export const DEFAULT_REPORT_COLUMNS = [
  'tx_date',
  'tx_type',
  'entity_name',
  'category_name',
  'source_wallet_name',
  'original_amount',
  'base_amount',
  'notes',
];

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCsvCell(raw: unknown): string {
  const s = String(raw ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function localizedCategoryName(row: ReportTransactionRow, lang: UiLanguage): string {
  if (!row.category_id) {
    return lang === 'fa' ? 'دسته‌بندی نشده' : lang === 'tr' ? 'Kategorisiz' : 'Uncategorized';
  }
  return (
    (lang === 'fa'
      ? row.category_name_fa
      : lang === 'tr'
      ? row.category_name_tr
      : row.category_name_en) ||
    row.category_name_en ||
    ''
  );
}

function getGroupDataset(result: ReportResult, groupBy: ReportGroupBy): ReportGroupRow[] {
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
}

export class ReportService {
  constructor(
    private readonly ledger: LedgerRepository,
    private readonly renderPdfFn?: PdfRenderFn
  ) {}

  private buildFilterBadges(options: ReportExportOptions, settings: AppSettings): string[] {
    const f = options.filter || {};
    const badges: string[] = [];
    if (f.startDate || f.endDate) {
      const from = f.startDate
        ? formatDisplayDate(f.startDate, settings.calendar_system, settings.ui_language)
        : '…';
      const to = f.endDate
        ? formatDisplayDate(f.endDate, settings.calendar_system, settings.ui_language)
        : '…';
      badges.push(`${from} → ${to}`);
    }
    if (f.minAmount != null || f.maxAmount != null) {
      const curr = f.amountMode === 'ORIGINAL' ? 'Orig.' : settings.base_currency;
      badges.push(
        `${curr}: ${f.minAmount != null ? f.minAmount.toLocaleString() : '0'} – ${
          f.maxAmount != null ? f.maxAmount.toLocaleString() : '∞'
        }`
      );
    }
    if (f.txTypes && f.txTypes.length > 0) {
      badges.push(`Types: ${f.txTypes.join(', ')}`);
    }
    if (f.currencies && f.currencies.length > 0) {
      badges.push(`Currencies: ${f.currencies.join(', ')}`);
    }
    if (f.search && f.search.trim()) {
      badges.push(`"${f.search.trim()}"`);
    }
    if (f.onlySplits) {
      badges.push('Splits Only');
    }
    return badges;
  }

  buildHtmlDocument(result: ReportResult, options: ReportExportOptions): string {
    const settings = this.ledger.getSettings();
    const lang = settings.ui_language;
    const isRtl = lang === 'fa';
    const labels = getLabels(lang);
    const title = options.title?.trim() || labels.reportTitleDefault;
    const groupBy: ReportGroupBy = options.groupBy ?? 'NONE';
    const selectedCols =
      options.columns && options.columns.length > 0 ? options.columns : DEFAULT_REPORT_COLUMNS;
    const fmt = (v: number, curr = result.summary.base_currency) => formatMoney(v, curr, lang);

    const periodText =
      options.filter?.startDate || options.filter?.endDate
        ? `${
            options.filter.startDate
              ? formatDisplayDate(options.filter.startDate, settings.calendar_system, lang)
              : '…'
          } → ${
            options.filter.endDate
              ? formatDisplayDate(options.filter.endDate, settings.calendar_system, lang)
              : '…'
          }`
        : result.summary.first_date && result.summary.last_date
        ? `${formatDisplayDate(result.summary.first_date, settings.calendar_system, lang)} → ${formatDisplayDate(result.summary.last_date, settings.calendar_system, lang)}`
        : labels.allTime;

    const generatedIso = new Date().toISOString().slice(0, 10);
    const generatedDisplay = formatDisplayDate(generatedIso, settings.calendar_system, lang);
    const filterBadges = this.buildFilterBadges(options, settings);

    const renderGroupTable = (rows: ReportGroupRow[], mode: ReportGroupBy): string => {
      const showBudget = mode === 'CATEGORY';
      const showOrig = mode === 'CURRENCY';
      const headerCells = [
        `<th>${escapeHtml(labels.groupCols.name)}</th>`,
        `<th>${escapeHtml(labels.groupCols.detail)}</th>`,
        `<th class="num">${escapeHtml(labels.groupCols.count)}</th>`,
        showOrig ? `<th class="num">${escapeHtml(labels.groupCols.originalTotal)}</th>` : '',
        `<th class="num">${escapeHtml(labels.groupCols.income)}</th>`,
        `<th class="num">${escapeHtml(labels.groupCols.expense)}</th>`,
        `<th class="num">${escapeHtml(labels.groupCols.net)}</th>`,
        `<th class="num">${escapeHtml(labels.groupCols.avg)}</th>`,
        `<th class="num">${escapeHtml(labels.groupCols.share)}</th>`,
        showBudget ? `<th class="num">${escapeHtml(labels.groupCols.budget)}</th>` : '',
      ].join('');

      const bodyRows = rows
        .map((r) => {
          const displayLabel =
            mode === 'MONTH'
              ? getMonthLabel(r.label, settings.calendar_system, lang)
              : r.label;
          return `<tr>
            <td class="strong">${escapeHtml(displayLabel)}</td>
            <td class="muted">${escapeHtml(r.sublabel || '—')}</td>
            <td class="num">${r.tx_count.toLocaleString()}</td>
            ${
              showOrig
                ? `<td class="num">${escapeHtml(
                    fmt(r.original_total ?? 0, r.original_currency || result.summary.base_currency)
                  )}</td>`
                : ''
            }
            <td class="num pos">${escapeHtml(fmt(r.income_base))}</td>
            <td class="num neg">${escapeHtml(fmt(r.expense_base))}</td>
            <td class="num ${r.net_base >= 0 ? 'pos' : 'neg'}">${escapeHtml(fmt(r.net_base))}</td>
            <td class="num">${escapeHtml(fmt(r.avg_base))}</td>
            <td class="num">${r.share_pct.toFixed(1)}%</td>
            ${
              showBudget
                ? `<td class="num">${r.budget_base ? escapeHtml(fmt(r.budget_base)) : '—'}</td>`
                : ''
            }
          </tr>`;
        })
        .join('\n');

      const footerRow = `<tr class="total-row">
        <td colspan="2">${escapeHtml(labels.grandTotal)}</td>
        <td class="num">${result.summary.total_count.toLocaleString()}</td>
        ${showOrig ? '<td class="num">—</td>' : ''}
        <td class="num pos">${escapeHtml(fmt(result.summary.total_income_base))}</td>
        <td class="num neg">${escapeHtml(fmt(result.summary.total_expense_base))}</td>
        <td class="num ${result.summary.net_cashflow_base >= 0 ? 'pos' : 'neg'}">${escapeHtml(
        fmt(result.summary.net_cashflow_base)
      )}</td>
        <td class="num">${escapeHtml(fmt(result.summary.avg_base))}</td>
        <td class="num">100.0%</td>
        ${showBudget ? '<td class="num">—</td>' : ''}
      </tr>`;

      return `<table>
        <thead><tr>${headerCells}</tr></thead>
        <tbody>${bodyRows}</tbody>
        <tfoot>${footerRow}</tfoot>
      </table>`;
    };

    const renderTransactionsTable = (): string => {
      const headerCells = selectedCols
        .map((c) => {
          const isNum =
            c === 'original_amount' ||
            c === 'base_amount' ||
            c === 'fx_rate_used' ||
            c === 'split_amount';
          return `<th class="${isNum ? 'num' : ''}">${escapeHtml(labels.cols[c] ?? c)}</th>`;
        })
        .join('');

      const bodyRows = result.rows
        .map((r) => {
          const cells = selectedCols
            .map((c) => {
              switch (c) {
                case 'tx_date':
                  return `<td class="nowrap">${escapeHtml(
                    formatDisplayDate(r.tx_date, settings.calendar_system, lang)
                  )}</td>`;
                case 'tx_type': {
                  const badgeClass =
                    r.tx_type === 'INCOME' || r.tx_type === 'EXPENSE_REFUND'
                      ? 'badge-pos'
                      : r.tx_type === 'EXPENSE' || r.tx_type === 'EXPENSE_BY_PERSON'
                      ? 'badge-neg'
                      : 'badge-neu';
                  return `<td><span class="badge ${badgeClass}">${escapeHtml(
                    labels.txTypes[r.tx_type] ?? r.tx_type
                  )}</span></td>`;
                }
                case 'entity_name':
                  return `<td class="strong">${escapeHtml(r.entity_name || '—')}</td>`;
                case 'category_name':
                  return `<td>${escapeHtml(localizedCategoryName(r, lang))}</td>`;
                case 'source_wallet_name':
                  return `<td>${escapeHtml(r.source_wallet_name || '—')}</td>`;
                case 'target_wallet_name':
                  return `<td>${escapeHtml(r.target_wallet_name || '—')}</td>`;
                case 'original_amount':
                  return `<td class="num nowrap">${escapeHtml(
                    fmt(r.original_amount, r.original_currency)
                  )}</td>`;
                case 'original_currency':
                  return `<td>${escapeHtml(r.original_currency)}</td>`;
                case 'base_amount': {
                  const cls =
                    r.tx_type === 'INCOME' || r.tx_type === 'EXPENSE_REFUND'
                      ? 'pos'
                      : r.tx_type === 'EXPENSE' || r.tx_type === 'EXPENSE_BY_PERSON'
                      ? 'neg'
                      : '';
                  return `<td class="num nowrap ${cls}">${escapeHtml(fmt(r.base_amount))}</td>`;
                }
                case 'fx_rate_used':
                  return `<td class="num">${Number(r.fx_rate_used || 1).toFixed(4)}</td>`;
                case 'split_person_name':
                  return `<td>${escapeHtml(r.split_person_name || '—')}</td>`;
                case 'split_amount':
                  return `<td class="num">${
                    r.split_amount > 0 ? escapeHtml(fmt(r.split_amount, r.original_currency)) : '—'
                  }</td>`;
                case 'settlement_status':
                  return `<td>${escapeHtml(r.settlement_status)}</td>`;
                case 'notes':
                  return `<td class="notes">${escapeHtml(r.notes || '')}</td>`;
                default:
                  return `<td></td>`;
              }
            })
            .join('');
          return `<tr>${cells}</tr>`;
        })
        .join('\n');

      const totalCells = selectedCols
        .map((c, idx) => {
          if (idx === 0) {
            return `<td>${escapeHtml(labels.grandTotal)} (${result.summary.total_count.toLocaleString()})</td>`;
          }
          if (c === 'base_amount') {
            return `<td class="num nowrap">${escapeHtml(fmt(result.summary.total_volume_base))}</td>`;
          }
          return '<td></td>';
        })
        .join('');

      return `<table>
        <thead><tr>${headerCells}</tr></thead>
        <tbody>${bodyRows}</tbody>
        <tfoot><tr class="total-row">${totalCells}</tr></tfoot>
      </table>`;
    };

    const mainSheetHtml =
      groupBy === 'NONE'
        ? renderTransactionsTable()
        : renderGroupTable(getGroupDataset(result, groupBy), groupBy);

    const breakdownsHtml =
      options.includeBreakdowns !== false && groupBy === 'NONE' && result.byCategory.length > 0
        ? `
        <div class="section">
          <h2>${escapeHtml(labels.categoryBreakdown)}</h2>
          ${renderGroupTable(result.byCategory.slice(0, 20), 'CATEGORY')}
        </div>
        ${
          result.byMonth.length > 1
            ? `<div class="section">
                <h2>${escapeHtml(labels.monthlySummary)}</h2>
                ${renderGroupTable(result.byMonth, 'MONTH')}
              </div>`
            : ''
        }`
        : '';

    const summaryHtml =
      options.includeSummary !== false
        ? `<div class="kpi-grid">
            <div class="kpi-card">
              <div class="kpi-label">${escapeHtml(labels.totalRows)}</div>
              <div class="kpi-val">${result.summary.total_count.toLocaleString()}</div>
              <div class="kpi-sub">${escapeHtml(labels.avgAmount)}: ${escapeHtml(fmt(result.summary.avg_base))}</div>
            </div>
            <div class="kpi-card kpi-pos">
              <div class="kpi-label">${escapeHtml(labels.totalIncome)}</div>
              <div class="kpi-val pos">${escapeHtml(fmt(result.summary.total_income_base))}</div>
              <div class="kpi-sub">${escapeHtml(labels.minMax)}: ${escapeHtml(fmt(result.summary.min_base))}</div>
            </div>
            <div class="kpi-card kpi-neg">
              <div class="kpi-label">${escapeHtml(labels.totalExpense)}</div>
              <div class="kpi-val neg">${escapeHtml(fmt(result.summary.total_expense_base))}</div>
              <div class="kpi-sub">Max: ${escapeHtml(fmt(result.summary.max_base))}</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">${escapeHtml(labels.netCashflow)}</div>
              <div class="kpi-val ${result.summary.net_cashflow_base >= 0 ? 'pos' : 'neg'}">${escapeHtml(
            fmt(result.summary.net_cashflow_base)
          )}</div>
              <div class="kpi-sub">${escapeHtml(labels.totalTransfers)}: ${escapeHtml(
            fmt(result.summary.total_transfers_base)
          )}</div>
            </div>
          </div>`
        : '';

    const pageSizeCss =
      options.orientation === 'landscape' ? 'size: A4 landscape;' : 'size: A4 portrait;';

    return `<!DOCTYPE html>
<html lang="${lang}" dir="${isRtl ? 'rtl' : 'ltr'}">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { ${pageSizeCss} margin: 12mm 10mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      font-family: ${
        isRtl
          ? "'Vazirmatn', 'Tahoma', 'Segoe UI', system-ui, sans-serif"
          : "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif"
      };
      color: #0f172a;
      background: #ffffff;
      font-size: 11px;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #2563eb;
      padding-bottom: 12px;
      margin-bottom: 14px;
      gap: 16px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .logo {
      width: 34px;
      height: 34px;
      border-radius: 9px;
      background: #2563eb;
      color: #ffffff;
      font-weight: 700;
      font-size: 16px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    h1 { margin: 0; font-size: 18px; color: #0f172a; }
    .subtitle { margin-top: 2px; font-size: 11px; color: #475569; }
    .meta { text-align: ${isRtl ? 'left' : 'right'}; font-size: 10px; color: #475569; }
    .meta strong { color: #0f172a; }
    .badges { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
    .filter-pill {
      background: #eff6ff;
      color: #1d4ed8;
      border: 1px solid #bfdbfe;
      border-radius: 999px;
      padding: 2px 9px;
      font-size: 10px;
      font-weight: 600;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 16px;
    }
    .kpi-card {
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 10px 12px;
      background: #f8fafc;
    }
    .kpi-pos { background: #ecfdf5; border-color: #a7f3d0; }
    .kpi-neg { background: #fff1f2; border-color: #fecdd3; }
    .kpi-label { font-size: 10px; color: #475569; font-weight: 600; }
    .kpi-val { font-size: 14px; font-weight: 700; margin-top: 3px; font-variant-numeric: tabular-nums; }
    .kpi-sub { font-size: 9.5px; color: #64748b; margin-top: 2px; font-variant-numeric: tabular-nums; }
    h2 { font-size: 13px; margin: 16px 0 8px; color: #1e293b; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10px;
      margin-bottom: 14px;
    }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    th {
      background: #1e293b;
      color: #ffffff;
      font-weight: 600;
      padding: 7px 8px;
      text-align: ${isRtl ? 'right' : 'left'};
      border: 1px solid #1e293b;
      white-space: nowrap;
    }
    td {
      padding: 6px 8px;
      border-bottom: 1px solid #e2e8f0;
      border-inline: 1px solid #f1f5f9;
      vertical-align: top;
    }
    tbody tr:nth-child(even) { background: #f8fafc; }
    .num { text-align: ${isRtl ? 'left' : 'right'}; font-variant-numeric: tabular-nums; }
    .nowrap { white-space: nowrap; }
    .strong { font-weight: 600; color: #0f172a; }
    .muted { color: #64748b; }
    .notes { max-width: 240px; word-break: break-word; color: #475569; }
    .pos { color: #059669; font-weight: 600; }
    .neg { color: #dc2626; font-weight: 600; }
    .badge {
      display: inline-block;
      border-radius: 999px;
      padding: 1px 7px;
      font-size: 9px;
      font-weight: 600;
      white-space: nowrap;
    }
    .badge-pos { background: #d1fae5; color: #065f46; }
    .badge-neg { background: #ffe4e6; color: #9f1239; }
    .badge-neu { background: #e2e8f0; color: #334155; }
    .total-row td {
      background: #f1f5f9;
      font-weight: 700;
      border-top: 2px solid #94a3b8;
      border-bottom: 2px solid #94a3b8;
      color: #0f172a;
    }
    .section { page-break-inside: avoid; margin-top: 14px; }
    @media print {
      body { padding: 0; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">
      <div class="logo">J</div>
      <div>
        <h1>${escapeHtml(title)}</h1>
        ${options.subtitle ? `<div class="subtitle">${escapeHtml(options.subtitle)}</div>` : ''}
      </div>
    </div>
    <div class="meta">
      <div><strong>${escapeHtml(labels.period)}:</strong> ${escapeHtml(periodText)}</div>
      <div><strong>${escapeHtml(labels.generatedAt)}:</strong> ${escapeHtml(generatedDisplay)}</div>
      <div><strong>Currency:</strong> ${escapeHtml(result.summary.base_currency)}</div>
    </div>
  </div>

  ${
    filterBadges.length > 0
      ? `<div class="badges">${filterBadges
          .map((b) => `<span class="filter-pill">${escapeHtml(b)}</span>`)
          .join('')}</div>`
      : ''
  }

  ${summaryHtml}
  ${mainSheetHtml}
  ${breakdownsHtml}
</body>
</html>`;
  }

  exportXlsx(destPath: string, result: ReportResult, options: ReportExportOptions): string {
    const settings = this.ledger.getSettings();
    const lang = settings.ui_language;
    const labels = getLabels(lang);
    const title = options.title?.trim() || labels.reportTitleDefault;
    const selectedCols =
      options.columns && options.columns.length > 0 ? options.columns : DEFAULT_REPORT_COLUMNS;

    const wb = XLSX.utils.book_new();

    // 1. Summary Sheet
    const summaryRows: Array<Record<string, unknown>> = [
      { Metric: 'Report Title', Value: title },
      { Metric: labels.generatedAt, Value: new Date().toISOString().slice(0, 19).replace('T', ' ') },
      { Metric: 'Base Currency', Value: result.summary.base_currency },
      {
        Metric: labels.period,
        Value: `${result.summary.first_date ?? '—'} → ${result.summary.last_date ?? '—'}`,
      },
      { Metric: labels.totalRows, Value: result.summary.total_count },
      { Metric: labels.totalIncome, Value: Number(result.summary.total_income_base.toFixed(2)) },
      { Metric: labels.totalExpense, Value: Number(result.summary.total_expense_base.toFixed(2)) },
      { Metric: labels.netCashflow, Value: Number(result.summary.net_cashflow_base.toFixed(2)) },
      { Metric: labels.totalTransfers, Value: Number(result.summary.total_transfers_base.toFixed(2)) },
      { Metric: labels.avgAmount, Value: Number(result.summary.avg_base.toFixed(2)) },
      { Metric: 'Min Amount', Value: Number(result.summary.min_base.toFixed(2)) },
      { Metric: 'Max Amount', Value: Number(result.summary.max_base.toFixed(2)) },
    ];
    const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
    summarySheet['!cols'] = [{ wch: 24 }, { wch: 36 }];
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary');

    // 2. Transactions Sheet
    const txObjects = result.rows.map((r) => {
      const obj: Record<string, unknown> = {};
      for (const c of selectedCols) {
        const header = labels.cols[c] ?? c;
        switch (c) {
          case 'tx_date':
            obj[header] = formatDisplayDate(r.tx_date, settings.calendar_system, lang);
            break;
          case 'tx_type':
            obj[header] = labels.txTypes[r.tx_type] ?? r.tx_type;
            break;
          case 'entity_name':
            obj[header] = r.entity_name ?? '';
            break;
          case 'category_name':
            obj[header] = localizedCategoryName(r, lang);
            break;
          case 'source_wallet_name':
            obj[header] = r.source_wallet_name ?? '';
            break;
          case 'target_wallet_name':
            obj[header] = r.target_wallet_name ?? '';
            break;
          case 'original_amount':
            obj[header] = Number(r.original_amount);
            break;
          case 'original_currency':
            obj[header] = r.original_currency;
            break;
          case 'base_amount':
            obj[header] = Number(r.base_amount.toFixed(2));
            break;
          case 'fx_rate_used':
            obj[header] = Number(r.fx_rate_used);
            break;
          case 'split_person_name':
            obj[header] = r.split_person_name ?? '';
            break;
          case 'split_amount':
            obj[header] = Number(r.split_amount || 0);
            break;
          case 'settlement_status':
            obj[header] = r.settlement_status;
            break;
          case 'notes':
            obj[header] = r.notes ?? '';
            break;
        }
      }
      return obj;
    });

    // Append Grand Total row to Transactions sheet
    if (txObjects.length > 0) {
      const totalObj: Record<string, unknown> = {};
      selectedCols.forEach((c, idx) => {
        const header = labels.cols[c] ?? c;
        if (idx === 0) totalObj[header] = `${labels.grandTotal} (${result.summary.total_count})`;
        else if (c === 'base_amount')
          totalObj[header] = Number(result.summary.total_volume_base.toFixed(2));
        else totalObj[header] = '';
      });
      txObjects.push(totalObj);
    }

    const txSheet = XLSX.utils.json_to_sheet(txObjects);
    txSheet['!cols'] = selectedCols.map((c) => ({
      wch: c === 'notes' ? 36 : c === 'entity_name' || c === 'category_name' ? 22 : 16,
    }));
    XLSX.utils.book_append_sheet(wb, txSheet, 'Transactions');

    // 3. Breakdown Sheets
    const appendGroupSheet = (name: string, rows: ReportGroupRow[], mode: ReportGroupBy) => {
      if (rows.length === 0) return;
      const sheetRows = rows.map((r) => {
        const out: Record<string, unknown> = {
          [labels.groupCols.name]:
            mode === 'MONTH' ? getMonthLabel(r.label, settings.calendar_system, lang) : r.label,
          [labels.groupCols.detail]: r.sublabel ?? '',
          [labels.groupCols.count]: r.tx_count,
          [labels.groupCols.income]: Number(r.income_base.toFixed(2)),
          [labels.groupCols.expense]: Number(r.expense_base.toFixed(2)),
          [labels.groupCols.net]: Number(r.net_base.toFixed(2)),
          [labels.groupCols.volume]: Number(r.total_volume_base.toFixed(2)),
          [labels.groupCols.avg]: Number(r.avg_base.toFixed(2)),
          [labels.groupCols.share]: Number(r.share_pct.toFixed(2)),
        };
        if (mode === 'CATEGORY') {
          out[labels.groupCols.budget] = Number((r.budget_base ?? 0).toFixed(2));
        }
        if (mode === 'CURRENCY') {
          out[labels.groupCols.originalTotal] = Number((r.original_total ?? 0).toFixed(2));
        }
        return out;
      });
      const sheet = XLSX.utils.json_to_sheet(sheetRows);
      sheet['!cols'] = Object.keys(sheetRows[0] || {}).map((_, i) => ({
        wch: i === 0 ? 24 : 15,
      }));
      XLSX.utils.book_append_sheet(wb, sheet, name);
    };

    appendGroupSheet('By Category', result.byCategory, 'CATEGORY');
    appendGroupSheet('By Entity', result.byEntity, 'ENTITY');
    appendGroupSheet('By Wallet', result.byWallet, 'WALLET');
    appendGroupSheet('By Month', result.byMonth, 'MONTH');
    appendGroupSheet('By Currency', result.byCurrency, 'CURRENCY');

    XLSX.writeFile(wb, destPath);
    return destPath;
  }

  exportCsv(destPath: string, result: ReportResult, options: ReportExportOptions): string {
    const settings = this.ledger.getSettings();
    const lang = settings.ui_language;
    const labels = getLabels(lang);
    const groupBy: ReportGroupBy = options.groupBy ?? 'NONE';
    const lines: string[] = [];

    if (groupBy !== 'NONE') {
      const groupRows = getGroupDataset(result, groupBy);
      const headers = [
        labels.groupCols.name,
        labels.groupCols.detail,
        labels.groupCols.count,
        labels.groupCols.income,
        labels.groupCols.expense,
        labels.groupCols.net,
        labels.groupCols.volume,
        labels.groupCols.avg,
        labels.groupCols.share,
      ];
      lines.push(headers.map(escapeCsvCell).join(','));
      for (const r of groupRows) {
        const displayName =
          groupBy === 'MONTH' ? getMonthLabel(r.label, settings.calendar_system, lang) : r.label;
        lines.push(
          [
            displayName,
            r.sublabel ?? '',
            r.tx_count,
            r.income_base.toFixed(2),
            r.expense_base.toFixed(2),
            r.net_base.toFixed(2),
            r.total_volume_base.toFixed(2),
            r.avg_base.toFixed(2),
            r.share_pct.toFixed(2),
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      }
    } else {
      const selectedCols =
        options.columns && options.columns.length > 0 ? options.columns : DEFAULT_REPORT_COLUMNS;
      lines.push(selectedCols.map((c) => escapeCsvCell(labels.cols[c] ?? c)).join(','));
      for (const r of result.rows) {
        const vals = selectedCols.map((c) => {
          switch (c) {
            case 'tx_date':
              return formatDisplayDate(r.tx_date, settings.calendar_system, lang);
            case 'tx_type':
              return labels.txTypes[r.tx_type] ?? r.tx_type;
            case 'entity_name':
              return r.entity_name ?? '';
            case 'category_name':
              return localizedCategoryName(r, lang);
            case 'source_wallet_name':
              return r.source_wallet_name ?? '';
            case 'target_wallet_name':
              return r.target_wallet_name ?? '';
            case 'original_amount':
              return r.original_amount;
            case 'original_currency':
              return r.original_currency;
            case 'base_amount':
              return r.base_amount.toFixed(2);
            case 'fx_rate_used':
              return r.fx_rate_used;
            case 'split_person_name':
              return r.split_person_name ?? '';
            case 'split_amount':
              return r.split_amount;
            case 'settlement_status':
              return r.settlement_status;
            case 'notes':
              return r.notes ?? '';
            default:
              return '';
          }
        });
        lines.push(vals.map(escapeCsvCell).join(','));
      }
    }

    // UTF-8 BOM ensures Excel opens Persian & Turkish characters cleanly
    fs.writeFileSync(destPath, `\uFEFF${lines.join('\r\n')}`, 'utf-8');
    return destPath;
  }

  exportHtml(destPath: string, result: ReportResult, options: ReportExportOptions): string {
    const html = this.buildHtmlDocument(result, options);
    fs.writeFileSync(destPath, html, 'utf-8');
    return destPath;
  }

  exportJson(destPath: string, result: ReportResult, options: ReportExportOptions): string {
    const settings = this.ledger.getSettings();
    const payload = {
      title: options.title || getLabels(settings.ui_language).reportTitleDefault,
      generated_at: new Date().toISOString(),
      base_currency: settings.base_currency,
      calendar_system: settings.calendar_system,
      filter: options.filter,
      summary: result.summary,
      rows: result.rows,
      byCategory: result.byCategory,
      byEntity: result.byEntity,
      byWallet: result.byWallet,
      byMonth: result.byMonth,
      byCurrency: result.byCurrency,
    };
    fs.writeFileSync(destPath, JSON.stringify(payload, null, 2), 'utf-8');
    return destPath;
  }

  async exportToFile(
    destPath: string,
    options: ReportExportOptions
  ): Promise<{ filePath: string; rowCount: number }> {
    const result = this.ledger.queryReport(options.filter);
    switch (options.format) {
      case 'xlsx':
        this.exportXlsx(destPath, result, options);
        break;
      case 'csv':
        this.exportCsv(destPath, result, options);
        break;
      case 'html':
        this.exportHtml(destPath, result, options);
        break;
      case 'json':
        this.exportJson(destPath, result, options);
        break;
      case 'pdf': {
        if (!this.renderPdfFn) {
          throw new Error('PDF rendering is only available inside the Electron desktop runtime.');
        }
        const html = this.buildHtmlDocument(result, options);
        await this.renderPdfFn(html, {
          landscape: options.orientation === 'landscape',
          destPath,
        });
        break;
      }
      default:
        throw new Error(`Unsupported report export format: ${String(options.format)}`);
    }
    return { filePath: destPath, rowCount: result.rows.length };
  }
}
