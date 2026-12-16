import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ProgressBar } from '../components/ProgressBar';
import {
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  FileJson,
  DatabaseBackup,
} from 'lucide-react';
import {
  classifyImportRows,
  clusterSimilarNames,
  isKnownPersonName,
  parseJsonSeedBuffer,
  parseJsonSnapshot,
  parseWorkbookBuffer,
  type ClassifiedImportRow,
  type ColumnMapping,
  type NameCluster,
  type ParsedSheet,
  type SignConvention,
} from '../../shared/etl';
import { normalizeCurrencyCode, SUPPORTED_CURRENCIES } from '../../shared/currencies';
import { formatDisplayDate, parseFlexibleDate } from '../../shared/calendar';
import type {
  AppSettings,
  Entity,
  ImportCommitPayload,
  JibamSnapshotPayload,
  TaskProgress,
  TxType,
  WalletWithBalance,
} from '../../shared/types';

interface ImportWizardPageProps {
  settings: AppSettings;
  wallets: WalletWithBalance[];
  entities: Entity[];
  onCommitted: () => void;
}

const EMPTY_MAPPING: ColumnMapping = {
  dateCol: null,
  txTypeCol: null,
  debitCol: null,
  creditCol: null,
  amountCol: null,
  currencyCol: null,
  rateCol: null,
  convertedCol: null,
  fromWalletCol: null,
  toWalletCol: null,
  targetTypeCol: null,
  entityCol: null,
  categoryCol: null,
  splitPersonCol: null,
  splitAmountCol: null,
  statusCol: null,
  notesCol: null,
};

export const ImportWizardPage: React.FC<ImportWizardPageProps> = ({
  settings,
  wallets,
  entities,
  onCommitted,
}) => {
  const { t } = useTranslation();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [selectedSheets, setSelectedSheets] = useState<string[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>(EMPTY_MAPPING);
  const [signConvention, setSignConvention] = useState<SignConvention>('POSITIVE_EXPENSE');
  const [defaultWalletName, setDefaultWalletName] = useState(wallets[0]?.name ?? 'Main Checking');
  const [defaultCurrency, setDefaultCurrency] = useState(settings.base_currency);
  const [clusters, setClusters] = useState<NameCluster[]>([]);
  const [classifiedRows, setClassifiedRows] = useState<ClassifiedImportRow[]>([]);
  const [previewFilter, setPreviewFilter] = useState<'ALL' | 'VALID' | 'SKIPPED'>('ALL');
  const [jsonPayload, setJsonPayload] = useState<ImportCommitPayload | null>(null);
  const [snapshotPayload, setSnapshotPayload] = useState<JibamSnapshotPayload | null>(null);
  const [snapshotRawText, setSnapshotRawText] = useState<string>('');
  const [committing, setCommitting] = useState(false);
  const [progress, setProgress] = useState<TaskProgress | null>(null);
  const [commitResult, setCommitResult] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!window.jibamApi?.onProgress) return;
    return window.jibamApi.onProgress((p) => {
      if (p.task === 'import') {
        setProgress(p);
      }
    });
  }, []);

  const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 16));

  const allHeaders = useMemo(() => {
    const first = sheets.find((s) => selectedSheets.includes(s.name)) ?? sheets[0];
    return first?.headers ?? [];
  }, [sheets, selectedSheets]);

  const processFile = async (file: File) => {
    setCommitResult('');
    setErrorMsg('');
    setJsonPayload(null);
    setSnapshotPayload(null);
    setSnapshotRawText('');
    setProgress({
      task: 'parse',
      current: 0,
      total: 100,
      percent: 20,
      message: `Reading ${file.name}...`,
    });
    await yieldToUi();

    try {
      const lowerName = file.name.toLowerCase();
      const rawBuf = await file.arrayBuffer();
      const rawBytes = new Uint8Array(rawBuf);
      const hasGzipHeader = rawBytes.length >= 2 && rawBytes[0] === 0x1f && rawBytes[1] === 0x8b;
      const isGzipFile = hasGzipHeader || lowerName.endsWith('.gz');

      let workingBuf: ArrayBuffer = rawBuf;
      let effectiveName = lowerName;

      if (isGzipFile) {
        setProgress({
          task: 'parse',
          current: 45,
          total: 100,
          percent: 45,
          message: `Decompressing ${file.name}...`,
        });
        await yieldToUi();

        if (hasGzipHeader) {
          if (typeof DecompressionStream === 'undefined') {
            throw new Error('Gzip decompression is not supported in this runtime.');
          }
          const decompressedStream = new Blob([rawBytes])
            .stream()
            .pipeThrough(new DecompressionStream('gzip'));
          workingBuf = await new Response(decompressedStream).arrayBuffer();
        }
        effectiveName = lowerName.replace(/\.gz$/i, '');
      }

      const isSpreadsheet =
        effectiveName.endsWith('.xlsx') ||
        effectiveName.endsWith('.xls') ||
        effectiveName.endsWith('.csv');

      if (!isSpreadsheet) {
        const text = new TextDecoder('utf-8').decode(new Uint8Array(workingBuf));
        const looksLikeJson =
          effectiveName.endsWith('.json') ||
          isGzipFile ||
          text.trimStart().startsWith('{') ||
          text.trimStart().startsWith('[');

        if (looksLikeJson) {
          setProgress({
            task: 'parse',
            current: 75,
            total: 100,
            percent: 75,
            message: 'Validating JSON structure...',
          });
          await yieldToUi();

          const snapshot = parseJsonSnapshot(text);
          if (snapshot) {
            setSnapshotPayload(snapshot);
            setSnapshotRawText(text);
            setSheets([]);
            setSelectedSheets([]);
            return;
          }

          const payload = parseJsonSeedBuffer(text, settings.base_currency);
          setJsonPayload(payload);
          setSheets([]);
          setSelectedSheets([]);
          return;
        }
      }

      setProgress({
        task: 'parse',
        current: 55,
        total: 100,
        percent: 55,
        message: 'Parsing workbook sheets & detecting columns...',
      });
      await yieldToUi();
      const parsed = parseWorkbookBuffer(workingBuf);
      setSheets(parsed);

      const canonical = parsed.find((s) => s.detectedPattern === 'CANONICAL_NORMALIZED');
      if (canonical) {
        setSelectedSheets([canonical.name]);
        setMapping(canonical.suggestedMapping);
      } else {
        setSelectedSheets(parsed.map((s) => s.name));
        if (parsed[0]) {
          setMapping(parsed[0].suggestedMapping);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setProgress(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await processFile(file);
    } finally {
      e.target.value = '';
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleRestoreSnapshot = async () => {
    if (!snapshotPayload) return;
    setCommitting(true);
    setErrorMsg('');
    setCommitResult('');
    setProgress({
      task: 'import',
      current: 0,
      total: snapshotPayload.transactions.length,
      percent: 5,
      message: 'Creating safety backup & restoring Jibam snapshot...',
    });
    await yieldToUi();
    try {
      const res = await window.jibamApi.importer.restoreSnapshot(snapshotPayload);
      setCommitResult(
        `Snapshot restored: ${res.wallets} wallets, ${res.entities.toLocaleString()} entities, ${res.categories} categories, ${res.transactions.toLocaleString()} transactions, ${res.subscriptions} subscriptions.` +
          (res.preRestoreSnapshot ? ` (Safety backup saved: ${res.preRestoreSnapshot})` : '')
      );
      setSnapshotPayload(null);
      setSnapshotRawText('');
      onCommitted();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
      setProgress(null);
    }
  };

  const handleMergeSnapshot = async () => {
    if (!snapshotRawText) return;
    setCommitting(true);
    setErrorMsg('');
    setCommitResult('');
    try {
      const payload = parseJsonSeedBuffer(snapshotRawText, settings.base_currency);
      setProgress({
        task: 'import',
        current: 0,
        total: payload.transactions.length,
        percent: 5,
        message: 'Merging snapshot into existing ledger...',
      });
      await yieldToUi();
      const res = await window.jibamApi.importer.commit(payload);
      setCommitResult(
        `Snapshot merged: ${res.inserted.toLocaleString()} transactions and ${payload.newEntities.length.toLocaleString()} entities processed atomically.`
      );
      setSnapshotPayload(null);
      setSnapshotRawText('');
      onCommitted();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
      setProgress(null);
    }
  };

  const handleDirectJsonCommit = async () => {
    if (!jsonPayload) return;
    setCommitting(true);
    setErrorMsg('');
    setCommitResult('');
    setProgress({
      task: 'import',
      current: 0,
      total: jsonPayload.transactions.length,
      percent: 5,
      message: 'Starting direct JSON seed import...',
    });
    await yieldToUi();
    try {
      const res = await window.jibamApi.importer.commit(jsonPayload);
      setCommitResult(
        `Direct JSON import complete: ${res.inserted.toLocaleString()} transactions committed atomically.`
      );
      setJsonPayload(null);
      onCommitted();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
      setProgress(null);
    }
  };

  const goToStep3 = async () => {
    setProgress({
      task: 'cluster',
      current: 30,
      total: 100,
      percent: 30,
      message: 'Running fuzzy deduplication & name clustering...',
    });
    await yieldToUi();
    try {
      const rawNames: string[] = [];
      for (const s of sheets) {
        if (!selectedSheets.includes(s.name)) continue;
        for (const row of s.rows) {
          if (mapping.entityCol && row[mapping.entityCol]) {
            rawNames.push(String(row[mapping.entityCol]));
          }
          if (mapping.toWalletCol && row[mapping.toWalletCol]) {
            const targetType = mapping.targetTypeCol
              ? String(row[mapping.targetTypeCol] ?? '').toUpperCase()
              : '';
            if (targetType !== 'WALLET') {
              rawNames.push(String(row[mapping.toWalletCol]));
            }
          }
        }
      }
      setClusters(clusterSimilarNames(rawNames, entities));
      setStep(3);
    } finally {
      setProgress(null);
    }
  };

  const goToStep4 = async () => {
    setProgress({
      task: 'classify',
      current: 45,
      total: 100,
      percent: 45,
      message: 'Classifying rows & normalizing dates/currencies...',
    });
    await yieldToUi();
    try {
      const nameMap = new Map<string, string>();
      for (const c of clusters) {
        for (const v of c.variants) {
          nameMap.set(v, c.canonicalName);
        }
      }
      const rows = classifyImportRows({
        sheets,
        selectedSheets,
        mapping,
        signConvention,
        defaultWalletName,
        defaultCurrency,
        baseCurrency: settings.base_currency,
        existingWallets: wallets,
        existingEntities: entities,
        nameResolutionMap: nameMap,
      });
      setClassifiedRows(rows);
      setPreviewFilter('ALL');
      setStep(4);
    } finally {
      setProgress(null);
    }
  };

  const handleCommit = async () => {
    setCommitting(true);
    const validCountEstimate = classifiedRows.filter((r) => r.status === 'VALID').length;
    setProgress({
      task: 'import',
      current: 0,
      total: validCountEstimate,
      percent: 5,
      message: `Committing ${validCountEstimate.toLocaleString()} transactions to SQLite...`,
    });
    await yieldToUi();
    try {
      const valid = classifiedRows.filter((r) => r.status === 'VALID');
      const existingWalletNames = new Set(wallets.map((w) => w.name.toLowerCase()));

      // Check if Wallets_Master sheet exists in the workbook
      const masterWalletCurr = new Map<string, string>();
      const masterSheet = sheets.find((s) => s.name.toLowerCase() === 'wallets_master');
      if (masterSheet) {
        for (const row of masterSheet.rows) {
          const wName = String(row.Wallet_Name ?? row.name ?? '').trim().toLowerCase();
          const wCurr = String(row.Default_Currency ?? row.base_currency ?? '').trim().toUpperCase();
          if (wName && wCurr) {
            masterWalletCurr.set(wName, wCurr === 'TL' ? 'TRY' : wCurr === 'TOMAN' ? 'IRT' : wCurr);
          }
        }
      }

      // Count predominant currency per new wallet
      const walletCurrFreq = new Map<string, Map<string, number>>();
      const originalWalletCase = new Map<string, string>();
      const trackWallet = (rawName: string, curr: string) => {
        const key = rawName.trim().toLowerCase();
        if (!key || existingWalletNames.has(key)) return;
        if (!originalWalletCase.has(key)) originalWalletCase.set(key, rawName.trim());
        let freq = walletCurrFreq.get(key);
        if (!freq) {
          freq = new Map();
          walletCurrFreq.set(key, freq);
        }
        freq.set(curr, (freq.get(curr) ?? 0) + 1);
      };

      for (const r of valid) {
        if (r.tx_type !== 'EXPENSE_BY_PERSON') {
          trackWallet(r.source_wallet_name, r.original_currency);
        }
        if (r.target_wallet_name) {
          trackWallet(r.target_wallet_name, r.original_currency);
        }
      }

      const newWalletsList = Array.from(originalWalletCase.entries()).map(([key, name]) => {
        let baseCurr = masterWalletCurr.get(key);
        if (!baseCurr) {
          const freq = walletCurrFreq.get(key);
          if (/safe|گاوصندوق/i.test(name) && freq && freq.size >= 2) {
            baseCurr = 'MULTI';
          } else if (freq && freq.size > 0) {
            baseCurr = Array.from(freq.entries()).sort((a, b) => b[1] - a[1])[0][0];
          } else {
            baseCurr = defaultCurrency;
          }
        }
        return {
          name,
          type: (/kredi|credit/i.test(name)
            ? 'CREDIT_CARD'
            : /cash|نقد/i.test(name)
            ? 'PHYSICAL_CASH'
            : /safe|گاوصندوق/i.test(name)
            ? 'MULTI_CURRENCY_SAFE'
            : 'CHECKING') as WalletWithBalance['type'],
          base_currency: baseCurr,
        };
      });

      const entityAliasUpdates: Array<{ entityId: number; aliases: string[] }> = [];
      const newEntities: Array<{
        name: string;
        entity_type: Entity['entity_type'];
        aliases: string[];
      }> = [];

      for (const c of clusters) {
        if (c.matchedEntityId) {
          const extraAliases = c.variants.filter((v) => v !== c.canonicalName);
          if (extraAliases.length > 0) {
            entityAliasUpdates.push({ entityId: c.matchedEntityId, aliases: extraAliases });
          }
        } else if (c.canonicalName.trim()) {
          newEntities.push({
            name: c.canonicalName.trim(),
            entity_type: isKnownPersonName(c.canonicalName) ? 'PERSON' : 'MERCHANT',
            aliases: c.variants.filter((v) => v !== c.canonicalName),
          });
        }
      }

      // Extract subscriptions if Subscriptions / Subscriptions_Raw sheet exists
      const subsSheet = sheets.find((s) => /subscriptions/i.test(s.name));
      const newSubscriptions: ImportCommitPayload['newSubscriptions'] = [];
      if (subsSheet) {
        for (const row of subsSheet.rows) {
          const sName = String(row.Name ?? row.Service ?? row.name ?? '').trim();
          const sAmt = Number(row.Amount ?? row.amount ?? 0);
          if (!sName || !Number.isFinite(sAmt) || sAmt <= 0) continue;
          const sCurr = normalizeCurrencyCode(String(row.Currency ?? row.currency ?? defaultCurrency));
          const sWallet = String(row.Wallet ?? row.Source_Wallet ?? defaultWalletName).trim();
          const sCycle = /year/i.test(String(row.Cycle ?? row.Billing_Cycle ?? '')) ? 'YEARLY' : 'MONTHLY';
          const sDate =
            parseFlexibleDate(row.Next_Renewal_Date ?? row.Date) ??
            new Date().toISOString().slice(0, 10);
          newSubscriptions.push({
            name: sName,
            wallet_name: sWallet,
            amount: sAmt,
            currency: sCurr,
            billing_cycle: sCycle,
            next_renewal_date: sDate,
          });
        }
      }

      const res = await window.jibamApi.importer.commit({
        newWallets: newWalletsList,
        newEntities,
        entityAliasUpdates,
        newSubscriptions,
        transactions: valid.map((r) => ({
          tx_date: r.tx_date,
          tx_type: r.tx_type,
          source_wallet_name: r.source_wallet_name,
          target_wallet_name: r.target_wallet_name,
          entity_name: r.entity_name,
          entity_type: r.entity_type,
          category_name: r.category_name,
          original_amount: r.original_amount,
          original_currency: r.original_currency,
          base_amount: r.base_amount,
          fx_rate_used: r.fx_rate_used,
          fx_source: r.fx_source,
          split_person_name: r.split_person_name,
          split_amount: r.split_amount,
          settlement_status: r.settlement_status,
          notes: r.notes,
        })),
      });

      setCommitResult(`Imported ${res.inserted} transactions atomically.`);
      onCommitted();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
      setProgress(null);
    }
  };

  const validCount = classifiedRows.filter((r) => r.status === 'VALID').length;
  const skippedCount = classifiedRows.length - validCount;

  const displayedRows = useMemo(() => {
    if (previewFilter === 'VALID') return classifiedRows.filter((r) => r.status === 'VALID');
    if (previewFilter === 'SKIPPED') return classifiedRows.filter((r) => r.status !== 'VALID');
    return classifiedRows;
  }, [classifiedRows, previewFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        {[1, 2, 3, 4].map((s) => (
          <div
            key={s}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
              step === s
                ? 'bg-brand-600 text-white'
                : step > s
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-slate-100 text-slate-500'
            }`}
          >
            {t(`importWizard.step${s}`)}
          </div>
        ))}
      </div>

      {progress && (
        <ProgressBar
          percent={progress.percent}
          message={progress.message}
          current={progress.current}
          total={progress.total}
        />
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {commitResult && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>{commitResult}</span>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 transition ${
              isDragging
                ? 'border-brand-500 bg-brand-50/60'
                : 'border-slate-300 bg-slate-50 hover:border-brand-500'
            }`}
          >
            <UploadCloud className="mb-3 h-10 w-10 text-brand-600" />
            <span className="text-sm font-medium text-slate-700">{t('importWizard.dropzone')}</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv,.json,.gz,.json.gz,application/gzip,application/x-gzip"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>

          {snapshotPayload && (
            <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <DatabaseBackup className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700" />
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-slate-900">
                      {t('importWizard.snapshotReady')}
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium text-slate-700">
                      {snapshotPayload.exported_at && (
                        <span>{snapshotPayload.exported_at.slice(0, 16).replace('T', ' ')}</span>
                      )}
                      <span>{snapshotPayload.wallets.length} wallets</span>
                      <span>{(snapshotPayload.entities ?? []).length.toLocaleString()} entities</span>
                      <span>{(snapshotPayload.categories ?? []).length} categories</span>
                      <span>
                        {snapshotPayload.transactions.length.toLocaleString()} {t('importWizard.rows')}
                      </span>
                      {(snapshotPayload.recurring_subscriptions ?? []).length > 0 && (
                        <span>
                          {(snapshotPayload.recurring_subscriptions ?? []).length} subscriptions
                        </span>
                      )}
                      {(snapshotPayload.fx_rates_cache ?? []).length > 0 && (
                        <span>{(snapshotPayload.fx_rates_cache ?? []).length} FX rates</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600">{t('importWizard.snapshotHint')}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={handleRestoreSnapshot}
                    disabled={committing}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {committing ? t('common.loading') : t('importWizard.snapshotRestoreBtn')}
                  </button>
                  <button
                    onClick={handleMergeSnapshot}
                    disabled={committing}
                    className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {t('importWizard.snapshotMergeBtn')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {jsonPayload && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-200 bg-brand-50 p-4">
              <div className="flex items-center gap-3">
                <FileJson className="h-6 w-6 text-brand-600" />
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {t('importWizard.jsonReady')}
                  </div>
                  <div className="text-xs text-slate-600">
                    {jsonPayload.newWallets.length} wallets
                    {jsonPayload.newEntities.length > 0
                      ? ` • ${jsonPayload.newEntities.length.toLocaleString()} entities`
                      : ''}
                    {' • '}
                    {jsonPayload.transactions.length.toLocaleString()} {t('importWizard.rows')}
                  </div>
                </div>
              </div>
              <button
                onClick={handleDirectJsonCommit}
                disabled={committing}
                className="rounded-lg bg-brand-600 px-5 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {committing ? t('common.loading') : t('importWizard.jsonCommitBtn')}
              </button>
            </div>
          )}

          {sheets.length > 0 && (
            <div className="space-y-3">
              <div className="text-sm font-semibold text-slate-800">
                {t('importWizard.detectedSheets')} ({sheets.length}):
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {sheets.map((s) => (
                  <label
                    key={s.name}
                    className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-sm"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={selectedSheets.includes(s.name)}
                        onChange={(e) => {
                          setSelectedSheets((prev) =>
                            e.target.checked ? [...prev, s.name] : prev.filter((x) => x !== s.name)
                          );
                        }}
                      />
                      <span className="font-medium">{s.name}</span>
                    </div>
                    <span className="text-xs text-slate-500">
                      {s.rows.length} {t('importWizard.rows')} • {s.detectedPattern}
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end">
                <button
                  onClick={() => setStep(2)}
                  disabled={selectedSheets.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {t('common.next')}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {(
              [
                ['dateCol', t('common.date')],
                ['txTypeCol', t('importWizard.cols.txType')],
                ['fromWalletCol', t('tx.sourceWallet')],
                ['toWalletCol', t('importWizard.cols.targetOrEntity')],
                ['targetTypeCol', t('importWizard.cols.targetType')],
                ['entityCol', t('importWizard.cols.separateEntity')],
                ['amountCol', t('importWizard.cols.amount')],
                ['debitCol', t('importWizard.cols.debit')],
                ['creditCol', t('importWizard.cols.credit')],
                ['currencyCol', t('common.currency')],
                ['rateCol', t('tx.fxRate')],
                ['convertedCol', t('importWizard.cols.converted')],
                ['categoryCol', t('tx.category')],
                ['splitPersonCol', t('tx.splitWith')],
                ['splitAmountCol', t('tx.splitAmount')],
                ['statusCol', t('tx.settlementStatus')],
                ['notesCol', t('common.notes')],
              ] as Array<[keyof ColumnMapping, string]>
            ).map(([field, label]) => (
              <div key={field}>
                <label className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
                <select
                  value={mapping[field] ?? ''}
                  onChange={(e) =>
                    setMapping((m) => ({ ...m, [field]: e.target.value || null }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">--</option>
                  {allHeaders.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('importWizard.signConvention')}
              </label>
              <select
                value={signConvention}
                onChange={(e) => setSignConvention(e.target.value as SignConvention)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="POSITIVE_EXPENSE">{t('importWizard.positiveExpense')}</option>
                <option value="POSITIVE_INCOME">{t('importWizard.positiveIncome')}</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('importWizard.defaultWallet')}
              </label>
              <select
                value={defaultWalletName}
                onChange={(e) => setDefaultWalletName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.name}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('importWizard.defaultCurrency')}
              </label>
              <select
                value={defaultCurrency}
                onChange={(e) => setDefaultCurrency(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-between">
            <button
              onClick={() => setStep(1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              <ArrowLeft className="h-4 w-4" />
              {t('common.back')}
            </button>
            <button
              onClick={goToStep3}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
            >
              {t('common.next')}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-800">
            {t('importWizard.clustersFound')} ({clusters.length})
          </h3>
          <div className="max-h-96 space-y-2 overflow-y-auto">
            {clusters.slice(0, 200).map((c, idx) => (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3"
              >
                <div className="text-xs text-slate-500">
                  {t('importWizard.variants')}:{' '}
                  <span className="font-medium text-slate-800">{c.variants.join(' | ')}</span>
                </div>
                <input
                  type="text"
                  value={c.canonicalName}
                  onChange={(e) => {
                    const next = [...clusters];
                    next[idx] = { ...c, canonicalName: e.target.value };
                    setClusters(next);
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium"
                />
              </div>
            ))}
          </div>
          <div className="flex justify-between">
            <button
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              <ArrowLeft className="h-4 w-4" />
              {t('common.back')}
            </button>
            <button
              onClick={goToStep4}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
            >
              {t('common.next')}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {step === 4 && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                onClick={() => setPreviewFilter('ALL')}
                className={`rounded-full px-3 py-1 font-semibold ${
                  previewFilter === 'ALL'
                    ? 'bg-slate-800 text-white'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {t('common.all')} ({classifiedRows.length})
              </button>
              <button
                onClick={() => setPreviewFilter('VALID')}
                className={`rounded-full px-3 py-1 font-semibold ${
                  previewFilter === 'VALID'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {t('importWizard.validRows')}: {validCount}
              </button>
              <button
                onClick={() => setPreviewFilter('SKIPPED')}
                className={`rounded-full px-3 py-1 font-semibold ${
                  previewFilter === 'SKIPPED'
                    ? 'bg-amber-600 text-white'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {t('importWizard.skippedRows')}: {skippedCount}
              </button>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setStep(3)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                {t('common.back')}
              </button>
              <button
                onClick={handleCommit}
                disabled={validCount === 0 || committing}
                className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {committing ? t('common.loading') : t('importWizard.commitImport')}
              </button>
            </div>
          </div>

          <div className="max-h-96 overflow-auto rounded-xl border border-slate-200">
            <table className="w-full text-start text-xs">
              <thead className="sticky top-0 bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-start">{t('importWizard.rowStatus')}</th>
                  <th className="px-3 py-2 text-start">{t('common.date')}</th>
                  <th className="px-3 py-2 text-start">{t('tx.type')}</th>
                  <th className="px-3 py-2 text-start">{t('tx.sourceWallet')}</th>
                  <th className="px-3 py-2 text-start">{t('tx.entity')}</th>
                  <th className="px-3 py-2 text-end">{t('common.amount')}</th>
                  <th className="px-3 py-2 text-start">{t('common.notes')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedRows.slice(0, 250).map((r) => (
                  <tr
                    key={r.rowId}
                    className={r.status !== 'VALID' ? 'bg-amber-50/50 text-slate-500' : ''}
                  >
                    <td className="px-3 py-2">
                      {r.status === 'VALID' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />#{r.rowIndex}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-700">
                          <AlertTriangle className="h-3.5 w-3.5" />#{r.rowIndex}: {r.skipReason}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {r.tx_date
                        ? formatDisplayDate(r.tx_date, settings.calendar_system, settings.ui_language)
                        : '—'}
                    </td>
                    <td className="px-3 py-2">
                      {r.status === 'VALID' ? (
                        <select
                          value={r.tx_type}
                          onChange={(e) => {
                            const nextType = e.target.value as TxType;
                            setClassifiedRows((prev) =>
                              prev.map((item) =>
                                item.rowId === r.rowId ? { ...item, tx_type: nextType } : item
                              )
                            );
                          }}
                          className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs"
                        >
                          {(
                            [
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
                            ] as TxType[]
                          ).map((tt) => (
                            <option key={tt} value={tt}>
                              {tt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {r.source_wallet_name}
                      {r.target_wallet_name ? ` → ${r.target_wallet_name}` : ''}
                    </td>
                    <td className="px-3 py-2">{r.entity_name ?? '—'}</td>
                    <td className="px-3 py-2 text-end font-medium">
                      {r.original_amount} {r.original_currency}
                    </td>
                    <td className="max-w-[180px] truncate px-3 py-2">{r.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
