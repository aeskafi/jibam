import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ProgressBar } from '../components/ProgressBar';
import { SecuritySettingsPanel } from '../components/SecuritySettingsPanel';
import { GoogleDriveBackupPanel } from '../components/GoogleDriveBackupPanel';
import {
  Download,
  Upload,
  Mail,
  Cloud,
  CheckCircle2,
  Trash2,
  AlertTriangle,
  Globe,
  ShieldCheck,
  Coins,
  Database,
  RefreshCw,
} from 'lucide-react';
import { SUPPORTED_CURRENCIES } from '../../shared/currencies';
import type {
  AppSettings,
  BackupSchedule,
  CalendarSystem,
  FxRateCache,
  SecurityStatus,
  SmtpConfig,
  ThemeMode,
  UiLanguage,
} from '../../shared/types';

interface SettingsPageProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<Omit<AppSettings, 'id'>>) => Promise<void>;
  onRefreshAll: () => void;
  onSecurityChanged?: (status: SecurityStatus) => void;
}

type SettingsSection = 'general' | 'security' | 'fx' | 'googleDrive' | 'email' | 'data';

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  onUpdateSettings,
  onRefreshAll,
  onSecurityChanged,
}) => {
  const { t } = useTranslation();
  const [section, setSection] = useState<SettingsSection>('general');

  const parsedSmtp: Partial<SmtpConfig> = (() => {
    try {
      return JSON.parse(settings.smtp_config_json || '{}');
    } catch {
      return {};
    }
  })();

  const [smtp, setSmtp] = useState<SmtpConfig>({
    host: parsedSmtp.host ?? 'smtp.gmail.com',
    port: parsedSmtp.port ?? 587,
    secure: parsedSmtp.secure ?? false,
    email: parsedSmtp.email ?? '',
    appPassword: parsedSmtp.appPassword ?? '',
    targetEmail: parsedSmtp.targetEmail ?? '',
    encryptZip: parsedSmtp.encryptZip ?? true,
    zipPassword: parsedSmtp.zipPassword ?? '',
  });
  const [schedule, setSchedule] = useState<BackupSchedule>(settings.backup_schedule);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [statusIsError, setStatusIsError] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // FX cache state
  const [fxRates, setFxRates] = useState<FxRateCache[]>([]);
  const [customFrom, setCustomFrom] = useState('USD');
  const [customTo, setCustomTo] = useState(settings.base_currency);
  const [customRate, setCustomRate] = useState('');
  const [refreshingFx, setRefreshingFx] = useState(false);
  const [taskProgress, setTaskProgress] = useState<{
    percent: number;
    message: string;
    indeterminate?: boolean;
  } | null>(null);

  const loadFxRates = async () => {
    const list = await window.jibamApi.fx.listCached();
    setFxRates(list);
  };

  useEffect(() => {
    if (section === 'fx') {
      void loadFxRates();
    }
  }, [section]);

  const handleRefreshLiveFx = async () => {
    setRefreshingFx(true);
    try {
      const pairs = ['USD', 'EUR', 'GBP', 'GEL'].filter((p) => p !== settings.base_currency);
      for (let i = 0; i < pairs.length; i++) {
        const p = pairs[i];
        setTaskProgress({
          percent: Math.round(((i + 1) / pairs.length) * 100),
          message: `Fetching live FX rate for ${p} → ${settings.base_currency}...`,
        });
        await window.jibamApi.fx.getRate(p, settings.base_currency);
      }
      await loadFxRates();
      setStatusMsg('Live FX rates refreshed and cached.');
    } finally {
      setRefreshingFx(false);
      setTaskProgress(null);
    }
  };

  const handleSaveCustomRate = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(customRate);
    if (!val || val <= 0) return;
    await window.jibamApi.fx.setManualRate(customFrom, customTo, val);
    setCustomRate('');
    await loadFxRates();
    setStatusMsg(`Saved manual rate: 1 ${customFrom} = ${val} ${customTo}`);
  };

  const handleResetLedger = async () => {
    setResetting(true);
    setResetError(null);
    try {
      await window.jibamApi.settings.resetLedger();
      setConfirmResetOpen(false);
      setStatusMsg('All transactions cleared and wallets reset to defaults.');
      await Promise.resolve(onRefreshAll());
    } catch (err) {
      setResetError(err instanceof Error ? err.message : String(err));
    } finally {
      setResetting(false);
    }
  };

  const handleSaveSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateSettings({
      smtp_config_json: JSON.stringify(smtp),
      backup_schedule: schedule,
    });
    setStatusMsg(t('common.success'));
  };

  const handleSendNow = async () => {
    setTaskProgress({
      percent: 50,
      message: 'Creating backup archive & sending via SMTP...',
      indeterminate: true,
    });
    try {
      await onUpdateSettings({
        smtp_config_json: JSON.stringify(smtp),
        backup_schedule: schedule,
      });
      const res = await window.jibamApi.backup.sendEmailNow();
      setStatusMsg(res.message);
      onRefreshAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setTaskProgress(null);
    }
  };

  const handleExport = async (label: string, exportFn: () => Promise<string | null>) => {
    setStatusIsError(false);
    setStatusMsg('');
    setTaskProgress({
      percent: 50,
      message: `Exporting ${label}...`,
      indeterminate: true,
    });
    try {
      const p = await exportFn();
      if (p) {
        setStatusIsError(false);
        setStatusMsg(`Exported: ${p}`);
      }
    } catch (err) {
      console.error(`Failed to export ${label}:`, err);
      setStatusIsError(true);
      setStatusMsg(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setTaskProgress(null);
    }
  };

  const handleRestore = async () => {
    setStatusIsError(false);
    setTaskProgress({
      percent: 50,
      message: 'Validating backup & creating pre-restore safety snapshot...',
      indeterminate: true,
    });
    try {
      const res = await window.jibamApi.backup.restoreSqlite();
      if (res) {
        setStatusMsg(`Restored! Pre-restore snapshot: ${res.preRestoreSnapshot}`);
        onRefreshAll();
      }
    } catch (err) {
      setStatusIsError(true);
      setStatusMsg(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setTaskProgress(null);
    }
  };

  const handleRestoreJson = async () => {
    setStatusIsError(false);
    setTaskProgress({
      percent: 40,
      message: 'Validating JSON snapshot & creating pre-restore safety backup...',
      indeterminate: true,
    });
    try {
      const res = await window.jibamApi.backup.restoreJson();
      if (res) {
        setStatusMsg(
          `Restored snapshot: ${res.wallets} wallets, ${res.entities.toLocaleString()} entities, ${res.transactions.toLocaleString()} transactions.` +
            (res.preRestoreSnapshot ? ` Pre-restore backup: ${res.preRestoreSnapshot}` : '')
        );
        onRefreshAll();
      }
    } catch (err) {
      setStatusIsError(true);
      setStatusMsg(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setTaskProgress(null);
    }
  };

  const navItems: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
    { id: 'general', label: t('settings.nav.general'), icon: <Globe className="h-4 w-4" /> },
    { id: 'security', label: t('settings.nav.security'), icon: <ShieldCheck className="h-4 w-4" /> },
    { id: 'fx', label: t('settings.nav.fx'), icon: <Coins className="h-4 w-4" /> },
    { id: 'googleDrive', label: t('settings.nav.googleDrive'), icon: <Cloud className="h-4 w-4" /> },
    { id: 'email', label: t('settings.nav.email'), icon: <Mail className="h-4 w-4" /> },
    { id: 'data', label: t('settings.nav.data'), icon: <Database className="h-4 w-4" /> },
  ];

  return (
    <div className="space-y-4">
      {taskProgress && (
        <ProgressBar
          percent={taskProgress.percent}
          message={taskProgress.message}
          indeterminate={taskProgress.indeterminate}
        />
      )}

      {statusMsg && (
        <div
          className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm ${
            statusIsError
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {statusIsError ? (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          )}
          <span>{statusMsg}</span>
        </div>
      )}

      {/* MiHome-style Two-Column Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-4">
        {/* Left Vertical Sub-Navigation */}
        <div className="space-y-1.5 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm lg:self-start">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setSection(item.id)}
              className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                section === item.id
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        {/* Right Content Area */}
        <div className="space-y-6 lg:col-span-3">
          {section === 'general' && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="mb-5 text-base font-semibold text-slate-900">
                {t('settings.general')}
              </h3>
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-600">
                    {t('settings.baseCurrency')}
                  </label>
                  <select
                    value={settings.base_currency}
                    onChange={(e) => onUpdateSettings({ base_currency: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {c.symbol}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-600">
                    {t('settings.language')}
                  </label>
                  <select
                    value={settings.ui_language}
                    onChange={(e) =>
                      onUpdateSettings({ ui_language: e.target.value as UiLanguage })
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                  >
                    <option value="en">English (LTR)</option>
                    <option value="fa">فارسی (RTL - Vazirmatn)</option>
                    <option value="tr">Türkçe (LTR)</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-600">
                    {t('settings.calendar')}
                  </label>
                  <select
                    value={settings.calendar_system}
                    onChange={(e) =>
                      onUpdateSettings({ calendar_system: e.target.value as CalendarSystem })
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                  >
                    <option value="GREGORIAN">{t('settings.gregorian')}</option>
                    <option value="JALALI">{t('settings.jalali')}</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-600">
                    {t('settings.themeLabel')}
                  </label>
                  <select
                    value={settings.theme ?? 'SYSTEM'}
                    onChange={(e) => onUpdateSettings({ theme: e.target.value as ThemeMode })}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                  >
                    <option value="LIGHT">{t('settings.themeLight')}</option>
                    <option value="DARK">{t('settings.themeDark')}</option>
                    <option value="SYSTEM">{t('settings.themeSystem')}</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {section === 'security' && (
            <SecuritySettingsPanel onSecurityChanged={onSecurityChanged} />
          )}

          {section === 'fx' && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      {t('settings.fxTitle')}
                    </h3>
                    <p className="text-xs text-slate-500">{t('settings.fxSubtitle')}</p>
                  </div>
                  <button
                    onClick={handleRefreshLiveFx}
                    disabled={refreshingFx}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${refreshingFx ? 'animate-spin' : ''}`} />
                    {t('settings.fxRefresh')}
                  </button>
                </div>

                <form
                  onSubmit={handleSaveCustomRate}
                  className="mb-5 grid grid-cols-1 gap-2.5 rounded-xl bg-slate-50 p-3.5 sm:grid-cols-4"
                >
                  <select
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {t('common.from')}: {c.code}
                      </option>
                    ))}
                  </select>
                  <select
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {t('common.to')}: {c.code}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="any"
                    required
                    value={customRate}
                    onChange={(e) => setCustomRate(e.target.value)}
                    placeholder={t('settings.fxManualRate')}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums"
                  />
                  <button
                    type="submit"
                    className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-900"
                  >
                    {t('settings.fxSaveRate')}
                  </button>
                </form>

                <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200">
                  <table className="w-full text-start text-xs">
                    <thead className="bg-slate-50 font-semibold text-slate-600">
                      <tr>
                        <th className="px-3.5 py-2.5 text-start">{t('settings.fxPair')}</th>
                        <th className="px-3.5 py-2.5 text-end">{t('settings.fxRateCol')}</th>
                        <th className="px-3.5 py-2.5 text-end">{t('settings.fxUpdated')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {fxRates.map((r) => (
                        <tr key={r.id}>
                          <td className="px-3.5 py-2 font-semibold text-slate-800">
                            {r.from_currency} → {r.to_currency}
                          </td>
                          <td className="px-3.5 py-2 text-end font-mono tabular-nums text-slate-700">
                            {r.rate}
                          </td>
                          <td className="px-3.5 py-2 text-end text-slate-500">{r.fetched_at}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {section === 'email' && (
            <form
              onSubmit={handleSaveSmtp}
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-slate-900">{t('settings.smtpTitle')}</h3>
                {settings.last_backup_at && (
                  <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
                    {t('settings.lastSent')}: {settings.last_backup_at.slice(0, 16).replace('T', ' ')}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('settings.smtpHost')}
                  </label>
                  <input
                    type="text"
                    value={smtp.host}
                    onChange={(e) => setSmtp({ ...smtp, host: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('settings.smtpPort')}
                  </label>
                  <input
                    type="number"
                    value={smtp.port}
                    onChange={(e) => setSmtp({ ...smtp, port: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('settings.schedule')}
                  </label>
                  <select
                    value={schedule}
                    onChange={(e) => setSchedule(e.target.value as BackupSchedule)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="NONE">{t('settings.scheduleDisabled')}</option>
                    <option value="DAILY">{t('settings.scheduleDaily')}</option>
                    <option value="WEEKLY">{t('settings.scheduleWeekly')}</option>
                    <option value="MONTHLY">{t('settings.scheduleMonthly')}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('settings.smtpEmail')}
                  </label>
                  <input
                    type="email"
                    value={smtp.email}
                    onChange={(e) => setSmtp({ ...smtp, email: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('settings.smtpPass')}
                  </label>
                  <input
                    type="password"
                    value={smtp.appPassword}
                    onChange={(e) => setSmtp({ ...smtp, appPassword: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('settings.smtpTarget')}
                  </label>
                  <input
                    type="email"
                    value={smtp.targetEmail}
                    onChange={(e) => setSmtp({ ...smtp, targetEmail: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={smtp.encryptZip}
                    onChange={(e) => setSmtp({ ...smtp, encryptZip: e.target.checked })}
                  />
                  {t('settings.encryptZip')}
                </label>
                {smtp.encryptZip && (
                  <input
                    type="password"
                    value={smtp.zipPassword ?? ''}
                    onChange={(e) => setSmtp({ ...smtp, zipPassword: e.target.value })}
                    placeholder={t('settings.zipPassword')}
                    className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
                  />
                )}
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="submit"
                  className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
                >
                  {t('common.save')}
                </button>
                <button
                  type="button"
                  onClick={handleSendNow}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-900"
                >
                  <Mail className="h-4 w-4" />
                  {t('settings.sendNow')}
                </button>
              </div>
            </form>
          )}

          {section === 'googleDrive' && (
            <GoogleDriveBackupPanel onRestored={onRefreshAll} />
          )}

          {section === 'data' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <h3 className="mb-4 text-base font-semibold text-slate-900">
                  {t('settings.exportRestore')}
                </h3>
                <div className="flex flex-wrap gap-3">
                  <button
                    onClick={() => handleExport('SQLite backup', () => window.jibamApi.backup.exportSqlite())}
                    disabled={Boolean(taskProgress)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Download className="h-4 w-4" />
                    {t('settings.exportSqlite')}
                  </button>
                  <button
                    onClick={() => handleExport('JSON.gz snapshot', () => window.jibamApi.backup.exportJsonGz())}
                    disabled={Boolean(taskProgress)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Download className="h-4 w-4" />
                    {t('settings.exportJsonGz')}
                  </button>
                  <button
                    onClick={() => handleExport('XLSX workbook', () => window.jibamApi.backup.exportXlsx())}
                    disabled={Boolean(taskProgress)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Download className="h-4 w-4" />
                    {t('settings.exportXlsx')}
                  </button>
                  <button
                    onClick={handleRestore}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700"
                  >
                    <Upload className="h-4 w-4" />
                    {t('settings.restoreDb')}
                  </button>
                  <button
                    onClick={handleRestoreJson}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                  >
                    <Upload className="h-4 w-4" />
                    {t('settings.restoreJson')}
                  </button>
                </div>
              </div>

              {/* Separated Danger Zone Card */}
              <div className="rounded-2xl border border-rose-200 bg-rose-50/40 p-6 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h4 className="text-sm font-semibold text-rose-800">
                      {t('settings.dangerZone')}
                    </h4>
                    <p className="mt-0.5 text-xs text-rose-700">{t('settings.dangerHint')}</p>
                  </div>
                  <button
                    onClick={() => setConfirmResetOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700"
                  >
                    <Trash2 className="h-4 w-4" />
                    {t('settings.resetBtn')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {confirmResetOpen && (
        <div
          onClick={() => !resetting && setConfirmResetOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-900"
          >
            <div className="flex items-center gap-3 text-rose-600">
              <AlertTriangle className="h-6 w-6 shrink-0" />
              <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {t('settings.resetConfirmTitle')}
              </h4>
            </div>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              {t('settings.resetConfirmBody')}
            </p>
            {resetError && (
              <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {resetError}
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setConfirmResetOpen(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={handleResetLedger}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {resetting ? '...' : t('settings.resetConfirmBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
