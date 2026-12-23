import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { initSchema } from '../src/main/db/schema';
import { seedDefaults } from '../src/main/db/seed';
import { LedgerRepository } from '../src/main/db/ledger';
import { BackupService } from '../src/main/services/backup';
import {
  decryptBackupBuffer,
  encryptBackupBuffer,
  GoogleDriveBackupService,
} from '../src/main/services/googleDrive';
import type { SafeStorageLike } from '../src/main/services/security';

function makeMockSafeStorage(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`MOCK:${plain}`, 'utf-8'),
    decryptString: (buf) => buf.toString('utf-8').replace(/^MOCK:/, ''),
  };
}

describe('GoogleDriveBackupService & AES-256-GCM Backup Encryption', () => {
  it('encrypts and decrypts arbitrary buffers with JIBAMGD1 header', () => {
    const plain = Buffer.from('{"hello":"jibam","amount":42.5}', 'utf-8');
    const encrypted = encryptBackupBuffer(plain, 'strong-pass-123');
    expect(encrypted.subarray(0, 8).toString('ascii')).toBe('JIBAMGD1');
    expect(encrypted.equals(plain)).toBe(false);

    const decrypted = decryptBackupBuffer(encrypted, 'strong-pass-123');
    expect(decrypted.toString('utf-8')).toBe(plain.toString('utf-8'));
  });

  it('rejects wrong passphrase, tampered ciphertext, and invalid headers', () => {
    const plain = Buffer.from('sensitive ledger bytes', 'utf-8');
    const encrypted = encryptBackupBuffer(plain, 'correct-pass');

    expect(() => decryptBackupBuffer(encrypted, 'wrong-pass')).toThrow(/wrong passphrase/i);
    expect(() => decryptBackupBuffer(Buffer.from('short'), 'correct-pass')).toThrow(/too short/i);

    const badMagic = Buffer.from(encrypted);
    badMagic[0] = 0x58; // 'X'
    expect(() => decryptBackupBuffer(badMagic, 'correct-pass')).toThrow(/unrecognized format/i);

    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => decryptBackupBuffer(tampered, 'correct-pass')).toThrow(/wrong passphrase|corrupted/i);
  });

  it('roundtrips a full SQLite ledger snapshot through encrypted Drive envelope', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jibam-gd-test-'));
    const dbPath = path.join(tmpDir, 'jibam.sqlite');
    const backupsDir = path.join(tmpDir, 'backups');
    const db = new Database(dbPath);
    try {
      initSchema(db);
      seedDefaults(db);
      const ledger = new LedgerRepository(db);
      const wallet = ledger.listWalletsWithBalances()[0];
      ledger.createTransaction({
        tx_date: '2026-12-20',
        tx_type: 'EXPENSE',
        source_wallet_id: wallet.id,
        original_amount: 125.75,
        original_currency: wallet.base_currency,
        base_amount: 125.75,
        fx_rate_used: 1,
        fx_source: 'MANUAL',
        notes: 'Encrypted Drive Backup Test',
      });

      const backupService = new BackupService(ledger, dbPath, backupsDir);
      const gzBuffer = backupService.buildSnapshotJsonGzBuffer();
      const encrypted = encryptBackupBuffer(gzBuffer, 'drive-pass-999');

      // Reset ledger and restore from decrypted buffer
      ledger.resetLedger();
      expect(ledger.listTransactions().length).toBe(0);

      const decryptedGz = decryptBackupBuffer(encrypted, 'drive-pass-999');
      const restored = await backupService.restoreFromJsonBuffer(decryptedGz);
      expect(restored.transactions).toBe(1);
      expect(ledger.listTransactions()[0].notes).toBe('Encrypted Drive Backup Test');
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('protects client secret and backup passphrase in google-drive.json via safeStorage', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jibam-gd-cfg-'));
    const dbPath = path.join(tmpDir, 'jibam.sqlite');
    const db = new Database(dbPath);
    try {
      initSchema(db);
      seedDefaults(db);
      const ledger = new LedgerRepository(db);
      const backupService = new BackupService(ledger, dbPath, path.join(tmpDir, 'backups'));
      const gd = new GoogleDriveBackupService(
        tmpDir,
        backupService,
        makeMockSafeStorage(),
        async () => {}
      );

      const status = gd.updateConfig({
        clientId: '12345.apps.googleusercontent.com',
        clientSecret: 'my-secret-value',
        backupPassphrase: 'my-drive-passphrase',
        autoBackupEnabled: true,
        autoBackupSchedule: 'WEEKLY',
        keepLatestCount: 5,
      });

      expect(status.configured).toBe(true);
      expect(status.hasClientSecret).toBe(true);
      expect(status.hasBackupPassphrase).toBe(true);
      expect(status.autoBackupEnabled).toBe(true);
      expect(status.autoBackupSchedule).toBe('WEEKLY');
      expect(status.keepLatestCount).toBe(5);

      const rawFile = fs.readFileSync(path.join(tmpDir, 'google-drive.json'), 'utf-8');
      expect(rawFile).not.toContain('my-secret-value');
      expect(rawFile).not.toContain('my-drive-passphrase');
      expect(rawFile).toContain('enc:v1:');
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
