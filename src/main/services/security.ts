import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BiometricCapability,
  LockMethod,
  SecurityPolicyPatch,
  SecurityStatus,
  SecurityUnlockResult,
  ThemeMode,
  UiLanguage,
} from '../../shared/types';
import type { BiometricAdapter } from './biometrics';

export interface SafeStorageLike {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
}

interface ScryptHashRecord {
  salt: string;
  hash: string;
  length?: number;
}

interface WrappedDekRecord {
  salt: string;
  iv: string;
  tag: string;
  ct: string;
}

interface SecurityConfigFile {
  version: 1;
  enabled: boolean;
  primaryMethod: LockMethod;
  pinHash?: ScryptHashRecord;
  patternHash?: ScryptHashRecord;
  passwordHash?: ScryptHashRecord;
  biometricEnabled: boolean;
  autoLockMinutes: number;
  lockOnMinimize: boolean;
  lockOnSystemSleep: boolean;
  vaultEncrypted: boolean;
  wrappedKeys?: {
    pin?: WrappedDekRecord;
    pattern?: WrappedDekRecord;
    password?: WrappedDekRecord;
    biometric?: string; // base64 safeStorage buffer
  };
  failedAttempts: number;
  lockedUntilIso: string | null;
  uiLanguage: UiLanguage;
  theme: ThemeMode;
}

export interface VaultLifecycleHooks {
  onBeforeEncryptVault?: () => void;
  onAfterDecryptVault?: () => void;
  onLockStateChanged?: (locked: boolean) => void;
}

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const VAULT_MAGIC = Buffer.from('JIBAMV01', 'ascii'); // 8 bytes magic header
const ENC_SECRET_PREFIX = 'enc:v1:';

function hashSecret(secret: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64, SCRYPT_PARAMS).toString('hex');
  return { salt, hash: derived };
}

function verifySecret(secret: string, record?: ScryptHashRecord): boolean {
  if (!record || !record.salt || !record.hash) return false;
  const derived = crypto.scryptSync(secret, record.salt, 64, SCRYPT_PARAMS);
  const expected = Buffer.from(record.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function wrapDekWithSecret(dek: Buffer, secret: string): WrappedDekRecord {
  const salt = crypto.randomBytes(16).toString('hex');
  const kek = crypto.scryptSync(secret, salt, 32, SCRYPT_PARAMS);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
  const ct = Buffer.concat([cipher.update(dek), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    salt,
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ct: ct.toString('hex'),
  };
}

function unwrapDekWithSecret(record: WrappedDekRecord, secret: string): Buffer {
  const kek = crypto.scryptSync(secret, record.salt, 32, SCRYPT_PARAMS);
  const decipher = crypto.createDecipheriv('aes-256-gcm', kek, Buffer.from(record.iv, 'hex'));
  decipher.setAuthTag(Buffer.from(record.tag, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(record.ct, 'hex')), decipher.final()]);
}

export function normalizePattern(pattern: number[] | string): string {
  const nums = Array.isArray(pattern)
    ? pattern
    : String(pattern)
        .split(/[^0-9]+/)
        .filter(Boolean)
        .map(Number);
  const unique = Array.from(new Set(nums.filter((n) => Number.isInteger(n) && n >= 0 && n <= 8)));
  if (unique.length !== nums.length || unique.length < 4) {
    throw new Error('Pattern must connect at least 4 distinct nodes (0-8).');
  }
  return unique.join('-');
}

export function validatePin(pin: string): string {
  const clean = pin.trim();
  if (!/^\d{4,12}$/.test(clean)) {
    throw new Error('PIN must be 4 to 12 digits.');
  }
  return clean;
}

export function validatePassword(password: string): string {
  if (password.length < 6) {
    throw new Error('Master password must be at least 6 characters.');
  }
  return password;
}

function defaultConfig(): SecurityConfigFile {
  return {
    version: 1,
    enabled: false,
    primaryMethod: 'PIN',
    biometricEnabled: false,
    autoLockMinutes: 5,
    lockOnMinimize: false,
    lockOnSystemSleep: true,
    vaultEncrypted: false,
    failedAttempts: 0,
    lockedUntilIso: null,
    uiLanguage: 'en',
    theme: 'SYSTEM',
  };
}

export class SecurityService {
  private readonly configPath: string;
  private readonly vaultPath: string;
  private config: SecurityConfigFile;
  private locked: boolean;
  private activeDek: Buffer | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private biometricCapCache: BiometricCapability | null = null;

  constructor(
    private readonly userDataDir: string,
    private readonly dbPath: string,
    private readonly safeStorage?: SafeStorageLike,
    private readonly biometrics?: BiometricAdapter,
    private readonly hooks: VaultLifecycleHooks = {}
  ) {
    fs.mkdirSync(this.userDataDir, { recursive: true });
    this.configPath = path.join(this.userDataDir, 'security.json');
    this.vaultPath = path.join(this.userDataDir, 'jibam.vault');
    this.config = this.loadConfig();
    this.locked = this.config.enabled;
  }

  private loadConfig(): SecurityConfigFile {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf-8')) as Partial<SecurityConfigFile>;
        return { ...defaultConfig(), ...raw };
      }
    } catch {
      // Fallback to default if unreadable
    }
    return defaultConfig();
  }

  private saveConfig(): void {
    const tmp = `${this.configPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.config, null, 2), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmp, this.configPath);
  }

  isLocked(): boolean {
    return this.config.enabled && this.locked;
  }

  isVaultEncryptedOnDisk(): boolean {
    return this.config.vaultEncrypted && fs.existsSync(this.vaultPath);
  }

  shouldDelayDatabaseOpen(): boolean {
    return this.isLocked() && this.isVaultEncryptedOnDisk();
  }

  syncDisplayPrefs(uiLanguage: UiLanguage, theme: ThemeMode): void {
    if (this.config.uiLanguage !== uiLanguage || this.config.theme !== theme) {
      this.config.uiLanguage = uiLanguage;
      this.config.theme = theme;
      this.saveConfig();
    }
  }

  isSafeStorageAvailable(): boolean {
    try {
      return Boolean(this.safeStorage?.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  // --- OS Keychain secret encryption for SMTP / ZIP passwords ---
  encryptSecretString(plain: string): string {
    if (!plain) return '';
    if (plain.startsWith(ENC_SECRET_PREFIX)) return plain;
    if (!this.isSafeStorageAvailable() || !this.safeStorage) return plain;
    try {
      const buf = this.safeStorage.encryptString(plain);
      return `${ENC_SECRET_PREFIX}${buf.toString('base64')}`;
    } catch {
      return plain;
    }
  }

  decryptSecretString(stored: string): string {
    if (!stored) return '';
    if (!stored.startsWith(ENC_SECRET_PREFIX)) return stored;
    if (!this.isSafeStorageAvailable() || !this.safeStorage) return '';
    try {
      const b64 = stored.slice(ENC_SECRET_PREFIX.length);
      return this.safeStorage.decryptString(Buffer.from(b64, 'base64'));
    } catch {
      return '';
    }
  }

  encryptSmtpJson(rawJson: string): string {
    if (!rawJson) return '{}';
    try {
      const cfg = JSON.parse(rawJson) as Record<string, unknown>;
      if (typeof cfg.appPassword === 'string' && cfg.appPassword) {
        cfg.appPassword = this.encryptSecretString(cfg.appPassword);
      }
      if (typeof cfg.zipPassword === 'string' && cfg.zipPassword) {
        cfg.zipPassword = this.encryptSecretString(cfg.zipPassword);
      }
      return JSON.stringify(cfg);
    } catch {
      return rawJson;
    }
  }

  decryptSmtpJson(storedJson: string): string {
    if (!storedJson) return '{}';
    try {
      const cfg = JSON.parse(storedJson) as Record<string, unknown>;
      if (typeof cfg.appPassword === 'string' && cfg.appPassword) {
        cfg.appPassword = this.decryptSecretString(cfg.appPassword);
      }
      if (typeof cfg.zipPassword === 'string' && cfg.zipPassword) {
        cfg.zipPassword = this.decryptSecretString(cfg.zipPassword);
      }
      return JSON.stringify(cfg);
    } catch {
      return storedJson;
    }
  }

  // --- AES-256-GCM File Vault Operations ---
  private encryptFileWithDek(srcPath: string, dstPath: string, dek: Buffer): void {
    const plaintext = fs.readFileSync(srcPath);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
    const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    const out = Buffer.concat([VAULT_MAGIC, iv, tag, ct]);
    const tmp = `${dstPath}.tmp`;
    fs.writeFileSync(tmp, out, { mode: 0o600 });
    fs.renameSync(tmp, dstPath);
  }

  private decryptFileWithDek(srcPath: string, dstPath: string, dek: Buffer): void {
    const raw = fs.readFileSync(srcPath);
    if (raw.length < VAULT_MAGIC.length + 12 + 16) {
      throw new Error('Encrypted vault file is corrupted or truncated.');
    }
    const magic = raw.subarray(0, VAULT_MAGIC.length);
    if (!magic.equals(VAULT_MAGIC)) {
      throw new Error('Invalid vault file header.');
    }
    const iv = raw.subarray(8, 20);
    const tag = raw.subarray(20, 36);
    const ct = raw.subarray(36);
    const decipher = crypto.createDecipheriv('aes-256-gcm', dek, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
    const tmp = `${dstPath}.tmp`;
    fs.writeFileSync(tmp, plain, { mode: 0o600 });
    fs.renameSync(tmp, dstPath);
  }

  private removePlaintextDbFiles(): void {
    for (const p of [this.dbPath, `${this.dbPath}-wal`, `${this.dbPath}-shm`]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore if already absent
      }
    }
  }

  flushVaultOnClose(): void {
    if (!this.config.vaultEncrypted || !this.activeDek) return;
    if (!fs.existsSync(this.dbPath)) return;
    this.hooks.onBeforeEncryptVault?.();
    this.encryptFileWithDek(this.dbPath, this.vaultPath, this.activeDek);
    this.removePlaintextDbFiles();
  }

  private ensureActiveDek(): Buffer {
    if (!this.activeDek) {
      this.activeDek = crypto.randomBytes(32);
    }
    return this.activeDek;
  }

  private wrapDekForBiometricsIfEnabled(): void {
    if (!this.config.vaultEncrypted || !this.activeDek) return;
    if (!this.config.wrappedKeys) this.config.wrappedKeys = {};
    if (this.config.biometricEnabled && this.isSafeStorageAvailable() && this.safeStorage) {
      const enc = this.safeStorage.encryptString(this.activeDek.toString('hex'));
      this.config.wrappedKeys.biometric = enc.toString('base64');
    } else {
      delete this.config.wrappedKeys.biometric;
    }
  }

  // --- Status & Biometrics ---
  async getBiometricCapability(): Promise<BiometricCapability> {
    if (this.biometricCapCache) return this.biometricCapCache;
    if (!this.biometrics) {
      this.biometricCapCache = {
        available: false,
        label: 'Unavailable',
        platform: process.platform,
      };
      return this.biometricCapCache;
    }
    this.biometricCapCache = await this.biometrics.getCapability();
    return this.biometricCapCache;
  }

  private getVaultMethods(): LockMethod[] {
    if (!this.config.vaultEncrypted) return [];
    const hasBioKey = Boolean(this.config.wrappedKeys?.biometric && this.isSafeStorageAvailable());
    const out: LockMethod[] = [];
    if (this.config.pinHash && (this.config.wrappedKeys?.pin || hasBioKey)) out.push('PIN');
    if (this.config.patternHash && (this.config.wrappedKeys?.pattern || hasBioKey)) out.push('PATTERN');
    if (this.config.passwordHash && (this.config.wrappedKeys?.password || hasBioKey)) out.push('PASSWORD');
    return out;
  }

  async getStatus(): Promise<SecurityStatus> {
    const bio = await this.getBiometricCapability();
    return {
      enabled: this.config.enabled,
      locked: this.isLocked(),
      primaryMethod: this.config.primaryMethod,
      hasPin: Boolean(this.config.pinHash),
      pinLength: this.config.pinHash?.length ?? 4,
      hasPattern: Boolean(this.config.patternHash),
      hasPassword: Boolean(this.config.passwordHash),
      biometricEnabled: this.config.biometricEnabled,
      biometric: bio,
      autoLockMinutes: this.config.autoLockMinutes,
      lockOnMinimize: this.config.lockOnMinimize,
      lockOnSystemSleep: this.config.lockOnSystemSleep,
      vaultEncrypted: this.config.vaultEncrypted,
      vaultMethods: this.getVaultMethods(),
      safeStorageAvailable: this.isSafeStorageAvailable(),
      failedAttempts: this.config.failedAttempts,
      lockedUntilIso: this.config.lockedUntilIso,
      uiLanguage: this.config.uiLanguage,
      theme: this.config.theme,
    };
  }

  // --- Idle Auto-Lock Timer ---
  private resetIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (!this.config.enabled || this.locked || this.config.autoLockMinutes <= 0) return;
    this.idleTimer = setTimeout(() => {
      this.lockNow();
    }, this.config.autoLockMinutes * 60 * 1000);
  }

  notifyActivity(): void {
    if (!this.isLocked()) {
      this.resetIdleTimer();
    }
  }

  stopTimers(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  // --- Credential Management (must be unlocked) ---
  private assertUnlocked(): void {
    if (this.isLocked()) {
      throw new Error('APP_LOCKED');
    }
  }

  private ensureValidPrimaryMethod(): void {
    const available: LockMethod[] = [];
    if (this.config.pinHash) available.push('PIN');
    if (this.config.patternHash) available.push('PATTERN');
    if (this.config.passwordHash) available.push('PASSWORD');
    if (available.length === 0) {
      this.config.enabled = false;
      this.config.biometricEnabled = false;
      this.locked = false;
    } else if (!available.includes(this.config.primaryMethod)) {
      this.config.primaryMethod = available[0];
    }
  }

  async setPin(pin: string): Promise<SecurityStatus> {
    this.assertUnlocked();
    const clean = validatePin(pin);
    const { salt, hash } = hashSecret(clean);
    this.config.pinHash = { salt, hash, length: clean.length };
    if (!this.config.enabled) {
      this.config.enabled = true;
      this.config.primaryMethod = 'PIN';
    }
    if (this.config.vaultEncrypted) {
      const dek = this.ensureActiveDek();
      if (!this.config.wrappedKeys) this.config.wrappedKeys = {};
      this.config.wrappedKeys.pin = wrapDekWithSecret(dek, clean);
    }
    this.saveConfig();
    this.resetIdleTimer();
    return this.getStatus();
  }

  async removePin(): Promise<SecurityStatus> {
    this.assertUnlocked();
    if (!this.config.patternHash && !this.config.passwordHash) {
      throw new Error('Add another unlock method or disable App Lock before removing PIN.');
    }
    delete this.config.pinHash;
    if (this.config.wrappedKeys) delete this.config.wrappedKeys.pin;
    this.ensureValidPrimaryMethod();
    this.saveConfig();
    return this.getStatus();
  }

  async setPattern(pattern: number[]): Promise<SecurityStatus> {
    this.assertUnlocked();
    const norm = normalizePattern(pattern);
    const { salt, hash } = hashSecret(norm);
    this.config.patternHash = { salt, hash };
    if (!this.config.enabled) {
      this.config.enabled = true;
      this.config.primaryMethod = 'PATTERN';
    }
    if (this.config.vaultEncrypted) {
      const dek = this.ensureActiveDek();
      if (!this.config.wrappedKeys) this.config.wrappedKeys = {};
      this.config.wrappedKeys.pattern = wrapDekWithSecret(dek, norm);
    }
    this.saveConfig();
    this.resetIdleTimer();
    return this.getStatus();
  }

  async removePattern(): Promise<SecurityStatus> {
    this.assertUnlocked();
    if (!this.config.pinHash && !this.config.passwordHash) {
      throw new Error('Add another unlock method or disable App Lock before removing Pattern.');
    }
    delete this.config.patternHash;
    if (this.config.wrappedKeys) delete this.config.wrappedKeys.pattern;
    this.ensureValidPrimaryMethod();
    this.saveConfig();
    return this.getStatus();
  }

  async setPassword(password: string): Promise<SecurityStatus> {
    this.assertUnlocked();
    const clean = validatePassword(password);
    const { salt, hash } = hashSecret(clean);
    this.config.passwordHash = { salt, hash };
    if (!this.config.enabled) {
      this.config.enabled = true;
      this.config.primaryMethod = 'PASSWORD';
    }
    if (this.config.vaultEncrypted) {
      const dek = this.ensureActiveDek();
      if (!this.config.wrappedKeys) this.config.wrappedKeys = {};
      this.config.wrappedKeys.password = wrapDekWithSecret(dek, clean);
    }
    this.saveConfig();
    this.resetIdleTimer();
    return this.getStatus();
  }

  async removePassword(): Promise<SecurityStatus> {
    this.assertUnlocked();
    if (!this.config.pinHash && !this.config.patternHash) {
      throw new Error('Add another unlock method or disable App Lock before removing Password.');
    }
    delete this.config.passwordHash;
    if (this.config.wrappedKeys) delete this.config.wrappedKeys.password;
    this.ensureValidPrimaryMethod();
    this.saveConfig();
    return this.getStatus();
  }

  async updatePolicy(patch: SecurityPolicyPatch): Promise<SecurityStatus> {
    this.assertUnlocked();
    if (patch.primaryMethod) {
      const hasMethod =
        (patch.primaryMethod === 'PIN' && Boolean(this.config.pinHash)) ||
        (patch.primaryMethod === 'PATTERN' && Boolean(this.config.patternHash)) ||
        (patch.primaryMethod === 'PASSWORD' && Boolean(this.config.passwordHash));
      if (hasMethod) {
        this.config.primaryMethod = patch.primaryMethod;
      }
    }
    if (patch.biometricEnabled !== undefined) {
      if (patch.biometricEnabled) {
        const cap = await this.getBiometricCapability();
        if (!cap.available) {
          throw new Error('Biometric authentication is not available on this device.');
        }
      }
      this.config.biometricEnabled = patch.biometricEnabled;
      this.wrapDekForBiometricsIfEnabled();
    }
    if (patch.autoLockMinutes !== undefined) {
      this.config.autoLockMinutes = Math.max(0, Math.round(patch.autoLockMinutes));
    }
    if (patch.lockOnMinimize !== undefined) {
      this.config.lockOnMinimize = patch.lockOnMinimize;
    }
    if (patch.lockOnSystemSleep !== undefined) {
      this.config.lockOnSystemSleep = patch.lockOnSystemSleep;
    }
    this.saveConfig();
    this.resetIdleTimer();
    return this.getStatus();
  }

  async setVaultEncrypted(
    enabled: boolean,
    verify?: { method: LockMethod; value: string }
  ): Promise<SecurityStatus> {
    this.assertUnlocked();
    if (enabled) {
      if (
        !this.config.enabled ||
        (!this.config.pinHash && !this.config.patternHash && !this.config.passwordHash)
      ) {
        throw new Error(
          'Set at least one unlock method (PIN, Pattern, or Password) before enabling encrypted vault.'
        );
      }

      const dek = this.ensureActiveDek();
      if (!this.config.wrappedKeys) this.config.wrappedKeys = {};

      if (verify) {
        let normalized = verify.value;
        if (verify.method === 'PATTERN') {
          normalized = normalizePattern(verify.value);
        } else if (verify.method === 'PIN') {
          normalized = verify.value.trim();
        }
        const record =
          verify.method === 'PIN'
            ? this.config.pinHash
            : verify.method === 'PATTERN'
            ? this.config.patternHash
            : this.config.passwordHash;
        if (!verifySecret(normalized, record)) {
          throw new Error('Incorrect credential. Vault encryption was not enabled.');
        }

        const wrapped = wrapDekWithSecret(dek, normalized);
        if (verify.method === 'PIN') this.config.wrappedKeys.pin = wrapped;
        else if (verify.method === 'PATTERN') this.config.wrappedKeys.pattern = wrapped;
        else this.config.wrappedKeys.password = wrapped;

        if (this.isSafeStorageAvailable() && this.safeStorage) {
          this.config.wrappedKeys.biometric = this.safeStorage
            .encryptString(dek.toString('hex'))
            .toString('base64');
        }
      } else if (this.isSafeStorageAvailable() && this.safeStorage) {
        this.config.wrappedKeys.biometric = this.safeStorage
          .encryptString(dek.toString('hex'))
          .toString('base64');
      } else {
        throw new Error(
          'Please confirm your PIN, Pattern, or Password to encrypt the local database vault.'
        );
      }

      this.config.vaultEncrypted = true;
      this.saveConfig();
    } else {
      // Disable vault: ensure plaintext db is active and remove vault file
      this.config.vaultEncrypted = false;
      this.activeDek = null;
      delete this.config.wrappedKeys;
      try {
        if (fs.existsSync(this.vaultPath)) fs.unlinkSync(this.vaultPath);
      } catch {
        // ignore
      }
      this.saveConfig();
    }
    return this.getStatus();
  }

  async disableLock(): Promise<SecurityStatus> {
    this.assertUnlocked();
    if (this.config.vaultEncrypted) {
      await this.setVaultEncrypted(false);
    }
    this.config.enabled = false;
    this.config.biometricEnabled = false;
    delete this.config.pinHash;
    delete this.config.patternHash;
    delete this.config.passwordHash;
    delete this.config.wrappedKeys;
    this.config.failedAttempts = 0;
    this.config.lockedUntilIso = null;
    this.locked = false;
    this.stopTimers();
    this.saveConfig();
    this.hooks.onLockStateChanged?.(false);
    return this.getStatus();
  }

  // --- Lock & Unlock Flow ---
  lockNow(): SecurityStatus {
    if (!this.config.enabled) {
      return {
        ...this.buildSyncStatus(),
      };
    }
    if (!this.locked) {
      this.stopTimers();
      if (this.config.vaultEncrypted && this.activeDek && fs.existsSync(this.dbPath)) {
        this.hooks.onBeforeEncryptVault?.();
        this.encryptFileWithDek(this.dbPath, this.vaultPath, this.activeDek);
        this.removePlaintextDbFiles();
      }
      this.activeDek = null;
      this.locked = true;
      this.hooks.onLockStateChanged?.(true);
    }
    return this.buildSyncStatus();
  }

  private buildSyncStatus(): SecurityStatus {
    return {
      enabled: this.config.enabled,
      locked: this.isLocked(),
      primaryMethod: this.config.primaryMethod,
      hasPin: Boolean(this.config.pinHash),
      pinLength: this.config.pinHash?.length ?? 4,
      hasPattern: Boolean(this.config.patternHash),
      hasPassword: Boolean(this.config.passwordHash),
      biometricEnabled: this.config.biometricEnabled,
      biometric: this.biometricCapCache ?? {
        available: false,
        label: 'Checking...',
        platform: process.platform,
      },
      autoLockMinutes: this.config.autoLockMinutes,
      lockOnMinimize: this.config.lockOnMinimize,
      lockOnSystemSleep: this.config.lockOnSystemSleep,
      vaultEncrypted: this.config.vaultEncrypted,
      vaultMethods: this.getVaultMethods(),
      safeStorageAvailable: this.isSafeStorageAvailable(),
      failedAttempts: this.config.failedAttempts,
      lockedUntilIso: this.config.lockedUntilIso,
      uiLanguage: this.config.uiLanguage,
      theme: this.config.theme,
    };
  }

  private checkRateLimit(): SecurityUnlockResult | null {
    if (this.config.lockedUntilIso) {
      const until = Date.parse(this.config.lockedUntilIso);
      if (Number.isFinite(until) && until > Date.now()) {
        const secs = Math.ceil((until - Date.now()) / 1000);
        return {
          ok: false,
          error: `Too many failed attempts. Try again in ${secs}s.`,
          failedAttempts: this.config.failedAttempts,
          lockedUntilIso: this.config.lockedUntilIso,
        };
      }
      this.config.lockedUntilIso = null;
    }
    return null;
  }

  private recordFailedAttempt(): SecurityUnlockResult {
    this.config.failedAttempts += 1;
    let cooldownSec = 0;
    if (this.config.failedAttempts >= 10) cooldownSec = 300;
    else if (this.config.failedAttempts >= 8) cooldownSec = 120;
    else if (this.config.failedAttempts >= 5) cooldownSec = 30;

    if (cooldownSec > 0) {
      this.config.lockedUntilIso = new Date(Date.now() + cooldownSec * 1000).toISOString();
    }
    this.saveConfig();
    return {
      ok: false,
      error:
        cooldownSec > 0
          ? `Incorrect credential. Locked for ${cooldownSec} seconds.`
          : 'Incorrect credential.',
      failedAttempts: this.config.failedAttempts,
      lockedUntilIso: this.config.lockedUntilIso,
    };
  }

  private completeUnlock(resolvedDek: Buffer | null): SecurityUnlockResult {
    if (this.config.vaultEncrypted) {
      let dek = resolvedDek;
      if (!dek && this.config.wrappedKeys?.biometric && this.isSafeStorageAvailable() && this.safeStorage) {
        const hex = this.safeStorage.decryptString(
          Buffer.from(this.config.wrappedKeys.biometric, 'base64')
        );
        dek = Buffer.from(hex, 'hex');
      }
      if (!dek) {
        return {
          ok: false,
          error: 'Could not unwrap vault encryption key.',
          failedAttempts: this.config.failedAttempts,
          lockedUntilIso: this.config.lockedUntilIso,
        };
      }
      this.activeDek = dek;
      if (fs.existsSync(this.vaultPath) && !fs.existsSync(this.dbPath)) {
        this.decryptFileWithDek(this.vaultPath, this.dbPath, dek);
      }
      this.hooks.onAfterDecryptVault?.();
    }

    this.config.failedAttempts = 0;
    this.config.lockedUntilIso = null;
    this.locked = false;
    this.saveConfig();
    this.resetIdleTimer();
    this.hooks.onLockStateChanged?.(false);
    return {
      ok: true,
      failedAttempts: 0,
      lockedUntilIso: null,
    };
  }

  async unlock(method: LockMethod, value: string): Promise<SecurityUnlockResult> {
    if (!this.isLocked()) {
      return { ok: true, failedAttempts: 0, lockedUntilIso: null };
    }
    const limited = this.checkRateLimit();
    if (limited) return limited;

    let normalized = value;
    if (method === 'PATTERN') {
      try {
        normalized = normalizePattern(value);
      } catch {
        return this.recordFailedAttempt();
      }
    } else if (method === 'PIN') {
      normalized = value.trim();
    }

    const record =
      method === 'PIN'
        ? this.config.pinHash
        : method === 'PATTERN'
        ? this.config.patternHash
        : this.config.passwordHash;

    if (!verifySecret(normalized, record)) {
      return this.recordFailedAttempt();
    }

    let dek: Buffer | null = null;
    if (this.config.vaultEncrypted) {
      const wrapped =
        method === 'PIN'
          ? this.config.wrappedKeys?.pin
          : method === 'PATTERN'
          ? this.config.wrappedKeys?.pattern
          : this.config.wrappedKeys?.password;
      if (wrapped) {
        try {
          dek = unwrapDekWithSecret(wrapped, normalized);
        } catch {
          dek = null;
        }
      }
    }

    return this.completeUnlock(dek);
  }

  async unlockBiometric(reason = 'Unlock Jibam financial ledger'): Promise<SecurityUnlockResult> {
    if (!this.isLocked()) {
      return { ok: true, failedAttempts: 0, lockedUntilIso: null };
    }
    if (!this.config.biometricEnabled || !this.biometrics) {
      return {
        ok: false,
        error: 'Biometric unlock is not enabled.',
        failedAttempts: this.config.failedAttempts,
        lockedUntilIso: this.config.lockedUntilIso,
      };
    }
    const limited = this.checkRateLimit();
    if (limited) return limited;

    const res = await this.biometrics.prompt(reason);
    if (!res.ok) {
      return {
        ok: false,
        error: res.error || 'Biometric authentication failed.',
        failedAttempts: this.config.failedAttempts,
        lockedUntilIso: this.config.lockedUntilIso,
      };
    }
    return this.completeUnlock(null);
  }

  async testBiometric(): Promise<{ ok: boolean; error?: string }> {
    if (!this.biometrics) {
      return { ok: false, error: 'Biometrics unavailable.' };
    }
    return this.biometrics.prompt('Verify your identity for Jibam');
  }
}
