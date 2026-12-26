import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Lock,
  Fingerprint,
  KeyRound,
  Grid3X3,
  Hash,
  Delete,
  Eye,
  EyeOff,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import { PatternGrid } from './PatternGrid';
import type { LockMethod, SecurityStatus } from '../../shared/types';

interface LockScreenProps {
  status: SecurityStatus;
  onUnlocked: () => void;
}

export const LockScreen: React.FC<LockScreenProps> = ({ status, onUnlocked }) => {
  const { t } = useTranslation();

  const rawMethods: LockMethod[] = [];
  if (status.hasPin) rawMethods.push('PIN');
  if (status.hasPattern) rawMethods.push('PATTERN');
  if (status.hasPassword) rawMethods.push('PASSWORD');
  const availableMethods: LockMethod[] =
    status.vaultEncrypted && status.vaultMethods?.length > 0
      ? rawMethods.filter((m) => status.vaultMethods.includes(m))
      : rawMethods;

  const [method, setMethod] = useState<LockMethod>(() =>
    availableMethods.includes(status.primaryMethod)
      ? status.primaryMethod
      : availableMethods[0] ?? 'PIN'
  );
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [patternError, setPatternError] = useState(false);
  const [patternSuccess, setPatternSuccess] = useState(false);
  const [cooldownSec, setCooldownSec] = useState<number>(0);

  // Sync cooldown countdown from lockedUntilIso
  useEffect(() => {
    const update = () => {
      if (!status.lockedUntilIso) {
        setCooldownSec(0);
        return;
      }
      const rem = Math.max(0, Math.ceil((Date.parse(status.lockedUntilIso) - Date.now()) / 1000));
      setCooldownSec(rem);
    };
    update();
    const id = setInterval(update, 500);
    return () => clearInterval(id);
  }, [status.lockedUntilIso]);

  // Countdown tick if local error triggered a cooldown
  useEffect(() => {
    if (cooldownSec <= 0) return;
    const id = setTimeout(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(id);
  }, [cooldownSec]);

  const handleUnlockAttempt = async (unlockMethod: LockMethod, value: string) => {
    if (busy || cooldownSec > 0 || !value) return;
    setBusy(true);
    setErrorMsg(null);
    setPatternError(false);
    setPatternSuccess(false);
    try {
      const res = await window.jibamApi.security.unlock(unlockMethod, value);
      if (res.ok) {
        setPin('');
        setPassword('');
        if (unlockMethod === 'PATTERN') {
          setPatternSuccess(true);
          setTimeout(() => onUnlocked(), 260);
        } else {
          onUnlocked();
        }
        return;
      }
      setErrorMsg(res.error || t('common.error'));
      if (res.lockedUntilIso) {
        const rem = Math.max(0, Math.ceil((Date.parse(res.lockedUntilIso) - Date.now()) / 1000));
        setCooldownSec(rem);
      }
      if (unlockMethod === 'PIN') setPin('');
      if (unlockMethod === 'PATTERN') {
        setPatternError(true);
        setTimeout(() => setPatternError(false), 700);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleBiometricUnlock = async () => {
    if (busy || cooldownSec > 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await window.jibamApi.security.unlockBiometric();
      if (res.ok) {
        onUnlocked();
        return;
      }
      setErrorMsg(res.error || t('common.error'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const appendPinDigit = (digit: string) => {
    if (busy || cooldownSec > 0) return;
    setErrorMsg(null);
    const next = (pin + digit).slice(0, 12);
    setPin(next);
    if (status.pinLength >= 4 && next.length === status.pinLength) {
      void handleUnlockAttempt('PIN', next);
    }
  };

  const backspacePin = () => {
    if (busy) return;
    setPin((p) => p.slice(0, -1));
  };

  // Keyboard support for PIN mode
  useEffect(() => {
    if (method !== 'PIN') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        appendPinDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        backspacePin();
      } else if (e.key === 'Enter' && pin.length >= 4) {
        e.preventDefault();
        void handleUnlockAttempt('PIN', pin);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [method, pin, busy, cooldownSec, status.pinLength]);

  const pinDotsCount = Math.max(4, Math.min(12, Math.max(status.pinLength || 4, pin.length)));

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F5F6F8] p-6 text-slate-900 dark:bg-[#121316] dark:text-slate-100">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-7 shadow-xl">
        {/* Brand & Lock Header */}
        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-md">
            <Lock className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-slate-900">{t('security.lockedTitle')}</h1>
          <p className="mt-1 text-xs text-slate-500">{t('security.lockedSubtitle')}</p>

          {status.vaultEncrypted && (
            <span className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{t('security.vaultActive')}</span>
            </span>
          )}
        </div>

        {/* Method Switcher Tabs when 2+ methods configured */}
        {availableMethods.length > 1 && (
          <div className="mt-5 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
            {availableMethods.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMethod(m);
                  setErrorMsg(null);
                  setPin('');
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                  method === m
                    ? 'bg-white text-brand-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m === 'PIN' ? (
                  <Hash className="h-3.5 w-3.5" />
                ) : m === 'PATTERN' ? (
                  <Grid3X3 className="h-3.5 w-3.5" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5" />
                )}
                <span>{t(`security.methods.${m}`)}</span>
              </button>
            ))}
          </div>
        )}

        {/* Error / Cooldown Banner */}
        {(errorMsg || cooldownSec > 0) && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {cooldownSec > 0
                ? t('security.cooldownMsg', { seconds: cooldownSec })
                : errorMsg}
            </span>
          </div>
        )}

        {/* PIN Mode */}
        {method === 'PIN' && (
          <div className="mt-6 space-y-5">
            <div className="text-center text-xs font-medium text-slate-500">
              {t('security.enterPinPrompt')}
            </div>

            {/* PIN Dots */}
            <div className="flex items-center justify-center gap-3">
              {Array.from({ length: pinDotsCount }).map((_, i) => (
                <div
                  key={i}
                  className={`h-3.5 w-3.5 rounded-full transition-all ${
                    i < pin.length
                      ? 'scale-110 bg-brand-600 shadow-sm'
                      : 'border-2 border-slate-300 bg-transparent'
                  }`}
                />
              ))}
            </div>

            {/* Numeric Keypad */}
            <div dir="ltr" className="mx-auto grid max-w-[260px] grid-cols-3 gap-2.5">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={busy || cooldownSec > 0}
                  onClick={() => appendPinDigit(d)}
                  className="flex h-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-base font-bold text-slate-800 transition hover:bg-slate-100 active:scale-95 disabled:opacity-40"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                disabled={busy || pin.length === 0}
                onClick={backspacePin}
                className="flex h-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-slate-100 disabled:opacity-40"
              >
                <Delete className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={busy || cooldownSec > 0}
                onClick={() => appendPinDigit('0')}
                className="flex h-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-base font-bold text-slate-800 transition hover:bg-slate-100 active:scale-95 disabled:opacity-40"
              >
                0
              </button>
              <button
                type="button"
                disabled={busy || cooldownSec > 0 || pin.length < 4}
                onClick={() => void handleUnlockAttempt('PIN', pin)}
                className="flex h-12 items-center justify-center rounded-xl bg-brand-600 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-40"
              >
                {t('security.unlockBtn')}
              </button>
            </div>
          </div>
        )}

        {/* 3x3 Pattern Mode */}
        {method === 'PATTERN' && (
          <div className="mt-6 space-y-3">
            <div className="text-center text-xs font-medium text-slate-500">
              {t('security.drawPatternPrompt')}
            </div>
            <PatternGrid
              disabled={busy || cooldownSec > 0}
              error={patternError}
              success={patternSuccess}
              onComplete={(pts) => {
                if (pts.length < 4) {
                  setPatternError(true);
                  setErrorMsg(t('security.patternHint'));
                  setTimeout(() => setPatternError(false), 600);
                  return;
                }
                void handleUnlockAttempt('PATTERN', pts.join('-'));
              }}
            />
          </div>
        )}

        {/* Master Password Mode */}
        {method === 'PASSWORD' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleUnlockAttempt('PASSWORD', password);
            }}
            className="mt-6 space-y-4"
          >
            <div className="text-center text-xs font-medium text-slate-500">
              {t('security.enterPasswordPrompt')}
            </div>
            <div className="relative">
              <input
                type={showPass ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoFocus
                disabled={busy || cooldownSec > 0}
                placeholder={t('security.passwordPlaceholder')}
                className="w-full rounded-xl border border-slate-300 py-2.5 pe-10 ps-3.5 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                className="absolute end-3 top-2.5 text-slate-400 hover:text-slate-600"
              >
                {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <button
              type="submit"
              disabled={busy || cooldownSec > 0 || !password}
              className="w-full rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 disabled:opacity-40"
            >
              {busy ? '...' : t('security.unlockBtn')}
            </button>
          </form>
        )}

        {/* OS Biometric Unlock Button (Face / Touch ID / Windows Hello) */}
        {status.biometricEnabled &&
          status.biometric.available &&
          (!status.vaultEncrypted || status.safeStorageAvailable) && (
          <div className="mt-5 border-t border-slate-100 pt-4">
            <button
              type="button"
              disabled={busy || cooldownSec > 0}
              onClick={() => void handleBiometricUnlock()}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-50"
            >
              <Fingerprint className="h-4 w-4" />
              <span>{t('security.unlockWithBiometric', { label: status.biometric.label })}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
