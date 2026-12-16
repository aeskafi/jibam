import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import type { BiometricCapability } from '../../shared/types';

const execFileAsync = promisify(execFile);

export interface BiometricAdapter {
  getCapability: () => Promise<BiometricCapability>;
  prompt: (reason: string) => Promise<{ ok: boolean; error?: string }>;
}

export interface ElectronTouchIdLike {
  canPromptTouchID?: () => boolean;
  promptTouchID?: (reason: string) => Promise<void>;
}

async function checkCommandExists(cmd: string): Promise<boolean> {
  try {
    await execFileAsync('which', [cmd], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

async function checkLinuxFingerprintEnrolled(): Promise<boolean> {
  if (!(await checkCommandExists('fprintd-verify'))) return false;
  if (!(await checkCommandExists('fprintd-list'))) return false;

  const username = process.env.USER || process.env.LOGNAME || os.userInfo().username;
  if (!username) return false;

  try {
    const { stdout, stderr } = await execFileAsync('fprintd-list', [username], { timeout: 3000 });
    const combined = `${stdout}\n${stderr}`;
    if (/no devices available|no fingers enrolled|list_enrolled_fingers failed/i.test(combined)) {
      return false;
    }
    // fprintd-list lists each enrolled finger as an indented " - <finger-name>" line
    return /^\s+-\s+\S+/m.test(stdout);
  } catch {
    return false;
  }
}

function formatExecError(err: unknown, fallback: string): string {
  if (err && typeof err === 'object') {
    const e = err as { code?: number | string; stderr?: string; stdout?: string; message?: string };
    if (e.code === 126 || e.code === 127) {
      return 'Authentication cancelled by user.';
    }
    const detail = (e.stderr || e.stdout || '').trim();
    if (detail) {
      const firstLine = detail.split(/\r?\n/).find((l) => l.trim().length > 0);
      if (firstLine) return firstLine.trim();
    }
    if (e.message) return e.message;
  }
  return fallback;
}

async function checkWindowsHelloAvailable(): Promise<boolean> {
  try {
    const psScript = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.UI.UserConsentVerifier,Windows.Security.Credentials.UI,ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$op = [Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()
$task = $asTaskGeneric.MakeGenericMethod([Windows.Security.Credentials.UI.UserConsentVerifierAvailability]).Invoke($null, @($op))
$task.Wait()
Write-Output $task.Result.ToString()
`;
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 6000, windowsHide: true }
    );
    return stdout.trim() === 'Available';
  } catch {
    return false;
  }
}

async function promptWindowsHello(reason: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const safeReason = reason.replace(/'/g, "''").slice(0, 140);
    const psScript = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.UI.UserConsentVerifier,Windows.Security.Credentials.UI,ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$op = [Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync('${safeReason}')
$task = $asTaskGeneric.MakeGenericMethod([Windows.Security.Credentials.UI.UserConsentVerificationResult]).Invoke($null, @($op))
$task.Wait()
Write-Output $task.Result.ToString()
`;
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 60000, windowsHide: true }
    );
    const result = stdout.trim();
    if (result === 'Verified') return { ok: true };
    return { ok: false, error: `Windows Hello verification returned: ${result || 'Canceled'}` };
  } catch (err) {
    return { ok: false, error: formatExecError(err, 'Windows Hello verification failed.') };
  }
}

export function createOsBiometricAdapter(
  systemPreferences?: ElectronTouchIdLike
): BiometricAdapter {
  let cachedCap: BiometricCapability | null = null;
  let linuxMethod: 'fprintd' | 'pkexec' | null = null;

  const getCapability = async (): Promise<BiometricCapability> => {
    if (cachedCap) return cachedCap;
    const platform = process.platform;

    if (platform === 'darwin') {
      const canTouch = Boolean(systemPreferences?.canPromptTouchID?.());
      cachedCap = {
        available: canTouch,
        label: canTouch ? 'Touch ID / Apple Watch' : 'Touch ID Unavailable',
        platform,
      };
      return cachedCap;
    }

    if (platform === 'win32') {
      const avail = await checkWindowsHelloAvailable();
      cachedCap = {
        available: avail,
        label: avail ? 'Windows Hello (Face / Fingerprint)' : 'Windows Hello Not Configured',
        platform,
      };
      return cachedCap;
    }

    if (platform === 'linux') {
      // Only select fprintd if a real fingerprint reader exists AND the user has enrolled fingers
      if (await checkLinuxFingerprintEnrolled()) {
        linuxMethod = 'fprintd';
        cachedCap = {
          available: true,
          label: 'Linux Fingerprint (fprintd)',
          platform,
        };
        return cachedCap;
      }

      // Fall back to desktop Polkit/PAM prompt (supports Howdy Face, Fingerprint PAM, or OS password)
      const hasGuiSession = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
      if (hasGuiSession && (await checkCommandExists('pkexec'))) {
        linuxMethod = 'pkexec';
        cachedCap = {
          available: true,
          label: 'Linux System Auth (Polkit / PAM)',
          platform,
        };
        return cachedCap;
      }
    }

    cachedCap = {
      available: false,
      label: 'Unavailable on this device',
      platform,
    };
    return cachedCap;
  };

  const prompt = async (reason: string): Promise<{ ok: boolean; error?: string }> => {
    const cap = await getCapability();
    if (!cap.available) {
      return { ok: false, error: 'Biometric authentication is not available on this system.' };
    }

    if (process.platform === 'darwin') {
      try {
        await systemPreferences?.promptTouchID?.(reason);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Touch ID cancelled' };
      }
    }

    if (process.platform === 'win32') {
      return promptWindowsHello(reason);
    }

    if (process.platform === 'linux') {
      if (linuxMethod === 'fprintd') {
        try {
          const { stdout } = await execFileAsync('fprintd-verify', [], { timeout: 30000 });
          if (/verify-match/i.test(stdout)) return { ok: true };
          return { ok: false, error: 'Fingerprint did not match.' };
        } catch (err) {
          // If fingerprint hardware disappeared, fall back to Polkit if available
          if (await checkCommandExists('pkexec')) {
            linuxMethod = 'pkexec';
          } else {
            return {
              ok: false,
              error: formatExecError(err, 'Fingerprint verification failed.'),
            };
          }
        }
      }

      if (linuxMethod === 'pkexec') {
        try {
          const user = process.env.USER || process.env.LOGNAME || os.userInfo().username;
          const args = user ? ['--user', user, '/bin/true'] : ['/bin/true'];
          await execFileAsync('pkexec', args, { timeout: 45000 });
          return { ok: true };
        } catch (err) {
          return {
            ok: false,
            error: formatExecError(err, 'System authentication cancelled.'),
          };
        }
      }
    }

    return { ok: false, error: 'Unsupported platform' };
  };

  return { getCapability, prompt };
}
