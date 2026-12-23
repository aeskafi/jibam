import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Cloud,
  CloudUpload,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  LogIn,
  LogOut,
  Trash2,
  Download,
  Lock,
  Info,
} from 'lucide-react';
import type {
  BackupSchedule,
  GoogleDriveBackupFile,
  GoogleDriveStatus,
} from '../../shared/types';

interface GoogleDriveBackupPanelProps {
  onRestored: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const GoogleDriveBackupPanel: React.FC<GoogleDriveBackupPanelProps> = ({
  onRestored,
}) => {
  const { t } = useTranslation();
  const [status, setStatus] = useState<GoogleDriveStatus | null>(null);
  const [backups, setBackups] = useState<GoogleDriveBackupFile[]>([]);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [schedule, setSchedule] = useState<BackupSchedule>('DAILY');
  const [keepLatest, setKeepLatest] = useState(10);

  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [restoreTargetId, setRestoreTargetId] = useState<string | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [showGuide, setShowGuide] = useState(false);

  const loadBackups = useCallback(async () => {
    try {
      const list = await window.jibamApi.googleDrive.listBackups();
      setBackups(list);
    } catch (err) {
      setMsg({
        text: err instanceof Error ? err.message : String(err),
        isError: true,
      });
    }
  }, []);

  const loadStatus = useCallback(async () => {
    const st = await window.jibamApi.googleDrive.getStatus();
    setStatus(st);
    setClientId(st.clientId);
    setAutoEnabled(st.autoBackupEnabled);
    setSchedule(st.autoBackupSchedule);
    setKeepLatest(st.keepLatestCount);
    if (st.connected) {
      await loadBackups();
    } else {
      setBackups([]);
    }
  }, [loadBackups]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save');
    setMsg(null);
    try {
      const patch: Parameters<typeof window.jibamApi.googleDrive.updateConfig>[0] = {
        clientId,
        autoBackupEnabled: autoEnabled,
        autoBackupSchedule: schedule,
        keepLatestCount: keepLatest,
      };
      if (clientSecret.trim()) patch.clientSecret = clientSecret.trim();
      if (backupPassphrase) patch.backupPassphrase = backupPassphrase;
      const updated = await window.jibamApi.googleDrive.updateConfig(patch);
      setStatus(updated);
      setClientSecret('');
      setBackupPassphrase('');
      setMsg({ text: t('common.success'), isError: false });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(null);
    }
  };

  const handleConnect = async () => {
    setBusy('connect');
    setMsg(null);
    try {
      // Save any typed clientId/secret before initiating OAuth
      if (clientId.trim() !== (status?.clientId ?? '') || clientSecret.trim()) {
        const updatedCfg = await window.jibamApi.googleDrive.updateConfig({
          clientId,
          ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
        });
        setStatus(updatedCfg);
        setClientSecret('');
      }
      const connected = await window.jibamApi.googleDrive.connect();
      setStatus(connected);
      setMsg({
        text: connected.email
          ? t('settings.drive.connectedAs', { email: connected.email })
          : t('settings.drive.connected'),
        isError: false,
      });
      await loadBackups();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async () => {
    setBusy('disconnect');
    setMsg(null);
    try {
      const updated = await window.jibamApi.googleDrive.disconnect();
      setStatus(updated);
      setBackups([]);
      setMsg({ text: t('settings.drive.disconnected'), isError: false });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(null);
    }
  };

  const handleBackupNow = async () => {
    setBusy('backup');
    setMsg(null);
    try {
      if (backupPassphrase) {
        const updatedCfg = await window.jibamApi.googleDrive.updateConfig({
          backupPassphrase,
        });
        setStatus(updatedCfg);
        setBackupPassphrase('');
      }
      const res = await window.jibamApi.googleDrive.backupNow();
      setMsg({
        text: t('settings.drive.backupUploaded', { name: res.file.name }),
        isError: false,
      });
      await loadStatus();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(null);
    }
  };

  const handleRestoreConfirm = async (fileId: string) => {
    setBusy(`restore:${fileId}`);
    setMsg(null);
    try {
      const res = await window.jibamApi.googleDrive.restoreBackup(
        fileId,
        restorePassphrase.trim() || undefined
      );
      setRestoreTargetId(null);
      setRestorePassphrase('');
      setMsg({
        text: t('settings.drive.restoreSuccess', {
          wallets: res.wallets,
          entities: res.entities,
          transactions: res.transactions,
        }),
        isError: false,
      });
      onRestored();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async (fileId: string) => {
    setBusy(`delete:${fileId}`);
    setMsg(null);
    try {
      await window.jibamApi.googleDrive.deleteBackup(fileId);
      setBackups((prev) => prev.filter((b) => b.id !== fileId));
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Cloud className="h-5 w-5 text-brand-600" />
              <span>{t('settings.drive.title')}</span>
            </h3>
            <p className="mt-1 text-xs text-slate-500">{t('settings.drive.subtitle')}</p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
              status?.connected
                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {status?.connected ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                {status.email ?? t('settings.drive.connected')}
              </>
            ) : (
              t('settings.drive.notConnected')
            )}
          </span>
        </div>

        {msg && (
          <div
            className={`mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
              msg.isError
                ? 'border-rose-200 bg-rose-50 text-rose-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {msg.isError ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{msg.text}</span>
          </div>
        )}

        {status?.lastBackupError && !msg?.isError && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800">
            {status.lastBackupError}
          </div>
        )}

        <button
          type="button"
          onClick={() => setShowGuide((v) => !v)}
          className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-brand-700 hover:underline"
        >
          <Info className="h-3.5 w-3.5" />
          {t('settings.drive.setupGuideToggle')}
        </button>

        {showGuide && (
          <ol className="mt-2 list-decimal space-y-1 rounded-xl border border-brand-100 bg-brand-50/40 px-7 py-3 text-xs text-slate-700">
            <li>{t('settings.drive.guide1')}</li>
            <li>{t('settings.drive.guide2')}</li>
            <li>{t('settings.drive.guide3')}</li>
            <li>{t('settings.drive.guide4')}</li>
          </ol>
        )}

        <form onSubmit={handleSaveConfig} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('settings.drive.clientId')}
              </label>
              <input
                type="text"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="xxxxx.apps.googleusercontent.com"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('settings.drive.clientSecret')}{' '}
                {status?.hasClientSecret && (
                  <span className="text-emerald-600">({t('settings.drive.saved')})</span>
                )}
              </label>
              <input
                type="password"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                placeholder={status?.hasClientSecret ? '••••••••' : t('settings.drive.optional')}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 flex items-center gap-1 text-xs font-medium text-slate-600">
                <Lock className="h-3 w-3" />
                {t('settings.drive.passphrase')}{' '}
                {status?.hasBackupPassphrase && (
                  <span className="text-emerald-600">({t('settings.drive.saved')})</span>
                )}
              </label>
              <input
                type="password"
                value={backupPassphrase}
                onChange={(e) => setBackupPassphrase(e.target.value)}
                placeholder={
                  status?.hasBackupPassphrase
                    ? '••••••••'
                    : t('settings.drive.passphrasePlaceholder')
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('settings.drive.schedule')}
              </label>
              <select
                value={schedule}
                onChange={(e) => setSchedule(e.target.value as BackupSchedule)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="DAILY">{t('settings.scheduleDaily')}</option>
                <option value="WEEKLY">{t('settings.scheduleWeekly')}</option>
                <option value="MONTHLY">{t('settings.scheduleMonthly')}</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('settings.drive.keepLatest')}
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={keepLatest}
                onChange={(e) => setKeepLatest(Math.max(1, Number(e.target.value) || 10))}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={autoEnabled}
              onChange={(e) => setAutoEnabled(e.target.checked)}
            />
            {t('settings.drive.enableAuto')}
          </label>

          {status?.lastBackupAt && (
            <p className="text-xs text-slate-500">
              {t('settings.lastSent')}: {new Date(status.lastBackupAt).toLocaleString()}
            </p>
          )}

          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="submit"
              disabled={Boolean(busy)}
              className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {t('common.save')}
            </button>

            {!status?.connected ? (
              <button
                type="button"
                disabled={Boolean(busy) || !clientId.trim()}
                onClick={handleConnect}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <LogIn className="h-4 w-4" />
                {busy === 'connect' ? '...' : t('settings.drive.signIn')}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={handleBackupNow}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CloudUpload className="h-4 w-4" />
                  {busy === 'backup' ? '...' : t('settings.drive.backupNow')}
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={handleDisconnect}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <LogOut className="h-4 w-4" />
                  {t('settings.drive.disconnect')}
                </button>
              </>
            )}
          </div>
        </form>
      </div>

      {status?.connected && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h4 className="text-sm font-semibold text-slate-900">
              {t('settings.drive.backupsList')}
            </h4>
            <button
              type="button"
              onClick={loadBackups}
              disabled={Boolean(busy)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t('settings.drive.refresh')}
            </button>
          </div>

          {backups.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">
              {t('settings.drive.noBackups')}
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {backups.map((file) => (
                <div key={file.id} className="space-y-2 py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-900">{file.name}</div>
                      <div className="text-xs text-slate-500">
                        {new Date(file.createdTime).toLocaleString()} • {formatBytes(file.size)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => {
                          setRestoreTargetId((prev) => (prev === file.id ? null : file.id));
                          setRestorePassphrase('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {t('settings.drive.restore')}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => handleDelete(file.id)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {restoreTargetId === file.id && (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-2.5">
                      <input
                        type="password"
                        value={restorePassphrase}
                        onChange={(e) => setRestorePassphrase(e.target.value)}
                        placeholder={
                          status.hasBackupPassphrase
                            ? t('settings.drive.useSavedPassphrase')
                            : t('settings.drive.passphrasePlaceholder')
                        }
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => handleRestoreConfirm(file.id)}
                        className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {busy === `restore:${file.id}` ? '...' : t('settings.drive.confirmRestore')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRestoreTargetId(null)}
                        className="rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-slate-200"
                      >
                        {t('common.cancel')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
