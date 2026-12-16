import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { initSchema } from '../src/main/db/schema';
import { seedDefaults } from '../src/main/db/seed';
import { LedgerRepository } from '../src/main/db/ledger';
import { BackupService } from '../src/main/services/backup';
import {
  SecurityService,
  type SafeStorageLike,
} from '../src/main/services/security';
import type { BiometricAdapter } from '../src/main/services/biometrics';

function createMockSafeStorage(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`MOCK_KEYCHAIN:${plain}`, 'utf-8'),
    decryptString: (buf) => {
      const s = buf.toString('utf-8');
      if (!s.startsWith('MOCK_KEYCHAIN:')) throw new Error('Invalid keychain buffer');
      return s.slice('MOCK_KEYCHAIN:'.length);
    },
  };
}

function createMockBiometrics(shouldSucceed = true): BiometricAdapter {
  return {
    getCapability: async () => ({
      available: true,
      label: 'Mock Touch ID / Windows Hello',
      platform: process.platform,
    }),
    prompt: async () =>
      shouldSucceed ? { ok: true } : { ok: false, error: 'Biometric rejected' },
  };
}

describe('SecurityService, App Lock, Vault Encryption & Secret Sanitization', () => {
  it('supports PIN, 3x3 Pattern, Master Password, Biometrics, and brute-force cooldown', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jibam-sec-test-'));
    const dbPath = path.join(tmpDir, 'jibam.sqlite');
    try {
      const svc = new SecurityService(
        tmpDir,
        dbPath,
        createMockSafeStorage(),
        createMockBiometrics(true)
      );

      expect((await svc.getStatus()).enabled).toBe(false);

      // Enable PIN + Pattern + Password + Biometrics together
      await svc.setPin('2468');
      await svc.setPattern([0, 1, 2, 5, 8]);
      await svc.setPassword('correct-horse-battery');
      await svc.updatePolicy({ biometricEnabled: true, autoLockMinutes: 5 });

      // Ensure raw credentials are NEVER stored in plaintext in security.json
      const rawConfig = fs.readFileSync(path.join(tmpDir, 'security.json'), 'utf-8');
      expect(rawConfig).not.toContain('2468');
      expect(rawConfig).not.toContain('0-1-2-5-8');
      expect(rawConfig).not.toContain('correct-horse-battery');

      // Lock & unlock with PIN
      svc.lockNow();
      expect(svc.isLocked()).toBe(true);
      expect((await svc.unlock('PIN', '0000')).ok).toBe(false);
      expect((await svc.unlock('PIN', '2468')).ok).toBe(true);
      expect(svc.isLocked()).toBe(false);

      // Lock & unlock with 3x3 Pattern
      svc.lockNow();
      expect((await svc.unlock('PATTERN', '0-1-2-5-8')).ok).toBe(true);

      // Lock & unlock with Master Password
      svc.lockNow();
      expect((await svc.unlock('PASSWORD', 'correct-horse-battery')).ok).toBe(true);

      // Lock & unlock with OS Biometrics
      svc.lockNow();
      expect((await svc.unlockBiometric()).ok).toBe(true);

      // Brute-force cooldown after 5 wrong tries
      svc.lockNow();
      for (let i = 0; i < 4; i++) {
        const res = await svc.unlock('PIN', '9999');
        expect(res.ok).toBe(false);
        expect(res.lockedUntilIso).toBeNull();
      }
      const fifth = await svc.unlock('PIN', '9999');
      expect(fifth.ok).toBe(false);
      expect(fifth.lockedUntilIso).not.toBeNull();

      // Even the right PIN is blocked during cooldown
      const blocked = await svc.unlock('PIN', '2468');
      expect(blocked.ok).toBe(false);
      expect(blocked.error).toContain('Try again in');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('encrypts SQLite database into AES-256-GCM vault on lock and restores exact bytes on unlock', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jibam-vault-test-'));
    const dbPath = path.join(tmpDir, 'jibam.sqlite');
    const vaultPath = path.join(tmpDir, 'jibam.vault');
    try {
      const samplePlaintext = Buffer.from('SQLite format 3\0jibam-secret-ledger-bytes', 'utf-8');
      fs.writeFileSync(dbPath, samplePlaintext);

      let beforeEncryptCalls = 0;
      let afterDecryptCalls = 0;

      const svc = new SecurityService(
        tmpDir,
        dbPath,
        createMockSafeStorage(),
        createMockBiometrics(true),
        {
          onBeforeEncryptVault: () => {
            beforeEncryptCalls++;
          },
          onAfterDecryptVault: () => {
            afterDecryptCalls++;
          },
        }
      );

      await svc.setPin('135790');
      await svc.setVaultEncrypted(true);
      // Re-save PIN so PIN wraps the generated DEK too
      await svc.setPin('135790');

      // Locking encrypts dbPath -> vaultPath and deletes plaintext dbPath
      svc.lockNow();
      expect(beforeEncryptCalls).toBe(1);
      expect(fs.existsSync(dbPath)).toBe(false);
      expect(fs.existsSync(vaultPath)).toBe(true);
      const vaultBytes = fs.readFileSync(vaultPath);
      expect(vaultBytes.subarray(0, 8).toString('ascii')).toBe('JIBAMV01');
      expect(vaultBytes.toString('utf-8')).not.toContain('jibam-secret-ledger-bytes');

      // Unlocking restores exact plaintext bytes
      const unlockRes = await svc.unlock('PIN', '135790');
      expect(unlockRes.ok).toBe(true);
      expect(afterDecryptCalls).toBe(1);
      expect(fs.existsSync(dbPath)).toBe(true);
      expect(fs.readFileSync(dbPath).equals(samplePlaintext)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('enables AES-256-GCM vault with Pattern Lock even when OS safeStorage is unavailable (Linux headless/AppImage)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jibam-vault-nokeychain-'));
    const dbPath = path.join(tmpDir, 'jibam.sqlite');
    const vaultPath = path.join(tmpDir, 'jibam.vault');
    try {
      const samplePlaintext = Buffer.from('SQLite format 3\0pattern-only-vault-data', 'utf-8');
      fs.writeFileSync(dbPath, samplePlaintext);

      const noKeychain: SafeStorageLike = {
        isEncryptionAvailable: () => false,
        encryptString: () => {
          throw new Error('Keychain unavailable');
        },
        decryptString: () => {
          throw new Error('Keychain unavailable');
        },
      };

      const svc = new SecurityService(tmpDir, dbPath, noKeychain, createMockBiometrics(false));
      await svc.setPattern([0, 3, 6, 7, 8]);

      // Wrong pattern rejected
      await expect(
        svc.setVaultEncrypted(true, { method: 'PATTERN', value: '0-1-2-5' })
      ).rejects.toThrow();

      // Correct pattern enables vault seamlessly without OS Keychain
      const st = await svc.setVaultEncrypted(true, { method: 'PATTERN', value: '0-3-6-7-8' });
      expect(st.vaultEncrypted).toBe(true);
      expect(st.vaultMethods).toEqual(['PATTERN']);
      expect(st.safeStorageAvailable).toBe(false);

      // Lock encrypts & removes plaintext
      svc.lockNow();
      expect(fs.existsSync(dbPath)).toBe(false);
      expect(fs.existsSync(vaultPath)).toBe(true);

      // Unlock with Pattern decrypts & restores exact SQLite bytes
      const res = await svc.unlock('PATTERN', '0-3-6-7-8');
      expect(res.ok).toBe(true);
      expect(fs.existsSync(dbPath)).toBe(true);
      expect(fs.readFileSync(dbPath).equals(samplePlaintext)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('encrypts SMTP/ZIP passwords via safeStorage and strips them from exported JSON.gz snapshots', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jibam-smtp-sec-'));
    const dbPath = path.join(tmpDir, 'jibam.sqlite');
    const db = new Database(':memory:');
    try {
      initSchema(db);
      seedDefaults(db);
      const ledger = new LedgerRepository(db);
      const svc = new SecurityService(tmpDir, dbPath, createMockSafeStorage());

      const plainSmtp = JSON.stringify({
        host: 'smtp.example.com',
        port: 587,
        secure: false,
        email: 'user@example.com',
        appPassword: 'super-secret-app-password',
        targetEmail: 'backup@example.com',
        encryptZip: true,
        zipPassword: 'super-secret-zip-password',
      });

      const encryptedSmtp = svc.encryptSmtpJson(plainSmtp);
      expect(encryptedSmtp).toContain('enc:v1:');
      expect(encryptedSmtp).not.toContain('super-secret-app-password');
      expect(encryptedSmtp).not.toContain('super-secret-zip-password');

      const decryptedSmtp = JSON.parse(svc.decryptSmtpJson(encryptedSmtp));
      expect(decryptedSmtp.appPassword).toBe('super-secret-app-password');
      expect(decryptedSmtp.zipPassword).toBe('super-secret-zip-password');

      // Store in DB and export JSON.gz snapshot — passwords must be stripped!
      ledger.updateSettings({ smtp_config_json: encryptedSmtp });
      const backup = new BackupService(ledger, dbPath, path.join(tmpDir, 'backups'));
      const gzPath = path.join(tmpDir, 'snapshot.json.gz');
      backup.exportJsonGz(gzPath);

      const exported = JSON.parse(zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf-8'));
      const exportedSmtp = JSON.parse(exported.settings[0].smtp_config_json);
      expect(exportedSmtp.appPassword).toBe('');
      expect(exportedSmtp.zipPassword).toBe('');
      expect(exportedSmtp.host).toBe('smtp.example.com');
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});
