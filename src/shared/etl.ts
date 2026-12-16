import * as XLSX from 'xlsx';
import { parseFlexibleDate, toLatinDigits } from './calendar';
import { normalizeCurrencyCode } from './currencies';
import type {
  BillingCycle,
  Entity,
  EntityType,
  FlowType,
  FxSource,
  ImportCommitPayload,
  JibamSnapshotPayload,
  SettlementStatus,
  TxType,
  Wallet,
  WalletType,
} from './types';

export type LayoutPattern =
  | 'CANONICAL_NORMALIZED'
  | 'PATTERN_A_DEBIT_CREDIT'
  | 'PATTERN_B_SIGNED'
  | 'PATTERN_C_MULTICURRENCY';

export type SignConvention = 'POSITIVE_EXPENSE' | 'POSITIVE_INCOME';

export interface ColumnMapping {
  dateCol: string | null;
  txTypeCol: string | null;
  debitCol: string | null;
  creditCol: string | null;
  amountCol: string | null;
  currencyCol: string | null;
  rateCol: string | null;
  convertedCol: string | null;
  fromWalletCol: string | null;
  toWalletCol: string | null;
  targetTypeCol: string | null;
  entityCol: string | null;
  categoryCol: string | null;
  splitPersonCol: string | null;
  splitAmountCol: string | null;
  statusCol: string | null;
  notesCol: string | null;
}

export interface ParsedSheet {
  name: string;
  headers: string[];
  rows: Record<string, unknown>[];
  detectedPattern: LayoutPattern;
  suggestedMapping: ColumnMapping;
}

export interface NameCluster {
  id: string;
  canonicalName: string;
  variants: string[];
  matchedEntityId: number | null;
}

export interface ClassifiedImportRow {
  rowId: string;
  sheetName: string;
  rowIndex: number;
  tx_date: string;
  tx_type: TxType;
  source_wallet_name: string;
  target_wallet_name: string | null;
  entity_name: string | null;
  entity_type: EntityType | null;
  category_name: string | null;
  original_amount: number;
  original_currency: string;
  fx_rate_used: number;
  fx_source: FxSource;
  base_amount: number;
  split_person_name: string | null;
  split_amount: number;
  settlement_status: SettlementStatus;
  notes: string;
  status: 'VALID' | 'SKIPPED_SUMMARY' | 'SKIPPED_ERROR';
  skipReason?: string;
}

const VALID_TX_TYPES = new Set<TxType>([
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
]);

const SERVICE_INCOME_KEYWORDS = [
  'process',
  'service',
  'business plan',
  'website',
  'salary',
  'lesson',
  'commision',
  'commission',
  'fee',
  'airbnb',
  'rent',
];

function hasServiceIncomeKeyword(notesLower: string): boolean {
  return SERVICE_INCOME_KEYWORDS.some((kw) => notesLower.includes(kw));
}

const KNOWN_PERSON_HINTS = [
  'mom',
  'dad',
  'mother',
  'father',
  'brother',
  'sister',
  'partner',
  'spouse',
  'roommate',
  'friend',
  'landlord',
];

export function isKnownPersonName(name: string): boolean {
  const norm = name.trim().toLowerCase();
  if (!norm) return false;
  return KNOWN_PERSON_HINTS.some((hint) => norm.includes(hint));
}

const EXACT_SUMMARY_LABELS = [
  'account balance',
  'account balanced',
  'accounts settled',
  'opening balance',
  'closing balance',
  'total balance',
  'grand total',
  'total',
  'تراز حساب',
  'مانده حساب',
  'جمع کل',
];

const FORMULA_ERROR_RE = /^#(VALUE|REF|N\/A|DIV\/0|NAME\?|NUM!)!?$/i;

export function normalizeTextForMatch(raw: string): string {
  return toLatinDigits(raw)
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[|_~`'".,;:!?()[\]{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }
  return dp[n];
}

export function similarityScore(rawA: string, rawB: string): number {
  const a = normalizeTextForMatch(rawA);
  const b = normalizeTextForMatch(rawB);
  if (!a || !b) return 0;
  if (a === b) return 1;

  const maxLen = Math.max(a.length, b.length);
  const levSim = 1 - levenshtein(a, b) / maxLen;

  const tokensA = new Set(a.split(' ').filter(Boolean));
  const tokensB = new Set(b.split(' ').filter(Boolean));
  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  const jaccard = union > 0 ? intersection / union : 0;

  return Math.max(levSim, jaccard * 0.9 + levSim * 0.1);
}

export function clusterSimilarNames(
  names: string[],
  existingEntities: Entity[],
  threshold = 0.78
): NameCluster[] {
  const unique = Array.from(new Set(names.map((n) => n.trim()).filter(Boolean)));
  const clusters: NameCluster[] = [];

  for (const name of unique) {
    let matchedExisting: Entity | null = null;
    const normName = normalizeTextForMatch(name);
    for (const ent of existingEntities) {
      if (normalizeTextForMatch(ent.name) === normName) {
        matchedExisting = ent;
        break;
      }
      const aliases: string[] = JSON.parse(ent.aliases_json || '[]');
      if (aliases.some((a) => normalizeTextForMatch(a) === normName)) {
        matchedExisting = ent;
        break;
      }
    }

    if (matchedExisting) {
      let existingCluster = clusters.find((c) => c.matchedEntityId === matchedExisting!.id);
      if (!existingCluster) {
        existingCluster = {
          id: `ent-${matchedExisting.id}`,
          canonicalName: matchedExisting.name,
          variants: [],
          matchedEntityId: matchedExisting.id,
        };
        clusters.push(existingCluster);
      }
      if (!existingCluster.variants.includes(name)) {
        existingCluster.variants.push(name);
      }
      continue;
    }

    let bestCluster: NameCluster | null = null;
    let bestScore = 0;
    for (const c of clusters) {
      const score = Math.max(
        similarityScore(name, c.canonicalName),
        ...c.variants.map((v) => similarityScore(name, v))
      );
      if (score >= threshold && score > bestScore) {
        bestScore = score;
        bestCluster = c;
      }
    }

    if (bestCluster) {
      bestCluster.variants.push(name);
    } else {
      clusters.push({
        id: `cluster-${clusters.length + 1}`,
        canonicalName: name,
        variants: [name],
        matchedEntityId: null,
      });
    }
  }

  return clusters;
}

export function cleanNumber(raw: unknown): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  const str = toLatinDigits(String(raw)).trim();
  if (!str || FORMULA_ERROR_RE.test(str)) return null;

  const isParenNegative = /^\(.*\)$/.test(str);
  const cleaned = str.replace(/[٬,]/g, '').replace(/[^\d.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return isParenNegative ? -Math.abs(num) : num;
}

function findHeaderCol(headers: string[], patterns: RegExp[]): string | null {
  for (const h of headers) {
    const norm = h.trim().toLowerCase();
    if (patterns.some((re) => re.test(norm))) return h;
  }
  return null;
}

function findExactHeader(headers: string[], exactName: string): string | null {
  const lower = exactName.toLowerCase();
  return headers.find((h) => h.trim().toLowerCase() === lower) ?? null;
}

export function detectSheetSchema(headers: string[]): {
  detectedPattern: LayoutPattern;
  suggestedMapping: ColumnMapping;
} {
  // Check for Canonical Normalized Workbook schema first
  const canonDate = findExactHeader(headers, 'Date');
  const canonTxType = findExactHeader(headers, 'Tx_Type');
  const canonSource = findExactHeader(headers, 'Source_Wallet');
  const canonTarget = findExactHeader(headers, 'Target_Wallet_Or_Entity');
  const canonAmount = findExactHeader(headers, 'Original_Amount');
  const canonCurr = findExactHeader(headers, 'Currency');
  const canonRate = findExactHeader(headers, 'FX_Rate_To_TRY');
  const canonTry = findExactHeader(headers, 'Amount_TRY');

  if (canonDate && canonTxType && canonSource && canonTarget && canonAmount && canonCurr) {
    return {
      detectedPattern: 'CANONICAL_NORMALIZED',
      suggestedMapping: {
        dateCol: canonDate,
        txTypeCol: canonTxType,
        debitCol: null,
        creditCol: null,
        amountCol: canonAmount,
        currencyCol: canonCurr,
        rateCol: canonRate ?? findHeaderCol(headers, [/fx_?rate/i, /rate/i]),
        convertedCol: canonTry ?? findHeaderCol(headers, [/amount_?try/i, /converted/i, /base/i]),
        fromWalletCol: canonSource,
        toWalletCol: canonTarget,
        targetTypeCol: findExactHeader(headers, 'Target_Type'),
        entityCol: null,
        categoryCol: findExactHeader(headers, 'Category'),
        splitPersonCol: findExactHeader(headers, 'Split_Person'),
        splitAmountCol: findExactHeader(headers, 'Split_Amount'),
        statusCol: findExactHeader(headers, 'Status'),
        notesCol: findExactHeader(headers, 'Notes'),
      },
    };
  }

  const dateCol = findHeaderCol(headers, [/^date$/i, /date/i, /تاریخ/, /tarih/i, /روز/]);
  const txTypeCol = findHeaderCol(headers, [/^tx_?type$/i, /^type$/i, /نوع/]);
  const debitCol = findHeaderCol(headers, [/debit/i, /withdraw/i, /برداشت/, /خروجی/, /gider/i, /çıkan/i, /borç/i]);
  const creditCol = findHeaderCol(headers, [/credit/i, /deposit/i, /واریز/, /ورودی/, /gelir/i, /gelen/i, /alacak/i]);
  const amountCol = findHeaderCol(headers, [/^original_?amount$/i, /^amount$/i, /^total$/i, /مبلغ/, /tutar/i, /جمع/, /هزینه/]);
  const currencyCol = findHeaderCol(headers, [/^currency$/i, /curr/i, /ارز/, /واحد/, /para birimi/i, /döviz/i]);
  const rateCol = findHeaderCol(headers, [/fx_?rate/i, /rate/i, /^fx$/i, /نرخ/, /kur/i]);
  const convertedCol = findHeaderCol(headers, [/amount_?try/i, /converted/i, /base_?amount/i, /معادل/, /karşılık/i]);
  const fromWalletCol = findHeaderCol(headers, [/^source_?wallet$/i, /^from$/i, /source/i, /از حساب/, /مبدا/, /kaynak/i, /hesap/i, /wallet/i]);
  const toWalletCol = findHeaderCol(headers, [/^target_?wallet_?or_?entity$/i, /^to$/i, /target_?wallet/i, /به حساب/, /مقصد/, /hedef/i]);
  const targetTypeCol = findHeaderCol(headers, [/^target_?type$/i]);
  const entityCol = findHeaderCol(headers, [/merchant/i, /payee/i, /person/i, /entity/i, /فروشگاه/, /شخص/, /طرف حساب/, /kişi/i, /kurum/i]);
  const categoryCol = findHeaderCol(headers, [/^category$/i, /category/i, /دسته‌بندی/, /دسته/, /kategori/i]);
  const splitPersonCol = findHeaderCol(headers, [/split_?person/i]);
  const splitAmountCol = findHeaderCol(headers, [/split_?amount/i]);
  const statusCol = findHeaderCol(headers, [/^status$/i, /settlement/i]);
  const notesCol = findHeaderCol(headers, [/^notes$/i, /note/i, /comment/i, /desc/i, /memo/i, /توضیح/, /شرح/, /یادداشت/, /açıklama/i]);

  let detectedPattern: LayoutPattern = 'PATTERN_B_SIGNED';
  if (debitCol && creditCol) {
    detectedPattern = 'PATTERN_A_DEBIT_CREDIT';
  } else if (currencyCol && (rateCol || convertedCol)) {
    detectedPattern = 'PATTERN_C_MULTICURRENCY';
  }

  return {
    detectedPattern,
    suggestedMapping: {
      dateCol,
      txTypeCol,
      debitCol,
      creditCol,
      amountCol,
      currencyCol,
      rateCol,
      convertedCol,
      fromWalletCol,
      toWalletCol,
      targetTypeCol,
      entityCol,
      categoryCol,
      splitPersonCol,
      splitAmountCol,
      statusCol,
      notesCol,
    },
  };
}

export function parseWorkbookBuffer(buffer: ArrayBuffer | Uint8Array): ParsedSheet[] {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheets: ParsedSheet[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    if (matrix.length < 2) continue;

    let headerIdx = 0;
    for (let i = 0; i < Math.min(10, matrix.length); i++) {
      const nonEmpty = (matrix[i] || []).filter((c) => String(c ?? '').trim().length > 0);
      if (nonEmpty.length >= 2) {
        headerIdx = i;
        break;
      }
    }

    const rawHeaders = (matrix[headerIdx] || []).map((h, idx) => {
      const s = String(h ?? '').trim();
      return s || `Column_${idx + 1}`;
    });

    const rows: Record<string, unknown>[] = [];
    for (let r = headerIdx + 1; r < matrix.length; r++) {
      const rowArr = matrix[r] || [];
      const hasAny = rowArr.some((c) => String(c ?? '').trim().length > 0);
      if (!hasAny) continue;
      const obj: Record<string, unknown> = {};
      rawHeaders.forEach((h, idx) => {
        obj[h] = rowArr[idx] ?? '';
      });
      rows.push(obj);
    }

    if (rows.length === 0) continue;
    const { detectedPattern, suggestedMapping } = detectSheetSchema(rawHeaders);
    sheets.push({
      name: sheetName,
      headers: rawHeaders,
      rows,
      detectedPattern,
      suggestedMapping,
    });
  }

  return sheets;
}

function isSummaryLabel(val: string): boolean {
  const norm = val.trim().toLowerCase();
  if (!norm) return false;
  return EXACT_SUMMARY_LABELS.some((lbl) => norm === lbl || norm.startsWith(`${lbl}:`));
}

export function classifyImportRows(params: {
  sheets: ParsedSheet[];
  selectedSheets: string[];
  mapping: ColumnMapping;
  signConvention: SignConvention;
  defaultWalletName: string;
  defaultCurrency: string;
  baseCurrency: string;
  existingWallets: Wallet[];
  existingEntities?: Entity[];
  nameResolutionMap: Map<string, string>;
}): ClassifiedImportRow[] {
  const {
    sheets,
    selectedSheets,
    mapping,
    signConvention,
    defaultWalletName,
    defaultCurrency,
    baseCurrency,
    existingWallets,
    existingEntities = [],
    nameResolutionMap,
  } = params;

  const walletCurrencyMap = new Map<string, string>();
  const knownWalletSet = new Set<string>();
  for (const w of existingWallets) {
    const key = normalizeTextForMatch(w.name);
    walletCurrencyMap.set(key, w.base_currency);
    knownWalletSet.add(key);
  }

  const knownPeopleSet = new Set<string>();
  for (const e of existingEntities) {
    if (e.entity_type === 'PERSON') {
      knownPeopleSet.add(normalizeTextForMatch(e.name));
      const aliases: string[] = JSON.parse(e.aliases_json || '[]');
      for (const a of aliases) knownPeopleSet.add(normalizeTextForMatch(a));
    }
  }

  // Also treat non-person Source_Wallet values in the uploaded sheets as known user wallets
  for (const sheet of sheets) {
    if (!selectedSheets.includes(sheet.name)) continue;
    if (mapping.fromWalletCol) {
      for (const row of sheet.rows) {
        const sw = String(row[mapping.fromWalletCol] ?? '').trim();
        if (sw && !knownPeopleSet.has(normalizeTextForMatch(sw)) && !isKnownPersonName(sw)) {
          knownWalletSet.add(normalizeTextForMatch(sw));
        }
      }
    }
  }

  const resolveName = (raw: unknown): string => {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    return nameResolutionMap.get(s) ?? s;
  };

  const results: ClassifiedImportRow[] = [];

  for (const sheet of sheets) {
    if (!selectedSheets.includes(sheet.name)) continue;

    sheet.rows.forEach((row, idx) => {
      const rowId = `${sheet.name}-${idx + 1}`;
      const rawDate = mapping.dateCol ? row[mapping.dateCol] : null;
      const fromRaw = resolveName(mapping.fromWalletCol ? row[mapping.fromWalletCol] : '');
      const toRaw = resolveName(mapping.toWalletCol ? row[mapping.toWalletCol] : '');
      const entityRaw = resolveName(mapping.entityCol ? row[mapping.entityCol] : '');
      const counterparty = entityRaw || toRaw;

      // 1. Strict Summary / Noise row check
      const dateStr = String(rawDate ?? '').trim();
      if (
        isSummaryLabel(dateStr) ||
        (isSummaryLabel(counterparty) && !fromRaw) ||
        (isSummaryLabel(fromRaw) && !counterparty)
      ) {
        results.push({
          rowId,
          sheetName: sheet.name,
          rowIndex: idx + 1,
          tx_date: '',
          tx_type: 'EXPENSE',
          source_wallet_name: defaultWalletName,
          target_wallet_name: null,
          entity_name: null,
          entity_type: null,
          category_name: null,
          original_amount: 0,
          original_currency: defaultCurrency,
          fx_rate_used: 1,
          fx_source: 'MANUAL',
          base_amount: 0,
          split_person_name: null,
          split_amount: 0,
          settlement_status: 'SETTLED',
          notes: `${dateStr} ${fromRaw} ${counterparty}`.trim(),
          status: 'SKIPPED_SUMMARY',
          skipReason: 'Summary Row',
        });
        return;
      }

      // 2. Check formula errors in key cells
      const keyCells = [
        rawDate,
        mapping.debitCol ? row[mapping.debitCol] : null,
        mapping.creditCol ? row[mapping.creditCol] : null,
        mapping.amountCol ? row[mapping.amountCol] : null,
      ];
      if (keyCells.some((v) => v != null && FORMULA_ERROR_RE.test(String(v).trim()))) {
        results.push({
          rowId,
          sheetName: sheet.name,
          rowIndex: idx + 1,
          tx_date: '',
          tx_type: 'EXPENSE',
          source_wallet_name: defaultWalletName,
          target_wallet_name: null,
          entity_name: null,
          entity_type: null,
          category_name: null,
          original_amount: 0,
          original_currency: defaultCurrency,
          fx_rate_used: 1,
          fx_source: 'MANUAL',
          base_amount: 0,
          split_person_name: null,
          split_amount: 0,
          settlement_status: 'SETTLED',
          notes: '',
          status: 'SKIPPED_ERROR',
          skipReason: 'Formula Error (#VALUE! / #REF!)',
        });
        return;
      }

      // 3. Universal Date Parsing
      const isoDate = parseFlexibleDate(rawDate);
      if (!isoDate) {
        results.push({
          rowId,
          sheetName: sheet.name,
          rowIndex: idx + 1,
          tx_date: '',
          tx_type: 'EXPENSE',
          source_wallet_name: defaultWalletName,
          target_wallet_name: null,
          entity_name: null,
          entity_type: null,
          category_name: null,
          original_amount: 0,
          original_currency: defaultCurrency,
          fx_rate_used: 1,
          fx_source: 'MANUAL',
          base_amount: 0,
          split_person_name: null,
          split_amount: 0,
          settlement_status: 'SETTLED',
          notes: String(rawDate ?? ''),
          status: 'SKIPPED_ERROR',
          skipReason: `Invalid Date: "${String(rawDate ?? '')}"`,
        });
        return;
      }

      // 4. Amount & Flow Direction
      let amount = 0;
      let isIncome = false;

      if (mapping.debitCol || mapping.creditCol) {
        const debit = mapping.debitCol ? (cleanNumber(row[mapping.debitCol]) ?? 0) : 0;
        const credit = mapping.creditCol ? (cleanNumber(row[mapping.creditCol]) ?? 0) : 0;
        if (Math.abs(credit) > 0 && Math.abs(debit) === 0) {
          amount = Math.abs(credit);
          isIncome = true;
        } else {
          amount = Math.abs(debit);
          isIncome = false;
        }
      } else if (mapping.amountCol) {
        const signed = cleanNumber(row[mapping.amountCol]);
        if (signed == null || signed === 0) {
          results.push({
            rowId,
            sheetName: sheet.name,
            rowIndex: idx + 1,
            tx_date: isoDate,
            tx_type: 'EXPENSE',
            source_wallet_name: defaultWalletName,
            target_wallet_name: null,
            entity_name: null,
            entity_type: null,
            category_name: null,
            original_amount: 0,
            original_currency: defaultCurrency,
            fx_rate_used: 1,
            fx_source: 'MANUAL',
            base_amount: 0,
            split_person_name: null,
            split_amount: 0,
            settlement_status: 'SETTLED',
            notes: '',
            status: 'SKIPPED_ERROR',
            skipReason: 'Zero Amount',
          });
          return;
        }
        amount = Math.abs(signed);
        isIncome = signConvention === 'POSITIVE_INCOME' ? signed > 0 : signed < 0;
      }

      if (amount === 0) {
        results.push({
          rowId,
          sheetName: sheet.name,
          rowIndex: idx + 1,
          tx_date: isoDate,
          tx_type: 'EXPENSE',
          source_wallet_name: defaultWalletName,
          target_wallet_name: null,
          entity_name: null,
          entity_type: null,
          category_name: null,
          original_amount: 0,
          original_currency: defaultCurrency,
          fx_rate_used: 1,
          fx_source: 'MANUAL',
          base_amount: 0,
          split_person_name: null,
          split_amount: 0,
          settlement_status: 'SETTLED',
          notes: '',
          status: 'SKIPPED_ERROR',
          skipReason: 'Zero Amount',
        });
        return;
      }

      // 5. Currency & FX
      const rawCurr = mapping.currencyCol ? String(row[mapping.currencyCol] ?? '') : '';
      const original_currency = normalizeCurrencyCode(rawCurr, defaultCurrency);
      const rateFromCol = mapping.rateCol ? cleanNumber(row[mapping.rateCol]) : null;
      const convFromCol = mapping.convertedCol ? cleanNumber(row[mapping.convertedCol]) : null;

      let fx_rate_used = rateFromCol && rateFromCol > 0 ? rateFromCol : 1;
      let base_amount = convFromCol != null && convFromCol > 0 ? Math.abs(convFromCol) : amount * fx_rate_used;
      if (original_currency === baseCurrency) {
        fx_rate_used = 1;
        base_amount = amount;
      } else if (convFromCol != null && convFromCol > 0 && amount > 0 && (!rateFromCol || rateFromCol <= 0)) {
        fx_rate_used = Math.abs(convFromCol) / amount;
      } else if (rateFromCol === 0 && convFromCol === 0) {
        // Canonical workbook has 0 for historical IRR rates not yet converted
        fx_rate_used = 0;
        base_amount = 0;
      }

      // 6. Wallets, Entity, Target_Type & Classification
      const fromWallet = fromRaw || defaultWalletName;
      const notes = String(mapping.notesCol ? (row[mapping.notesCol] ?? '') : '').trim();
      const notesLower = notes.toLowerCase();
      const category_name = mapping.categoryCol
        ? String(row[mapping.categoryCol] ?? '').trim() || null
        : null;
      const split_person_name = mapping.splitPersonCol
        ? resolveName(row[mapping.splitPersonCol]) || null
        : null;
      const split_amount = mapping.splitAmountCol
        ? Math.abs(cleanNumber(row[mapping.splitAmountCol]) ?? 0)
        : 0;
      const rawStatus = mapping.statusCol
        ? String(row[mapping.statusCol] ?? '').trim().toUpperCase()
        : 'SETTLED';
      const settlement_status: SettlementStatus =
        rawStatus === 'OPEN' || rawStatus === 'PARTIAL' ? rawStatus : 'SETTLED';

      const rawTargetType = mapping.targetTypeCol
        ? String(row[mapping.targetTypeCol] ?? '').trim().toUpperCase()
        : '';

      const explicitTxTypeRaw = mapping.txTypeCol
        ? String(row[mapping.txTypeCol] ?? '').trim().toUpperCase() as TxType
        : null;

      let tx_type: TxType;
      let target_wallet_name: string | null = null;
      let entity_name: string | null = null;
      let entity_type: EntityType | null = null;

      if (rawTargetType === 'PERSON') entity_type = 'PERSON';
      else if (rawTargetType === 'EMPLOYER_CLIENT') entity_type = 'EMPLOYER_CLIENT';
      else if (rawTargetType === 'MERCHANT') entity_type = 'MERCHANT';
      else if (isKnownPersonName(counterparty)) entity_type = 'PERSON';

      const isSelfRefund =
        Boolean(fromWallet) &&
        Boolean(toRaw) &&
        normalizeTextForMatch(fromWallet) === normalizeTextForMatch(toRaw) &&
        /refund|برگشت|iade/i.test(notesLower);

      const fromIsPerson =
        Boolean(fromRaw) &&
        !walletCurrencyMap.has(normalizeTextForMatch(fromRaw)) &&
        (knownPeopleSet.has(normalizeTextForMatch(fromRaw)) || isKnownPersonName(fromRaw));

      let resolvedSplitPerson = split_person_name;

      if (explicitTxTypeRaw && VALID_TX_TYPES.has(explicitTxTypeRaw)) {
        // Preserve pre-normalized Tx_Type directly!
        tx_type = isSelfRefund ? 'EXPENSE_REFUND' : explicitTxTypeRaw;
        if (tx_type === 'EXPENSE_BY_PERSON') {
          resolvedSplitPerson = split_person_name || fromRaw || null;
          entity_name = entityRaw || toRaw || null;
          entity_type = entity_type ?? 'MERCHANT';
        } else if (tx_type === 'TRANSFER' || tx_type === 'EXCHANGE' || rawTargetType === 'WALLET') {
          target_wallet_name = toRaw || null;
          entity_name = entityRaw || null;
        } else {
          entity_name = entityRaw || toRaw || null;
        }
      } else {
        // Raw Excel Double-Entry Classification Rules
        const toIsKnownWallet =
          Boolean(toRaw) &&
          (knownWalletSet.has(normalizeTextForMatch(toRaw)) || rawTargetType === 'WALLET');
        const counterpartyIsPerson =
          rawTargetType === 'PERSON' ||
          isKnownPersonName(counterparty) ||
          (Boolean(counterparty) && knownPeopleSet.has(normalizeTextForMatch(counterparty)));

        if (fromIsPerson && (isIncome || (!toIsKnownWallet && Boolean(counterparty)))) {
          tx_type = 'EXPENSE_BY_PERSON';
          resolvedSplitPerson = fromRaw;
          entity_name = counterparty || null;
          entity_type = 'MERCHANT';
        } else if (isSelfRefund) {
          tx_type = 'EXPENSE_REFUND';
          entity_name = counterparty || null;
        } else if (toIsKnownWallet) {
          target_wallet_name = toRaw;
          const fromCurr = walletCurrencyMap.get(normalizeTextForMatch(fromWallet)) ?? original_currency;
          const toCurr = walletCurrencyMap.get(normalizeTextForMatch(toRaw)) ?? original_currency;
          const isExchangeNote = /exchange|تبدیل|صرافی|döviz/i.test(notesLower);
          tx_type = fromCurr !== toCurr || isExchangeNote ? 'EXCHANGE' : 'TRANSFER';
        } else if (isIncome) {
          if (counterpartyIsPerson) {
            // Service/consulting/rent inflows from a Person are INCOME, not debt repayment
            tx_type = hasServiceIncomeKeyword(notesLower) ? 'INCOME' : 'DEBT_SETTLEMENT';
            entity_type = 'PERSON';
          } else if (/steam|gratis|n11|amazon|trendyol|refund|iade|برگشت/i.test(`${counterparty} ${notesLower}`)) {
            tx_type = 'EXPENSE_REFUND';
            entity_type = 'MERCHANT';
          } else {
            tx_type = 'INCOME';
          }
          entity_name = counterparty || null;
        } else {
          tx_type = counterpartyIsPerson ? 'RECEIVABLE' : 'EXPENSE';
          entity_name = counterparty || null;
          if (counterpartyIsPerson) entity_type = 'PERSON';
        }
      }

      results.push({
        rowId,
        sheetName: sheet.name,
        rowIndex: idx + 1,
        tx_date: isoDate,
        tx_type,
        source_wallet_name: fromWallet,
        target_wallet_name,
        entity_name,
        entity_type,
        category_name,
        original_amount: amount,
        original_currency,
        fx_rate_used,
        fx_source: original_currency === baseCurrency ? 'MANUAL' : 'HISTORICAL_CACHE',
        base_amount,
        split_person_name: resolvedSplitPerson,
        split_amount,
        settlement_status,
        notes,
        status: 'VALID',
      });
    });
  }

  return results;
}

const VALID_WALLET_TYPES = new Set<WalletType>([
  'CHECKING',
  'CREDIT_CARD',
  'PHYSICAL_CASH',
  'MULTI_CURRENCY_SAFE',
  'DIGITAL_WALLET',
  'TRANSIT',
]);

const VALID_ENTITY_TYPES = new Set<EntityType>(['MERCHANT', 'PERSON', 'EMPLOYER_CLIENT']);
const VALID_FX_SOURCES = new Set<FxSource>(['LIVE_API', 'HISTORICAL_CACHE', 'MANUAL']);

function parseAliasesJson(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((x) => String(x ?? '').trim()).filter(Boolean);
      }
    } catch {
      // ignore malformed aliases_json
    }
  }
  return [];
}

function normalizeWalletType(rawType: string, name: string): WalletType {
  const upper = rawType.trim().toUpperCase() as WalletType;
  if (VALID_WALLET_TYPES.has(upper)) return upper;
  if (/cash|نقد/i.test(name)) return 'PHYSICAL_CASH';
  if (/safe|گاوصندوق/i.test(name)) return 'MULTI_CURRENCY_SAFE';
  if (/kredi|credit/i.test(name)) return 'CREDIT_CARD';
  return 'CHECKING';
}

/**
 * Detects whether a parsed JSON object is a full Jibam database snapshot
 * (exported via BackupService.exportJsonGz) rather than a flat seed file.
 */
export function isJibamSnapshotJson(parsed: unknown): parsed is JibamSnapshotPayload {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.transactions)) return false;

  const hasSnapshotMeta =
    typeof obj.version === 'number' && typeof obj.exported_at === 'string';
  if (hasSnapshotMeta) return true;

  const hasIdWallets =
    Array.isArray(obj.wallets) &&
    obj.wallets.some(
      (w) => w && typeof w === 'object' && typeof (w as Record<string, unknown>).id === 'number'
    );
  const hasFkTransactions =
    obj.transactions.length === 0 ||
    obj.transactions.some(
      (t) =>
        t &&
        typeof t === 'object' &&
        typeof (t as Record<string, unknown>).source_wallet_id === 'number'
    );

  return hasIdWallets && hasFkTransactions;
}

/**
 * Parses a Jibam JSON snapshot string if it matches the snapshot schema; returns null for flat seeds.
 */
export function parseJsonSnapshot(jsonText: string): JibamSnapshotPayload | null {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isJibamSnapshotJson(parsed)) return null;
  return parsed;
}

/**
 * Direct JSON Database Seed & Jibam Snapshot Importer
 * Supports both:
 * 1) Full Jibam DB snapshots (exported via Export .json.gz, using numeric foreign keys)
 * 2) Flat normalized JSON seeds (e.g. Accounting_Normalized_Ready_For_DB.json / accounting_seed.json)
 */
export function parseJsonSeedBuffer(
  jsonText: string,
  baseCurrency = 'TRY'
): ImportCommitPayload {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.transactions)) {
    throw new Error('Invalid JSON seed format: missing "transactions" array.');
  }

  if (isJibamSnapshotJson(parsed)) {
    return convertSnapshotToImportPayload(parsed, baseCurrency);
  }

  const rawWallets = Array.isArray(parsed.wallets)
    ? (parsed.wallets as Array<Record<string, unknown>>)
    : [];
  const newWallets: ImportCommitPayload['newWallets'] = rawWallets
    .map((w) => {
      const name = String(w.Wallet_Name ?? w.name ?? '').trim();
      const curr = normalizeCurrencyCode(
        String(w.Default_Currency ?? w.base_currency ?? baseCurrency),
        baseCurrency
      );
      const type = normalizeWalletType(String(w.type ?? w.Wallet_Type ?? ''), name);
      return {
        name,
        type,
        base_currency: curr,
        initial_balance: typeof w.initial_balance === 'number' ? w.initial_balance : undefined,
        is_archived: typeof w.is_archived === 'number' ? w.is_archived : undefined,
        credit_limit: typeof w.credit_limit === 'number' ? w.credit_limit : undefined,
      };
    })
    .filter((w) => w.name.length > 0);

  const rawEntities = Array.isArray(parsed.entities)
    ? (parsed.entities as Array<Record<string, unknown>>)
    : [];
  const newEntities: ImportCommitPayload['newEntities'] = rawEntities
    .map((e) => {
      const name = String(e.name ?? e.Name ?? '').trim();
      const rawEntType = String(e.entity_type ?? e.Entity_Type ?? 'MERCHANT').toUpperCase() as EntityType;
      const entity_type: EntityType = VALID_ENTITY_TYPES.has(rawEntType) ? rawEntType : 'MERCHANT';
      const aliases = parseAliasesJson(e.aliases ?? e.aliases_json);
      return { name, entity_type, aliases };
    })
    .filter((e) => e.name.length > 0);

  const transactions: ImportCommitPayload['transactions'] = [];

  for (const row of parsed.transactions as Array<Record<string, unknown>>) {
    const tx_date = parseFlexibleDate(row.Date ?? row.tx_date);
    const amount = Math.abs(cleanNumber(row.Original_Amount ?? row.original_amount) ?? 0);
    if (!tx_date || amount <= 0) continue;

    const rawType = String(row.Tx_Type ?? row.tx_type ?? 'EXPENSE').trim().toUpperCase() as TxType;
    const notesStr = String(row.Notes ?? row.notes ?? '');
    let tx_type: TxType = VALID_TX_TYPES.has(rawType) ? rawType : 'EXPENSE';
    if (tx_type === 'DEBT_SETTLEMENT' && hasServiceIncomeKeyword(notesStr.toLowerCase())) {
      tx_type = 'INCOME';
    }
    const source_wallet_name = String(row.Source_Wallet ?? row.source_wallet_name ?? 'Cash').trim();
    const targetOrEntity = String(
      row.Target_Wallet_Or_Entity ?? row.target_wallet_name ?? row.entity_name ?? ''
    ).trim();
    const targetType = String(row.Target_Type ?? row.entity_type ?? '').trim().toUpperCase();

    const isWalletTarget =
      tx_type === 'TRANSFER' ||
      tx_type === 'EXCHANGE' ||
      targetType === 'WALLET' ||
      (row.target_wallet_name != null && String(row.target_wallet_name).trim().length > 0);

    const original_currency = normalizeCurrencyCode(
      String(row.Currency ?? row.original_currency ?? baseCurrency),
      baseCurrency
    );
    const target_amount_raw = cleanNumber(row.Target_Amount ?? row.target_amount);
    const target_amount = target_amount_raw != null ? Math.abs(target_amount_raw) : null;
    const target_currency_raw = String(row.Target_Currency ?? row.target_currency ?? '').trim();
    const target_currency = target_currency_raw
      ? normalizeCurrencyCode(target_currency_raw, original_currency)
      : null;

    const fx_rate_used = Number(row.FX_Rate_To_TRY ?? row.fx_rate_used ?? 1) || 0;
    const base_amount = Number(row.Amount_TRY ?? row.base_amount ?? amount * fx_rate_used) || 0;
    const rawFxSource = String(row.fx_source ?? '').trim().toUpperCase() as FxSource;
    const fx_source: FxSource = VALID_FX_SOURCES.has(rawFxSource)
      ? rawFxSource
      : original_currency === baseCurrency
      ? 'MANUAL'
      : 'HISTORICAL_CACHE';

    const entity_type: EntityType | null =
      targetType === 'PERSON'
        ? 'PERSON'
        : targetType === 'EMPLOYER_CLIENT'
        ? 'EMPLOYER_CLIENT'
        : targetType === 'MERCHANT'
        ? 'MERCHANT'
        : null;

    const split_person_name = String(row.Split_Person ?? row.split_person_name ?? '').trim() || null;
    const split_amount = Math.abs(cleanNumber(row.Split_Amount ?? row.split_amount) ?? 0);
    const rawStatus = String(row.Status ?? row.settlement_status ?? 'SETTLED').toUpperCase();
    const settlement_status: SettlementStatus =
      rawStatus === 'OPEN' || rawStatus === 'PARTIAL' ? rawStatus : 'SETTLED';

    const explicitEntityName = String(row.entity_name ?? '').trim() || null;

    transactions.push({
      tx_date,
      tx_type,
      source_wallet_name,
      target_wallet_name: isWalletTarget
        ? String(row.target_wallet_name ?? targetOrEntity).trim() || null
        : null,
      entity_name: explicitEntityName ?? (!isWalletTarget ? targetOrEntity || null : null),
      entity_type,
      category_name: String(row.Category ?? row.category_name ?? '').trim() || null,
      original_amount: amount,
      original_currency,
      target_amount,
      target_currency,
      base_amount,
      fx_rate_used,
      fx_source,
      split_person_name,
      split_amount,
      settlement_status,
      notes: notesStr,
    });
  }

  return {
    newWallets,
    newEntities,
    entityAliasUpdates: [],
    transactions,
  };
}

function convertSnapshotToImportPayload(
  snapshot: JibamSnapshotPayload,
  fallbackBaseCurrency: string
): ImportCommitPayload {
  const settingsBase = snapshot.settings?.[0]?.base_currency || fallbackBaseCurrency;
  const walletById = new Map<number, Wallet>();
  const newWallets: ImportCommitPayload['newWallets'] = [];

  for (const w of snapshot.wallets ?? []) {
    if (!w || !w.name) continue;
    const name = String(w.name).trim();
    if (!name) continue;
    walletById.set(w.id, w);
    const curr =
      String(w.base_currency || settingsBase).toUpperCase() === 'MULTI'
        ? 'MULTI'
        : normalizeCurrencyCode(String(w.base_currency ?? settingsBase), settingsBase);
    newWallets.push({
      name,
      type: normalizeWalletType(String(w.type ?? ''), name),
      base_currency: curr,
      initial_balance: typeof w.initial_balance === 'number' ? w.initial_balance : 0,
      is_archived: typeof w.is_archived === 'number' ? w.is_archived : 0,
      credit_limit: typeof w.credit_limit === 'number' ? w.credit_limit : 0,
    });
  }

  const categoryById = new Map<number, { name_en: string; name_fa: string; name_tr: string; flow_type: FlowType; monthly_budget: number }>();
  const newCategories: NonNullable<ImportCommitPayload['newCategories']> = [];
  for (const c of snapshot.categories ?? []) {
    if (!c || !c.name_en) continue;
    const flow_type: FlowType = c.flow_type === 'INCOME' ? 'INCOME' : 'EXPENSE';
    const cat = {
      name_en: String(c.name_en).trim(),
      name_fa: String(c.name_fa ?? c.name_en).trim(),
      name_tr: String(c.name_tr ?? c.name_en).trim(),
      flow_type,
      monthly_budget: typeof c.monthly_budget === 'number' ? c.monthly_budget : 0,
    };
    categoryById.set(c.id, cat);
    newCategories.push(cat);
  }

  const entityById = new Map<number, { name: string; entity_type: EntityType }>();
  const newEntities: ImportCommitPayload['newEntities'] = [];
  for (const e of snapshot.entities ?? []) {
    if (!e || !e.name) continue;
    const name = String(e.name).trim();
    if (!name) continue;
    const rawEntType = String(e.entity_type ?? 'MERCHANT').toUpperCase() as EntityType;
    const entity_type: EntityType = VALID_ENTITY_TYPES.has(rawEntType) ? rawEntType : 'MERCHANT';
    entityById.set(e.id, { name, entity_type });
    const defaultCat =
      e.default_category_id != null ? categoryById.get(e.default_category_id)?.name_en ?? null : null;
    newEntities.push({
      name,
      entity_type,
      aliases: parseAliasesJson(e.aliases_json),
      default_category_name: defaultCat,
    });
  }

  const fxRates: NonNullable<ImportCommitPayload['fxRates']> = (snapshot.fx_rates_cache ?? [])
    .filter((r) => r && r.from_currency && r.to_currency && Number(r.rate) > 0)
    .map((r) => ({
      from_currency: String(r.from_currency).toUpperCase(),
      to_currency: String(r.to_currency).toUpperCase(),
      rate: Number(r.rate),
    }));

  const splitsByTxId = new Map<number, Array<{ person_name: string; amount_base: number }>>();
  for (const sp of snapshot.transaction_splits ?? []) {
    const person = entityById.get(sp.person_id);
    if (!person || !(sp.amount_base > 0)) continue;
    let list = splitsByTxId.get(sp.transaction_id);
    if (!list) {
      list = [];
      splitsByTxId.set(sp.transaction_id, list);
    }
    list.push({ person_name: person.name, amount_base: Math.abs(sp.amount_base) });
  }

  const defaultWalletName = newWallets[0]?.name ?? 'Main Checking';
  const transactions: ImportCommitPayload['transactions'] = [];

  for (const row of snapshot.transactions ?? []) {
    const tx_date = parseFlexibleDate(row.tx_date);
    const amount = Math.abs(cleanNumber(row.original_amount) ?? 0);
    if (!tx_date || amount <= 0) continue;

    const rawType = String(row.tx_type ?? 'EXPENSE').trim().toUpperCase() as TxType;
    const tx_type: TxType = VALID_TX_TYPES.has(rawType) ? rawType : 'EXPENSE';

    const sourceWallet = walletById.get(row.source_wallet_id);
    const targetWallet =
      row.target_wallet_id != null ? walletById.get(row.target_wallet_id) ?? null : null;
    const entity = row.entity_id != null ? entityById.get(row.entity_id) ?? null : null;
    const splitPerson =
      row.split_person_id != null ? entityById.get(row.split_person_id) ?? null : null;
    const category = row.category_id != null ? categoryById.get(row.category_id) ?? null : null;

    const original_currency = normalizeCurrencyCode(
      String(row.original_currency ?? settingsBase),
      settingsBase
    );
    const target_amount =
      row.target_amount != null && Number.isFinite(Number(row.target_amount))
        ? Math.abs(Number(row.target_amount))
        : null;
    const target_currency = row.target_currency
      ? normalizeCurrencyCode(String(row.target_currency), original_currency)
      : null;

    const fx_rate_used = Number.isFinite(Number(row.fx_rate_used)) ? Number(row.fx_rate_used) : 1;
    const base_amount = Number.isFinite(Number(row.base_amount))
      ? Math.abs(Number(row.base_amount))
      : amount * fx_rate_used;

    const rawFxSource = String(row.fx_source ?? '').trim().toUpperCase() as FxSource;
    const fx_source: FxSource = VALID_FX_SOURCES.has(rawFxSource)
      ? rawFxSource
      : original_currency === settingsBase
      ? 'MANUAL'
      : 'HISTORICAL_CACHE';

    const rawStatus = String(row.settlement_status ?? 'SETTLED').toUpperCase();
    const settlement_status: SettlementStatus =
      rawStatus === 'OPEN' || rawStatus === 'PARTIAL' ? rawStatus : 'SETTLED';

    const extra_splits = row.id != null ? splitsByTxId.get(row.id) : undefined;

    transactions.push({
      tx_date,
      tx_type,
      source_wallet_name: sourceWallet?.name ?? defaultWalletName,
      target_wallet_name: targetWallet?.name ?? null,
      entity_name: entity?.name ?? null,
      entity_type: entity?.entity_type ?? null,
      category_name: category?.name_en ?? null,
      original_amount: amount,
      original_currency,
      target_amount,
      target_currency,
      base_amount,
      fx_rate_used,
      fx_source,
      split_person_name: splitPerson?.name ?? null,
      split_amount: Math.abs(cleanNumber(row.split_amount) ?? 0),
      extra_splits,
      settlement_status,
      notes: String(row.notes ?? ''),
    });
  }

  const newSubscriptions: NonNullable<ImportCommitPayload['newSubscriptions']> = [];
  for (const sub of snapshot.recurring_subscriptions ?? []) {
    if (!sub || !sub.name || !(Number(sub.amount) > 0)) continue;
    const w = walletById.get(sub.wallet_id);
    const cat = sub.category_id != null ? categoryById.get(sub.category_id) : undefined;
    const ent = sub.entity_id != null ? entityById.get(sub.entity_id) : undefined;
    const cycle: BillingCycle = sub.billing_cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    newSubscriptions.push({
      name: String(sub.name).trim(),
      wallet_name: w?.name ?? defaultWalletName,
      amount: Math.abs(Number(sub.amount)),
      currency: normalizeCurrencyCode(String(sub.currency ?? settingsBase), settingsBase),
      billing_cycle: cycle,
      next_renewal_date: parseFlexibleDate(sub.next_renewal_date) ?? new Date().toISOString().slice(0, 10),
      auto_log: typeof sub.auto_log === 'number' ? sub.auto_log : 1,
      category_name: cat?.name_en ?? null,
      entity_name: ent?.name ?? null,
    });
  }

  return {
    newWallets,
    newCategories,
    newEntities,
    entityAliasUpdates: [],
    fxRates,
    newSubscriptions,
    transactions,
  };
}
