import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LayoutDashboard,
  ArrowLeftRight,
  BarChart3,
  Tags,
  Wallet,
  Users,
  Repeat,
  FileSpreadsheet,
  Settings,
  Plus,
  Globe,
  Calendar as CalendarIcon,
  Sun,
  Moon,
  Monitor,
  Wifi,
  WifiOff,
  MailCheck,
  MailWarning,
  Lock,
} from 'lucide-react';
import i18n, { applyLanguageDirection } from './i18n';
import { getCurrencyMeta } from '../shared/currencies';
import type {
  AppSettings,
  Category,
  DashboardFilter,
  DashboardSummary,
  Entity,
  PersonBalance,
  RecurringSubscription,
  ReportFilter,
  SecurityStatus,
  ThemeMode,
  Transaction,
  TxType,
  UiLanguage,
  WalletWithBalance,
} from '../shared/types';
import { TransactionModal } from './components/TransactionModal';
import { LockScreen } from './components/LockScreen';
import { DashboardPage } from './pages/DashboardPage';
import { LedgerPage } from './pages/LedgerPage';
import { ReportsPage } from './pages/ReportsPage';
import { CategoriesPage } from './pages/CategoriesPage';
import { WalletsPage } from './pages/WalletsPage';
import { EntitiesPage } from './pages/EntitiesPage';
import { RecurringPage } from './pages/RecurringPage';
import { ImportWizardPage } from './pages/ImportWizardPage';
import { SettingsPage } from './pages/SettingsPage';

type Tab =
  | 'dashboard'
  | 'ledger'
  | 'reports'
  | 'categories'
  | 'wallets'
  | 'entities'
  | 'recurring'
  | 'import'
  | 'settings';

function applyTheme(mode: ThemeMode = 'SYSTEM') {
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const isDark = mode === 'DARK' || (mode === 'SYSTEM' && prefersDark);
  document.documentElement.classList.toggle('dark', isDark);
}

export const App: React.FC = () => {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('dashboard');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [wallets, setWallets] = useState<WalletWithBalance[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [personBalances, setPersonBalances] = useState<PersonBalance[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [subscriptions, setSubscriptions] = useState<RecurringSubscription[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [duplicateTx, setDuplicateTx] = useState<Transaction | null>(null);
  const [modalPreset, setModalPreset] = useState<{
    txType?: TxType;
    sourceWalletId?: number;
  } | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [fxOnline, setFxOnline] = useState<boolean | null>(null);
  const [dashboardFilter, setDashboardFilter] = useState<DashboardFilter>({
    preset: 'LAST_ACTIVE_MONTH',
  });
  const [ledgerCategoryFilter, setLedgerCategoryFilter] = useState<number | null>(null);
  const [ledgerEntityFilter, setLedgerEntityFilter] = useState<number | null>(null);
  const [reportInitialFilter, setReportInitialFilter] = useState<ReportFilter | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [securityStatus, setSecurityStatus] = useState<SecurityStatus | null>(null);
  const [securityReady, setSecurityReady] = useState(false);

  const loadAll = useCallback(async () => {
    if (!window.jibamApi) {
      setInitError(
        'Electron IPC bridge (window.jibamApi) is unavailable. Please run Jibam inside the Electron desktop app rather than a standalone browser tab.'
      );
      return;
    }
    try {
      const sec = await window.jibamApi.security.getStatus();
      setSecurityStatus(sec);
      setSecurityReady(true);
      if (sec.locked) {
        applyTheme(sec.theme ?? 'SYSTEM');
        if (i18n.language !== sec.uiLanguage) {
          await i18n.changeLanguage(sec.uiLanguage);
        }
        applyLanguageDirection(sec.uiLanguage);
        return;
      }

      const [s, sum, w, c, e, pb, tx, rec] = await Promise.all([
        window.jibamApi.settings.get(),
        window.jibamApi.dashboard.summary(dashboardFilter),
        window.jibamApi.wallets.list(true),
        window.jibamApi.categories.list(),
        window.jibamApi.entities.list(),
        window.jibamApi.entities.personBalances(),
        window.jibamApi.transactions.list({ limit: 1000 }),
        window.jibamApi.recurring.list(),
      ]);
      setSettings(s);
      setSummary(sum);
      setWallets(w);
      setCategories(c);
      setEntities(e);
      setPersonBalances(pb);
      setTransactions(tx);
      setSubscriptions(rec);
      setRefreshTick((n) => n + 1);
      setInitError(null);

      applyTheme(s.theme ?? 'SYSTEM');
      if (i18n.language !== s.ui_language) {
        await i18n.changeLanguage(s.ui_language);
      }
      applyLanguageDirection(s.ui_language);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('APP_LOCKED')) {
        const sec = await window.jibamApi.security.getStatus();
        setSecurityStatus(sec);
        setSecurityReady(true);
        return;
      }
      setInitError(msg);
    }
  }, [dashboardFilter]);

  // Listen to main-process lock state changes (idle auto-lock, minimize, system sleep)
  useEffect(() => {
    if (!window.jibamApi?.onLockStateChanged) return;
    return window.jibamApi.onLockStateChanged((locked) => {
      if (locked) {
        setModalOpen(false);
        setTransactions([]);
        setSummary(null);
      }
      void window.jibamApi.security.getStatus().then((sec) => {
        setSecurityStatus(sec);
        if (!locked) {
          void loadAll();
        }
      });
    });
  }, [loadAll]);

  // Throttled user activity ping for main-process idle auto-lock
  useEffect(() => {
    if (!securityStatus?.enabled || securityStatus.locked || !window.jibamApi?.security) return;
    let lastPing = 0;
    const ping = () => {
      const now = Date.now();
      if (now - lastPing > 25000) {
        lastPing = now;
        void window.jibamApi.security.notifyActivity();
      }
    };
    window.addEventListener('mousedown', ping);
    window.addEventListener('keydown', ping);
    return () => {
      window.removeEventListener('mousedown', ping);
      window.removeEventListener('keydown', ping);
    };
  }, [securityStatus?.enabled, securityStatus?.locked]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Probe live FX engine status once on startup / base currency change
  useEffect(() => {
    if (!window.jibamApi || !settings) return;
    const probeFrom = settings.base_currency === 'USD' ? 'EUR' : 'USD';
    window.jibamApi.fx
      .getRate(probeFrom, settings.base_currency)
      .then((res) => setFxOnline(!res.is_offline_fallback))
      .catch(() => setFxOnline(false));
  }, [settings?.base_currency]);

  const handleUpdateSettings = async (patch: Partial<Omit<AppSettings, 'id'>>) => {
    const updated = await window.jibamApi.settings.update(patch);
    setSettings(updated);
    if (patch.theme) applyTheme(patch.theme);
    if (patch.ui_language) {
      await i18n.changeLanguage(patch.ui_language);
      applyLanguageDirection(patch.ui_language);
    }
    await loadAll();
  };

  // Global keyboard shortcuts: Ctrl/Cmd+N (or 'n' outside inputs) opens New Transaction; Esc closes modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modalOpen) {
        setModalOpen(false);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (securityStatus?.locked) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l' && securityStatus?.enabled) {
        e.preventDefault();
        void window.jibamApi.security.lockNow();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setEditingTx(null);
        setDuplicateTx(null);
        setModalPreset(null);
        setModalOpen(true);
      } else if (
        !isTyping &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'n' &&
        !modalOpen
      ) {
        e.preventDefault();
        setEditingTx(null);
        setDuplicateTx(null);
        setModalPreset(null);
        setModalOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, securityStatus?.enabled, securityStatus?.locked]);

  if (initError) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#F5F6F8] p-6">
        <div className="max-w-lg rounded-2xl border border-rose-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-rose-700">{t('app.initFailed')}</h2>
          <p className="mt-2 text-sm text-slate-600">{initError}</p>
        </div>
      </div>
    );
  }

  if (securityReady && securityStatus?.locked) {
    return (
      <LockScreen
        status={securityStatus}
        onUnlocked={() => {
          void loadAll();
        }}
      />
    );
  }

  if (!settings) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#F5F6F8] text-slate-500">
        {t('app.loading')}
      </div>
    );
  }

  const navItems: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: t('nav.dashboard'), icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: 'ledger', label: t('nav.ledger'), icon: <ArrowLeftRight className="h-4 w-4" /> },
    { id: 'reports', label: t('nav.reports'), icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'categories', label: t('nav.categories'), icon: <Tags className="h-4 w-4" /> },
    { id: 'wallets', label: t('nav.wallets'), icon: <Wallet className="h-4 w-4" /> },
    { id: 'entities', label: t('nav.entities'), icon: <Users className="h-4 w-4" /> },
    { id: 'recurring', label: t('nav.recurring'), icon: <Repeat className="h-4 w-4" /> },
    { id: 'import', label: t('nav.import'), icon: <FileSpreadsheet className="h-4 w-4" /> },
    { id: 'settings', label: t('nav.settings'), icon: <Settings className="h-4 w-4" /> },
  ];

  const activeWallets = wallets.filter((w) => !w.is_archived);
  const baseMeta = getCurrencyMeta(settings.base_currency);

  const smtpConfigured = (() => {
    try {
      const cfg = JSON.parse(settings.smtp_config_json || '{}') as {
        host?: string;
        email?: string;
        targetEmail?: string;
      };
      return Boolean(cfg.host && cfg.email && cfg.targetEmail);
    } catch {
      return false;
    }
  })();

  const nextTheme = (): ThemeMode => {
    const cur = settings.theme ?? 'SYSTEM';
    if (cur === 'LIGHT') return 'DARK';
    if (cur === 'DARK') return 'SYSTEM';
    return 'LIGHT';
  };

  return (
    <div className="flex h-screen overflow-hidden bg-[#F5F6F8] text-slate-900 dark:bg-[#121316] dark:text-slate-100">
      {/* Sidebar */}
      <aside className="flex w-52 shrink-0 flex-col border-e border-slate-200 bg-white lg:w-64">
        <div className="border-b border-slate-100 p-5">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-600 text-sm font-bold text-white shadow-sm">
              J
            </div>
            <div>
              <div className="text-base font-bold leading-tight text-slate-900">{t('app.name')}</div>
              <div className="text-[11px] text-slate-500">{t('app.subtitle')}</div>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                tab === item.id
                  ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="space-y-2 border-t border-slate-100 p-3 text-xs">
          <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
            <span className="inline-flex items-center gap-1.5 text-slate-600">
              <Globe className="h-3.5 w-3.5" />
              {settings.ui_language.toUpperCase()}
            </span>
            <select
              value={settings.ui_language}
              onChange={(e) =>
                void handleUpdateSettings({ ui_language: e.target.value as UiLanguage })
              }
              className="bg-transparent font-semibold text-brand-700 focus:outline-none"
            >
              <option value="en">EN</option>
              <option value="fa">FA</option>
              <option value="tr">TR</option>
            </select>
          </div>
          <button
            onClick={() =>
              void handleUpdateSettings({
                calendar_system:
                  settings.calendar_system === 'GREGORIAN' ? 'JALALI' : 'GREGORIAN',
              })
            }
            className="flex w-full items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-slate-600 hover:bg-slate-100"
          >
            <span className="inline-flex items-center gap-1.5">
              <CalendarIcon className="h-3.5 w-3.5" />
              {settings.calendar_system === 'JALALI'
                ? t('app.jalaliShort')
                : t('app.gregorianShort')}
            </span>
            <span className="font-semibold text-brand-700">{t('app.switch')}</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-3.5">
          <h1 className="text-lg font-semibold text-slate-900">
            {navItems.find((n) => n.id === tab)?.label}
          </h1>

          <div className="flex flex-wrap items-center gap-2">
            {/* Status Pill 1: Base Currency */}
            <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 tabular-nums">
              {baseMeta.code} {baseMeta.symbol}
            </span>

            {/* Quick Calendar Toggle Pill */}
            <button
              type="button"
              onClick={() =>
                void handleUpdateSettings({
                  calendar_system:
                    settings.calendar_system === 'GREGORIAN' ? 'JALALI' : 'GREGORIAN',
                })
              }
              title={t('settings.calendar')}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <CalendarIcon className="h-3.5 w-3.5 text-brand-600" />
              <span>{settings.calendar_system === 'JALALI' ? 'شمسی' : 'Gregorian'}</span>
            </button>

            {/* Status Pill 2: FX Engine */}
            <span
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                fxOnline
                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                  : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
              }`}
            >
              {fxOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {fxOnline ? t('app.fxLive') : t('app.fxOffline')}
            </span>

            {/* Status Pill 3: Backup Status */}
            <button
              onClick={() => setTab('settings')}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                smtpConfigured
                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                  : 'bg-slate-100 text-slate-600'
              }`}
              title={
                settings.last_backup_at
                  ? `${t('settings.lastSent')}: ${settings.last_backup_at}`
                  : t('settings.smtpTitle')
              }
            >
              {smtpConfigured ? (
                <MailCheck className="h-3 w-3" />
              ) : (
                <MailWarning className="h-3 w-3" />
              )}
              {smtpConfigured ? t('app.backupOk') : t('app.notConfigured')}
            </button>

            {/* Theme Toggle */}
            <button
              onClick={() => void handleUpdateSettings({ theme: nextTheme() })}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              title={t(`app.theme.${settings.theme ?? 'SYSTEM'}`)}
            >
              {settings.theme === 'DARK' ? (
                <Moon className="h-3.5 w-3.5 text-brand-600" />
              ) : settings.theme === 'LIGHT' ? (
                <Sun className="h-3.5 w-3.5 text-amber-500" />
              ) : (
                <Monitor className="h-3.5 w-3.5 text-slate-500" />
              )}
              <span className="hidden sm:inline">
                {t(`app.theme.${settings.theme ?? 'SYSTEM'}`)}
              </span>
            </button>

            {securityStatus?.enabled && (
              <button
                type="button"
                onClick={() => void window.jibamApi.security.lockNow()}
                title={`${t('security.lockNow')} (Ctrl+L)`}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Lock className="h-3.5 w-3.5 text-brand-600" />
                <span className="hidden md:inline">{t('security.lockNow')}</span>
              </button>
            )}

            <button
              onClick={() => {
                setEditingTx(null);
                setDuplicateTx(null);
                setModalPreset(null);
                setModalOpen(true);
              }}
              title={`${t('tx.newTransaction')} (N / Ctrl+N)`}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-brand-700"
            >
              <Plus className="h-4 w-4" />
              <span>{t('tx.newTransaction')}</span>
              <kbd className="hidden rounded bg-brand-700/70 px-1.5 py-0.5 text-[10px] font-semibold text-brand-100 sm:inline">
                N
              </kbd>
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-6">
          {tab === 'dashboard' && (
            <DashboardPage
              summary={summary}
              recentTx={transactions}
              wallets={activeWallets}
              categories={categories}
              settings={settings}
              filter={dashboardFilter}
              onChangeFilter={setDashboardFilter}
              onSelectCategory={(catId) => {
                setLedgerCategoryFilter(catId);
                setTab('ledger');
              }}
              onRefresh={loadAll}
              onNewTx={() => {
                setEditingTx(null);
                setDuplicateTx(null);
                setModalPreset(null);
                setModalOpen(true);
              }}
            />
          )}
          {tab === 'ledger' && (
            <LedgerPage
              transactions={transactions}
              wallets={wallets}
              categories={categories}
              entities={entities}
              settings={settings}
              categoryFilterId={ledgerCategoryFilter}
              onChangeCategoryFilter={setLedgerCategoryFilter}
              entityFilterId={ledgerEntityFilter}
              onChangeEntityFilter={setLedgerEntityFilter}
              onNewTx={() => {
                setEditingTx(null);
                setDuplicateTx(null);
                setModalPreset(null);
                setModalOpen(true);
              }}
              onEditTx={(tx) => {
                setEditingTx(tx);
                setDuplicateTx(null);
                setModalPreset(null);
                setModalOpen(true);
              }}
              onDuplicateTx={(tx) => {
                setEditingTx(null);
                setDuplicateTx(tx);
                setModalPreset(null);
                setModalOpen(true);
              }}
              onDeleteTx={async (id) => {
                await window.jibamApi.transactions.delete(id);
                await loadAll();
              }}
              onOpenInReports={(filter) => {
                setReportInitialFilter(filter);
                setTab('reports');
              }}
            />
          )}
          {tab === 'reports' && (
            <ReportsPage
              wallets={wallets}
              categories={categories}
              entities={entities}
              settings={settings}
              refreshTick={refreshTick}
              initialFilter={reportInitialFilter}
              onConsumeInitialFilter={() => setReportInitialFilter(null)}
              onEditTx={(tx) => {
                setEditingTx(tx);
                setDuplicateTx(null);
                setModalPreset(null);
                setModalOpen(true);
              }}
            />
          )}
          {tab === 'categories' && (
            <CategoriesPage
              settings={settings}
              refreshTick={refreshTick}
              onRefresh={loadAll}
              onOpenReportForCategory={(catId) => {
                setReportInitialFilter({ categoryIds: [catId], includeSubcategories: true });
                setTab('reports');
              }}
              onViewInTransactions={(catId) => {
                setLedgerCategoryFilter(catId);
                setTab('ledger');
              }}
            />
          )}
          {tab === 'wallets' && (
            <WalletsPage
              wallets={wallets}
              settings={settings}
              onRefresh={loadAll}
              onQuickTx={(walletId, txType) => {
                setEditingTx(null);
                setDuplicateTx(null);
                setModalPreset({ sourceWalletId: walletId, txType });
                setModalOpen(true);
              }}
            />
          )}
          {tab === 'entities' && (
            <EntitiesPage
              entities={entities}
              personBalances={personBalances}
              wallets={activeWallets}
              settings={settings}
              refreshTick={refreshTick}
              onRefresh={loadAll}
              onEditTx={(tx) => {
                setEditingTx(tx);
                setDuplicateTx(null);
                setModalPreset(null);
                setModalOpen(true);
              }}
              onDeleteTx={async (id) => {
                await window.jibamApi.transactions.delete(id);
                await loadAll();
              }}
              onViewInTransactions={(entityId) => {
                setLedgerEntityFilter(entityId);
                setTab('ledger');
              }}
            />
          )}
          {tab === 'recurring' && (
            <RecurringPage
              subscriptions={subscriptions}
              wallets={activeWallets}
              settings={settings}
              onRefresh={loadAll}
            />
          )}
          {tab === 'import' && (
            <ImportWizardPage
              settings={settings}
              wallets={activeWallets}
              entities={entities}
              onCommitted={loadAll}
            />
          )}
          {tab === 'settings' && (
            <SettingsPage
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onRefreshAll={loadAll}
              onSecurityChanged={(st) => setSecurityStatus(st)}
            />
          )}
        </main>
      </div>

      <TransactionModal
        isOpen={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setDuplicateTx(null);
        }}
        onSaved={loadAll}
        settings={settings}
        wallets={activeWallets}
        categories={categories}
        entities={entities}
        editingTx={editingTx}
        duplicateTx={duplicateTx}
        initialPreset={modalPreset}
      />
    </div>
  );
};
