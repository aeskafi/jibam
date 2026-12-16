import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { formatDisplayDate, parseFlexibleDate } from '../src/shared/calendar';
import { gregorianToJalali, jalaliToGregorian } from '../src/utils/dateEngine';
import {
  classifyImportRows,
  clusterSimilarNames,
  isJibamSnapshotJson,
  parseJsonSeedBuffer,
  parseJsonSnapshot,
  parseWorkbookBuffer,
} from '../src/shared/etl';

describe('Dual-Calendar & Date Normalization', () => {
  it('normalizes Jalali, Turkish DD.MM.YYYY, ISO, and Excel serial dates', () => {
    expect(parseFlexibleDate('۱۳۹۹/۰۴/۰۲')).toBe('2020-06-22');
    expect(parseFlexibleDate('27.10.2020')).toBe('2020-10-27');
    expect(parseFlexibleDate('2026-11-30')).toBe('2026-11-30');
    expect(parseFlexibleDate(44131)).toBe('2020-10-27');
    expect(parseFlexibleDate('46326')).toBe('2026-10-31');
    expect(parseFlexibleDate('#VALUE!')).toBeNull();
  });

  it('formats ISO dates in Jalali with Persian digits', () => {
    expect(formatDisplayDate('2020-06-22', 'JALALI', 'fa')).toBe('۱۳۹۹/۰۴/۰۲');
    expect(formatDisplayDate('2020-06-22', 'GREGORIAN', 'en')).toBe('2020-06-22');
  });

  it('enforces strict year-guard assertions in gregorianToJalali and jalaliToGregorian', () => {
    // Exact conversion assertions
    expect(gregorianToJalali('2026-12-03')).toEqual({ jy: 1405, jm: 9, jd: 12 });
    expect(gregorianToJalali('2025-03-18')).toEqual({ jy: 1403, jm: 12, jd: 28 });
    expect(jalaliToGregorian(1405, 9, 12)).toBe('2026-12-03');
    expect(formatDisplayDate('2025-03-18', 'JALALI', 'en')).toBe('1403/12/28');
    expect(formatDisplayDate('2025-03-18', 'GREGORIAN', 'en')).toBe('2025-03-18');

    // Guard: passing an already-Jalali year (< 1700) to gregorianToJalali must NOT subtract/add 621
    expect(gregorianToJalali('1405-09-12')).toEqual({ jy: 1405, jm: 9, jd: 12 });

    // Guard: passing an already-Gregorian year (> 1700) to jalaliToGregorian must NOT turn 2026 into 2647
    expect(jalaliToGregorian(2026, 12, 3)).toBe('2026-12-03');

    // Guard: out-of-range years return null
    expect(gregorianToJalali('2646-06-08')).toBeNull();
    expect(jalaliToGregorian(2646, 6, 8)).toBeNull();
  });
});

describe('Adaptive ETL & Fuzzy Clustering', () => {
  it('clusters noisy merchant variants like MarketA / M|arketA and Bank typos', () => {
    const clusters = clusterSimilarNames(
      ['BIM', 'B|IM', 'BiM', 'Central Bank', 'Central Bankk'],
      []
    );
    expect(clusters.length).toBe(2);
    expect(clusters[0].variants.length).toBe(3);
    expect(clusters[1].variants.length).toBe(2);
  });

  it('parses multi-sheet XLSX, detects Pattern A, skips summary/error rows, and classifies rows', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Date', 'From', 'To', 'Debit', 'Credit', 'Notes'],
      ['۱۳۹۹/۰۴/۰۲', 'Main Checking', 'B|IM', '150', '', 'Groceries'],
      ['27.10.2020', 'Main Checking', 'Credit Card', '500', '', 'CC Payment'],
      ['2026-11-30', 'Main Checking', 'Employer', '', '12000', 'Salary'],
      ['Account Balance', '', '', '11350', '', 'تراز حساب'],
      ['2026-11-30', 'Main Checking', 'Shop', '#VALUE!', '', 'Broken formula'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Nov2026');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const sheets = parseWorkbookBuffer(buf);
    expect(sheets.length).toBe(1);
    expect(sheets[0].detectedPattern).toBe('PATTERN_A_DEBIT_CREDIT');

    const rows = classifyImportRows({
      sheets,
      selectedSheets: ['Nov2026'],
      mapping: sheets[0].suggestedMapping,
      signConvention: 'POSITIVE_EXPENSE',
      defaultWalletName: 'Main Checking',
      defaultCurrency: 'TRY',
      baseCurrency: 'TRY',
      existingWallets: [
        { id: 1, name: 'Main Checking', type: 'CHECKING', base_currency: 'TRY', initial_balance: 0, is_archived: 0 },
        { id: 2, name: 'Credit Card', type: 'CREDIT_CARD', base_currency: 'TRY', initial_balance: 0, is_archived: 0 },
      ],
      nameResolutionMap: new Map([['B|IM', 'BIM']]),
    });

    const valid = rows.filter((r) => r.status === 'VALID');
    const skipped = rows.filter((r) => r.status !== 'VALID');
    expect(valid.length).toBe(3);
    expect(skipped.length).toBe(2);
    expect(valid[0].tx_date).toBe('2020-06-22');
    expect(valid[0].entity_name).toBe('BIM');
    expect(valid[1].tx_type).toBe('TRANSFER');
    expect(valid[2].tx_type).toBe('INCOME');
  });

  it('auto-detects canonical normalized schema, preserves Tx_Type, and classifies raw wallet transfers & person debts', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      [
        'Transaction_ID',
        'Source_Sheet',
        'Date',
        'Tx_Type',
        'Source_Wallet',
        'Target_Wallet_Or_Entity',
        'Target_Type',
        'Category',
        'Original_Amount',
        'Currency',
        'FX_Rate_To_TRY',
        'Amount_TRY',
        'Split_Person',
        'Split_Amount',
        'Status',
        'Notes',
      ],
      ['TX-1', 'S1', '2026-11-01', 'TRANSFER', 'Bank A', 'Bank B', 'WALLET', 'Transfer', 500, 'TL', 1, 500, '', '', 'SETTLED', 'Bank transfer'],
      ['TX-2', 'S1', 46326, 'EXCHANGE', 'Savings Safe', 'Cash', 'WALLET', 'Exchange', 100, 'USD', 34.5, 3450, '', '', 'SETTLED', 'Exchange USD to TRY'],
      ['TX-3', 'S1', '2026-11-02', 'EXPENSE', 'Cash', 'BIM', 'MERCHANT', 'Groceries', 120, 'TL', 1, 120, '', '', 'SETTLED', 'Total 120 TL'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Normalized_Ledger');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const sheets = parseWorkbookBuffer(buf);
    expect(sheets[0].detectedPattern).toBe('CANONICAL_NORMALIZED');

    const rows = classifyImportRows({
      sheets,
      selectedSheets: ['Normalized_Ledger'],
      mapping: sheets[0].suggestedMapping,
      signConvention: 'POSITIVE_EXPENSE',
      defaultWalletName: 'Cash',
      defaultCurrency: 'TRY',
      baseCurrency: 'TRY',
      existingWallets: [],
      nameResolutionMap: new Map(),
    });
    expect(rows.filter((r) => r.status === 'VALID').length).toBe(3);
    expect(rows[0].tx_type).toBe('TRANSFER');
    expect(rows[0].original_currency).toBe('TRY');
    expect(rows[1].tx_type).toBe('EXCHANGE');
    expect(rows[1].tx_date).toBe('2026-10-31');
    expect(rows[2].tx_type).toBe('EXPENSE');
  });

  it('parses JSON seed format directly', () => {
    const json = JSON.stringify({
      wallets: [{ Wallet_Name: 'Bank A', Default_Currency: 'IRR' }],
      transactions: [
        {
          Date: '2020-06-22',
          Tx_Type: 'TRANSFER',
          Source_Wallet: 'Bank A',
          Target_Wallet_Or_Entity: 'Bank B',
          Target_Type: 'WALLET',
          Original_Amount: 400000,
          Currency: 'IRR',
          FX_Rate_To_TRY: 0,
          Amount_TRY: 0,
          Status: 'SETTLED',
          Notes: 'Bank transfer',
        },
      ],
    });
    const payload = parseJsonSeedBuffer(json, 'TRY');
    expect(payload.newWallets.length).toBe(1);
    expect(payload.transactions.length).toBe(1);
    expect(payload.transactions[0].tx_type).toBe('TRANSFER');
    expect(payload.transactions[0].target_wallet_name).toBe('Bank B');
  });

  it('auto-classifies negative-amount row from Person to Merchant as EXPENSE_BY_PERSON', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Date', 'From', 'To', 'Amount', 'Notes'],
      ['2026-12-01', 'Alice Morgan', 'BIM', '-250', 'Groceries paid by Alice'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Raw');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const sheets = parseWorkbookBuffer(buf);
    const rows = classifyImportRows({
      sheets,
      selectedSheets: ['Raw'],
      mapping: sheets[0].suggestedMapping,
      signConvention: 'POSITIVE_EXPENSE',
      defaultWalletName: 'Cash',
      defaultCurrency: 'TRY',
      baseCurrency: 'TRY',
      existingWallets: [],
      existingEntities: [
        { id: 1, name: 'Alice Morgan', entity_type: 'PERSON', default_category_id: null, aliases_json: '[]' },
      ],
      nameResolutionMap: new Map(),
    });

    expect(rows.length).toBe(1);
    expect(rows[0].tx_type).toBe('EXPENSE_BY_PERSON');
    expect(rows[0].split_person_name).toBe('Alice Morgan');
    expect(rows[0].entity_name).toBe('BIM');
    expect(rows[0].original_amount).toBe(250);
  });

  it('classifies inflow from known Person with service/fee keywords as INCOME instead of DEBT_SETTLEMENT', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Date', 'From', 'To', 'Debit', 'Credit', 'Notes'],
      ['2026-12-01', 'Checking Bank', 'Bob Taylor', '', '2500', 'Website design service fee'],
      ['2026-12-02', 'Checking Bank', 'Bob Taylor', '', '300', 'Payback for dinner'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Raw');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const sheets = parseWorkbookBuffer(buf);
    const rows = classifyImportRows({
      sheets,
      selectedSheets: ['Raw'],
      mapping: sheets[0].suggestedMapping,
      signConvention: 'POSITIVE_EXPENSE',
      defaultWalletName: 'Checking Bank',
      defaultCurrency: 'TRY',
      baseCurrency: 'TRY',
      existingWallets: [],
      existingEntities: [
        { id: 1, name: 'Bob Taylor', entity_type: 'PERSON', default_category_id: null, aliases_json: '[]' },
      ],
      nameResolutionMap: new Map(),
    });

    expect(rows[0].tx_type).toBe('INCOME');
    expect(rows[1].tx_type).toBe('DEBT_SETTLEMENT');
  });

  it('detects Jibam snapshot JSON and resolves wallet/entity/category FKs without defaulting to Cash', () => {
    const snapshot = {
      exported_at: '2026-12-10T11:56:14.923Z',
      version: 1,
      settings: [{ id: 1, base_currency: 'TRY', ui_language: 'en', calendar_system: 'GREGORIAN', smtp_config_json: '{}', backup_schedule: 'NONE' }],
      wallets: [
        { id: 81, name: 'Cash', type: 'PHYSICAL_CASH', base_currency: 'TRY', initial_balance: 0, is_archived: 0, credit_limit: 0 },
        { id: 85, name: 'Checking Bank', type: 'CHECKING', base_currency: 'TRY', initial_balance: 0, is_archived: 0, credit_limit: 0 },
        { id: 78, name: 'Bank A', type: 'CHECKING', base_currency: 'IRR', initial_balance: 0, is_archived: 1, credit_limit: 0 },
      ],
      categories: [
        { id: 3, name_en: 'Housing & Rent', name_fa: 'مسکن و اجاره', name_tr: 'Kira & Konut', parent_id: null, flow_type: 'EXPENSE', monthly_budget: 0 },
      ],
      entities: [
        { id: 9505, name: 'Landlord', entity_type: 'MERCHANT', default_category_id: 3, aliases_json: '["Owner"]' },
        { id: 9342, name: 'Charlie', entity_type: 'PERSON', default_category_id: null, aliases_json: '[]' },
      ],
      transactions: [
        {
          id: 1,
          tx_date: '2026-12-10',
          tx_type: 'EXPENSE',
          source_wallet_id: 85,
          target_wallet_id: null,
          entity_id: 9505,
          category_id: 3,
          original_amount: 15000,
          original_currency: 'TRY',
          target_amount: null,
          target_currency: null,
          base_amount: 15000,
          fx_rate_used: 1,
          fx_source: 'MANUAL',
          split_person_id: 9342,
          split_amount: 5000,
          settlement_status: 'OPEN',
          notes: 'Rent',
          created_at: '2026-12-10 11:47:26',
        },
        {
          id: 2,
          tx_date: '2026-12-03',
          tx_type: 'BALANCE_ADJUSTMENT',
          source_wallet_id: 78,
          target_wallet_id: 78,
          entity_id: null,
          category_id: null,
          original_amount: 500000,
          original_currency: 'IRR',
          target_amount: 500000,
          target_currency: 'IRR',
          base_amount: 24.6,
          fx_rate_used: 0.0000492,
          fx_source: 'MANUAL',
          split_person_id: null,
          split_amount: 0,
          settlement_status: 'SETTLED',
          notes: 'Reconciliation (+500000 IRR)',
          created_at: '2026-12-03 08:24:11',
        },
        {
          id: 3,
          tx_date: '2026-12-08',
          tx_type: 'DEBT_SETTLEMENT',
          source_wallet_id: 85,
          target_wallet_id: 85,
          entity_id: 9342,
          category_id: null,
          original_amount: 5000,
          original_currency: 'TRY',
          target_amount: 5000,
          target_currency: 'TRY',
          base_amount: 5000,
          fx_rate_used: 1,
          fx_source: 'MANUAL',
          split_person_id: null,
          split_amount: 0,
          settlement_status: 'SETTLED',
          notes: 'Paid back rent share',
          created_at: '2026-12-08 09:00:00',
        },
      ],
      fx_rates_cache: [
        { id: 1, from_currency: 'USD', to_currency: 'TRY', rate: 51.09, fetched_at: '2026-12-10 11:52:05' },
      ],
      recurring_subscriptions: [
        { id: 1, name: 'Netflix', wallet_id: 85, amount: 379.99, currency: 'TRY', billing_cycle: 'MONTHLY', next_renewal_date: '2026-12-12', auto_log: 1, category_id: null, entity_id: null },
      ],
    };

    const jsonText = JSON.stringify(snapshot);
    expect(isJibamSnapshotJson(snapshot)).toBe(true);
    expect(parseJsonSnapshot(jsonText)).not.toBeNull();

    // Flat seed must NOT be misidentified as a snapshot
    const flatSeed = {
      wallets: [{ Wallet_Name: 'Cash', Default_Currency: 'TRY' }],
      transactions: [{ Date: '2026-12-01', Source_Wallet: 'Cash', Original_Amount: 100 }],
    };
    expect(isJibamSnapshotJson(flatSeed)).toBe(false);

    const payload = parseJsonSeedBuffer(jsonText, 'TRY');
    expect(payload.newWallets.length).toBe(3);
    expect(payload.newWallets.find((w) => w.name === 'Bank A')?.is_archived).toBe(1);
    expect(payload.newEntities.length).toBe(2);
    expect(payload.newEntities.find((e) => e.name === 'Landlord')?.aliases).toEqual(['Owner']);
    expect(payload.newEntities.find((e) => e.name === 'Charlie')?.entity_type).toBe('PERSON');
    expect(payload.fxRates?.length).toBe(1);
    expect(payload.newSubscriptions?.length).toBe(1);
    expect(payload.newSubscriptions?.[0].wallet_name).toBe('Checking Bank');

    expect(payload.transactions.length).toBe(3);
    expect(payload.transactions[0].source_wallet_name).toBe('Checking Bank');
    expect(payload.transactions[0].entity_name).toBe('Landlord');
    expect(payload.transactions[0].split_person_name).toBe('Charlie');
    expect(payload.transactions[0].category_name).toBe('Housing & Rent');
    // Positive BALANCE_ADJUSTMENT must keep target_wallet_name and target_amount
    expect(payload.transactions[1].source_wallet_name).toBe('Bank A');
    expect(payload.transactions[1].target_wallet_name).toBe('Bank A');
    expect(payload.transactions[1].target_amount).toBe(500000);
    // Snapshot DEBT_SETTLEMENT must NOT be mutated into INCOME even when notes contain "rent"
    expect(payload.transactions[2].tx_type).toBe('DEBT_SETTLEMENT');
    expect(payload.transactions[2].entity_name).toBe('Charlie');
  });
});
