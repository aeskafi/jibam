import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ShieldCheck,
  ShieldAlert,
  Lock,
  Hash,
  Grid3X3,
  KeyRound,
  Fingerprint,
  Clock,
  HardDrive,
  CheckCircle2,
  AlertTriangle,
  Trash2,
} from 'lucide-react';
import { PatternGrid } from './PatternGrid';
import type { LockMethod, SecurityStatus } from '../../shared/types';

interface SecuritySettingsPanelProps {
  onSecurityChanged?: (status: SecurityStatus) => void;
}

export const SecuritySettingsPanel: React.FC<SecuritySettingsPanelProps> = ({
  onSecurityChanged,
}) => {
  const { t } = useTranslation();
  const [status, setStatus] = useState<SecurityStatus | null>(null);
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  // PIN form state
  const [pinInput, setPinInput] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');

  // Pattern 2-step draw state
  const [patternStep, setPatternStep] = useState<'IDLE' | 'DRAW_FIRST' | 'DRAW_CONFIRM'>('IDLE');
  const [firstPattern, setFirstPattern] = useState<number[]>([]);
  const [patternErr, setPatternErr] = useState(false);
  const [patternOk, setPatternOk] = useState(false);

  // Password form state
  const [passInput, setPassInput] = useState('');
  const [passConfirm, setPassConfirm] = useState('');

  // Disable confirmation state
  const [confirmDisable, setConfirmDisable] = useState(false);

  // Vault encryption credential confirmation state (works on all OSes, even without OS Keychain!)
  const [vaultConfirmOpen, setVaultConfirmOpen] = useState(false);
  const [vaultVerifyMethod, setVaultVerifyMethod] = useState<LockMethod>('PIN');
  const [vaultVerifySecret, setVaultVerifySecret] = useState('');
  const [vaultPatternErr, setVaultPatternErr] = useState(false);

  const loadStatus = useCallback(async () => {
    const st = await window.jibamApi.security.getStatus();
    setStatus(st);
    onSecurityChanged?.(st);
  }, [onSecurityChanged]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const runAction = async (fn: () => Promise<SecurityStatus>, successMsg?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const next = await fn();
      setStatus(next);
      onSecurityChanged?.(next);
      if (successMsg) setNotice({ text: successMsg });
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinInput !== pinConfirm) {
      setNotice({ text: t('security.pinMismatch'), isError: true });
      return;
    }
    await runAction(
      async () => {
        const next = await window.jibamApi.security.setPin(pinInput);
        setPinInput('');
        setPinConfirm('');
        return next;
      },
      t('security.pinSaved')
    );
  };

  const handlePatternDrawn = async (pts: number[]) => {
    if (pts.length < 4) {
      setPatternErr(true);
      setNotice({ text: t('security.patternHint'), isError: true });
      setTimeout(() => setPatternErr(false), 600);
      return;
    }
    setNotice(null);
    if (patternStep === 'DRAW_FIRST') {
      setFirstPattern(pts);
      setPatternOk(true);
      setTimeout(() => {
        setPatternOk(false);
        setPatternStep('DRAW_CONFIRM');
      }, 360);
      return;
    }
    if (patternStep === 'DRAW_CONFIRM') {
      if (pts.join('-') !== firstPattern.join('-')) {
        setPatternErr(true);
        setNotice({ text: t('security.patternMismatch'), isError: true });
        setFirstPattern([]);
        setPatternStep('DRAW_FIRST');
        setTimeout(() => setPatternErr(false), 600);
        return;
      }
      setPatternOk(true);
      await runAction(
        async () => {
          const next = await window.jibamApi.security.setPattern(pts);
          setFirstPattern([]);
          setTimeout(() => {
            setPatternOk(false);
            setPatternStep('IDLE');
          }, 320);
          return next;
        },
        t('security.patternSaved')
      );
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passInput !== passConfirm) {
      setNotice({ text: t('security.passwordMismatch'), isError: true });
      return;
    }
    await runAction(
      async () => {
        const next = await window.jibamApi.security.setPassword(passInput);
        setPassInput('');
        setPassConfirm('');
        return next;
      },
      t('security.passwordSaved')
    );
  };

  const handleTestBiometric = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await window.jibamApi.security.testBiometric();
      if (res.ok) {
        setNotice({ text: t('security.biometricTestOk') });
      } else {
        setNotice({ text: res.error || t('common.error'), isError: true });
      }
    } finally {
      setBusy(false);
    }
  };

  if (!status) {
    return <div className="p-6 text-sm text-slate-400">{t('common.loading')}</div>;
  }

  const configuredMethodsCount =
    (status.hasPin ? 1 : 0) + (status.hasPattern ? 1 : 0) + (status.hasPassword ? 1 : 0);

  return (
    <div className="space-y-5">
      {/* Status Banner */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">{t('security.title')}</h3>
            <p className="mt-0.5 text-xs text-slate-500">{t('security.subtitle')}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                  status.enabled
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {status.enabled ? (
                  <ShieldCheck className="h-3.5 w-3.5" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5" />
                )}
                <span>
                  {status.enabled ? t('security.statusProtected') : t('security.statusUnprotected')}
                </span>
              </span>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                  status.vaultEncrypted
                    ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-200'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                <HardDrive className="h-3.5 w-3.5" />
                <span>
                  {status.vaultEncrypted ? t('security.vaultActive') : t('security.vaultStandard')}
                </span>
              </span>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                  status.safeStorageAvailable
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                    : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>
                  {status.safeStorageAvailable
                    ? t('security.keychainActive')
                    : t('security.keychainUnavailable')}
                </span>
              </span>
            </div>
          </div>

          {status.enabled && (
            <button
              type="button"
              onClick={() => void window.jibamApi.security.lockNow()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>{t('security.lockNow')}</span>
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-xs font-medium ${
            notice.isError
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {notice.isError ? (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* 1. PIN Code Card */}
      <form
        onSubmit={handleSavePin}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Hash className="h-4 w-4 text-brand-600" />
            <div>
              <h4 className="text-sm font-semibold text-slate-900">{t('security.pinTitle')}</h4>
              <p className="text-xs text-slate-500">{t('security.pinHint')}</p>
            </div>
          </div>
          {status.hasPin && (
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                ✓ {status.pinLength} digits
              </span>
              {configuredMethodsCount > 1 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(() => window.jibamApi.security.removePin(), t('security.pinRemoved'))
                  }
                  className="text-xs font-medium text-rose-600 hover:underline"
                >
                  {t('security.removeMethod')}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <input
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4,12}"
            minLength={4}
            maxLength={12}
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
            placeholder={t('security.pinPlaceholder')}
            required
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
          />
          <input
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4,12}"
            minLength={4}
            maxLength={12}
            value={pinConfirm}
            onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, ''))}
            placeholder={t('security.pinConfirmPlaceholder')}
            required
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
          />
          <button
            type="submit"
            disabled={busy || pinInput.length < 4}
            className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
          >
            {status.hasPin ? t('security.changePin') : t('security.setPin')}
          </button>
        </div>
      </form>

      {/* 2. 3x3 Pattern Lock Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Grid3X3 className="h-4 w-4 text-brand-600" />
            <div>
              <h4 className="text-sm font-semibold text-slate-900">{t('security.patternTitle')}</h4>
              <p className="text-xs text-slate-500">{t('security.patternHint')}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {status.hasPattern && (
              <>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  ✓ Active
                </span>
                {configuredMethodsCount > 1 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        () => window.jibamApi.security.removePattern(),
                        t('security.patternRemoved')
                      )
                    }
                    className="text-xs font-medium text-rose-600 hover:underline"
                  >
                    {t('security.removeMethod')}
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setFirstPattern([]);
                setPatternStep((s) => (s === 'IDLE' ? 'DRAW_FIRST' : 'IDLE'));
              }}
              className="rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-900"
            >
              {patternStep !== 'IDLE'
                ? t('common.cancel')
                : status.hasPattern
                ? t('security.changePattern')
                : t('security.setPattern')}
            </button>
          </div>
        </div>

        {patternStep !== 'IDLE' && (
          <div className="mt-4 flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold text-brand-700">
              {patternStep === 'DRAW_FIRST'
                ? t('security.patternDrawFirst')
                : t('security.patternDrawConfirm')}
            </div>
            <PatternGrid
              size={228}
              disabled={busy}
              error={patternErr}
              success={patternOk}
              onComplete={(pts) => void handlePatternDrawn(pts)}
            />
          </div>
        )}
      </div>

      {/* 3. Master Password Card */}
      <form
        onSubmit={handleSavePassword}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-brand-600" />
            <div>
              <h4 className="text-sm font-semibold text-slate-900">{t('security.passwordTitle')}</h4>
              <p className="text-xs text-slate-500">{t('security.passwordHint')}</p>
            </div>
          </div>
          {status.hasPassword && (
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                ✓ Active
              </span>
              {configuredMethodsCount > 1 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      () => window.jibamApi.security.removePassword(),
                      t('security.passwordRemoved')
                    )
                  }
                  className="text-xs font-medium text-rose-600 hover:underline"
                >
                  {t('security.removeMethod')}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <input
            type="password"
            minLength={6}
            value={passInput}
            onChange={(e) => setPassInput(e.target.value)}
            placeholder={t('security.passwordPlaceholder')}
            required
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="password"
            minLength={6}
            value={passConfirm}
            onChange={(e) => setPassConfirm(e.target.value)}
            placeholder={t('security.passwordConfirmPlaceholder')}
            required
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={busy || passInput.length < 6}
            className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
          >
            {status.hasPassword ? t('security.changePassword') : t('security.setPassword')}
          </button>
        </div>
      </form>

      {/* 4. OS Biometrics Card (Touch ID / Windows Hello Face & Fingerprint / Linux PAM) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Fingerprint className="h-5 w-5 text-brand-600" />
            <div>
              <h4 className="text-sm font-semibold text-slate-900">{t('security.biometricTitle')}</h4>
              <p className="text-xs text-slate-500">
                {t('security.biometricHint')} —{' '}
                <span className="font-semibold text-slate-700">{status.biometric.label}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {status.biometric.available && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTestBiometric()}
                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {t('security.biometricTest')}
              </button>
            )}
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                disabled={busy || !status.enabled || !status.biometric.available}
                checked={status.biometricEnabled}
                onChange={(e) =>
                  void runAction(() =>
                    window.jibamApi.security.updatePolicy({ biometricEnabled: e.target.checked })
                  )
                }
              />
              <span>{t('security.biometricToggle')}</span>
            </label>
          </div>
        </div>
      </div>

      {/* 5. Auto-Lock Policy & Default Screen */}
      {status.enabled && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <Clock className="h-4 w-4 text-brand-600" />
            <h4 className="text-sm font-semibold text-slate-900">{t('security.autoLockTitle')}</h4>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('security.primaryMethod')}
              </label>
              <select
                value={status.primaryMethod}
                onChange={(e) =>
                  void runAction(() =>
                    window.jibamApi.security.updatePolicy({
                      primaryMethod: e.target.value as LockMethod,
                    })
                  )
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {status.hasPin && <option value="PIN">{t('security.methods.PIN')}</option>}
                {status.hasPattern && (
                  <option value="PATTERN">{t('security.methods.PATTERN')}</option>
                )}
                {status.hasPassword && (
                  <option value="PASSWORD">{t('security.methods.PASSWORD')}</option>
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('security.autoLockIdle')}
              </label>
              <select
                value={status.autoLockMinutes}
                onChange={(e) =>
                  void runAction(() =>
                    window.jibamApi.security.updatePolicy({
                      autoLockMinutes: Number(e.target.value),
                    })
                  )
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value={0}>{t('security.idleNever')}</option>
                <option value={1}>{t('security.idleMinuteOne')}</option>
                <option value={5}>{t('security.idleMinutes', { count: 5 })}</option>
                <option value={15}>{t('security.idleMinutes', { count: 15 })}</option>
                <option value={30}>{t('security.idleMinutes', { count: 30 })}</option>
              </select>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-5 text-xs font-medium text-slate-700">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={status.lockOnMinimize}
                onChange={(e) =>
                  void runAction(() =>
                    window.jibamApi.security.updatePolicy({ lockOnMinimize: e.target.checked })
                  )
                }
              />
              <span>{t('security.lockOnMinimize')}</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={status.lockOnSystemSleep}
                onChange={(e) =>
                  void runAction(() =>
                    window.jibamApi.security.updatePolicy({ lockOnSystemSleep: e.target.checked })
                  )
                }
              />
              <span>{t('security.lockOnSleep')}</span>
            </label>
          </div>
        </div>
      )}

      {/* 6. Local Database AES-256-GCM Vault Encryption */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-5 w-5 text-brand-600" />
            <div>
              <h4 className="text-sm font-semibold text-slate-900">{t('security.vaultTitle')}</h4>
              <p className="text-xs text-slate-500">
                {status.enabled ? t('security.vaultHint') : t('security.vaultNeedMethod')}
              </p>
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              disabled={busy || !status.enabled}
              checked={status.vaultEncrypted || vaultConfirmOpen}
              onChange={(e) => {
                if (e.target.checked) {
                  const defaultMethod: LockMethod = status.hasPattern
                    ? status.primaryMethod === 'PIN' && status.hasPin
                      ? 'PIN'
                      : status.primaryMethod === 'PASSWORD' && status.hasPassword
                      ? 'PASSWORD'
                      : 'PATTERN'
                    : status.hasPin
                    ? 'PIN'
                    : 'PASSWORD';
                  setVaultVerifyMethod(defaultMethod);
                  setVaultVerifySecret('');
                  setVaultConfirmOpen(true);
                  setNotice(null);
                } else if (vaultConfirmOpen && !status.vaultEncrypted) {
                  setVaultConfirmOpen(false);
                } else {
                  void runAction(
                    () => window.jibamApi.security.setVaultEncrypted(false),
                    t('security.vaultDisabledMsg')
                  );
                }
              }}
            />
            <span>{t('security.vaultToggle')}</span>
          </label>
        </div>

        {vaultConfirmOpen && !status.vaultEncrypted && (
          <div className="mt-4 space-y-3 rounded-2xl border border-brand-200 bg-brand-50/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-brand-800">
                {t('security.vaultConfirmTitle')}
              </div>
              <button
                type="button"
                onClick={() => {
                  setVaultConfirmOpen(false);
                  setVaultVerifySecret('');
                }}
                className="text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                {t('common.cancel')}
              </button>
            </div>

            {configuredMethodsCount > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {status.hasPin && (
                  <button
                    type="button"
                    onClick={() => {
                      setVaultVerifyMethod('PIN');
                      setVaultVerifySecret('');
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      vaultVerifyMethod === 'PIN'
                        ? 'bg-brand-600 text-white'
                        : 'bg-white text-slate-600'
                    }`}
                  >
                    {t('security.methods.PIN')}
                  </button>
                )}
                {status.hasPattern && (
                  <button
                    type="button"
                    onClick={() => {
                      setVaultVerifyMethod('PATTERN');
                      setVaultVerifySecret('');
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      vaultVerifyMethod === 'PATTERN'
                        ? 'bg-brand-600 text-white'
                        : 'bg-white text-slate-600'
                    }`}
                  >
                    {t('security.methods.PATTERN')}
                  </button>
                )}
                {status.hasPassword && (
                  <button
                    type="button"
                    onClick={() => {
                      setVaultVerifyMethod('PASSWORD');
                      setVaultVerifySecret('');
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      vaultVerifyMethod === 'PASSWORD'
                        ? 'bg-brand-600 text-white'
                        : 'bg-white text-slate-600'
                    }`}
                  >
                    {t('security.methods.PASSWORD')}
                  </button>
                )}
              </div>
            )}

            {vaultVerifyMethod === 'PATTERN' ? (
              <div className="flex flex-col items-center gap-2">
                <div className="text-xs text-slate-600">{t('security.drawPatternPrompt')}</div>
                <PatternGrid
                  size={210}
                  disabled={busy}
                  error={vaultPatternErr}
                  onComplete={(pts) => {
                    if (pts.length < 4) {
                      setVaultPatternErr(true);
                      setTimeout(() => setVaultPatternErr(false), 600);
                      return;
                    }
                    void runAction(async () => {
                      try {
                        const next = await window.jibamApi.security.setVaultEncrypted(true, {
                          method: 'PATTERN',
                          value: pts.join('-'),
                        });
                        setVaultConfirmOpen(false);
                        return next;
                      } catch (err) {
                        setVaultPatternErr(true);
                        setTimeout(() => setVaultPatternErr(false), 600);
                        throw err;
                      }
                    }, t('security.vaultEnabledMsg'));
                  }}
                />
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    const next = await window.jibamApi.security.setVaultEncrypted(true, {
                      method: vaultVerifyMethod,
                      value: vaultVerifySecret,
                    });
                    setVaultConfirmOpen(false);
                    setVaultVerifySecret('');
                    return next;
                  }, t('security.vaultEnabledMsg'));
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="password"
                  inputMode={vaultVerifyMethod === 'PIN' ? 'numeric' : undefined}
                  value={vaultVerifySecret}
                  onChange={(e) =>
                    setVaultVerifySecret(
                      vaultVerifyMethod === 'PIN'
                        ? e.target.value.replace(/\D/g, '')
                        : e.target.value
                    )
                  }
                  placeholder={
                    vaultVerifyMethod === 'PIN'
                      ? t('security.enterPinPrompt')
                      : t('security.enterPasswordPrompt')
                  }
                  required
                  className="min-w-[200px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={busy || !vaultVerifySecret}
                  className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
                >
                  {t('common.confirm')}
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      {/* 7. Disable App Lock */}
      {status.enabled && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50/40 p-5 shadow-sm">
          {!confirmDisable ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-rose-800">{t('security.disableLockBtn')}</div>
              <button
                type="button"
                onClick={() => setConfirmDisable(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t('security.disableLockBtn')}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs font-medium text-rose-800">{t('security.disableLockConfirm')}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      const next = await window.jibamApi.security.disableLock();
                      setConfirmDisable(false);
                      return next;
                    })
                  }
                  className="rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  {t('common.confirm')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDisable(false)}
                  className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
