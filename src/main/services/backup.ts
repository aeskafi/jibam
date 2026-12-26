import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import Database from 'better-sqlite3';
import * as XLSX from 'xlsx';
import archiver from 'archiver';
// @ts-expect-error archiver-zip-encrypted has no bundled d.ts
import archiverZipEncrypted from 'archiver-zip-encrypted';
import type { LedgerRepository } from '../db/ledger';
import { isJibamSnapshotJson } from '../../shared/etl';
import type { JibamSnapshotPayload, SnapshotRestoreResult, TaskProgress } from '../../shared/types';

let zipFormatRegistered = false;
function ensureZipEncryptedFormat(): void {
  if (!zipFormatRegistered) {
    archiver.registerFormat('zip-encrypted', archiverZipEncrypted);
    zipFormatRegistered = true;
  }
}

export class BackupService {
  constructor(
    private readonly ledger: LedgerRepository,
    private readonly dbPath: string,
    private readonly backupsDir: string
  ) {
    fs.mkdirSync(this.backupsDir, { recursive: true });
  }

  async exportSqlite(destPath: string): Promise<string> {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    await this.ledger.db.backup(destPath);
    return destPath;
  }

  buildSnapshotJsonGzBuffer(): Buffer {
    const db = this.ledger.db;
    const rawSettings = db.prepare('SELECT * FROM settings').all() as Array<Record<string, unknown>>;
    const sanitizedSettings = rawSettings.map((row) => {
      if (typeof row.smtp_config_json === 'string' && row.smtp_config_json) {
        try {
          const cfg = JSON.parse(row.smtp_config_json) as Record<string, unknown>;
          // Never leak SMTP appPassword or zipPassword in exported JSON snapshots
          if ('appPassword' in cfg) cfg.appPassword = '';
          if ('zipPassword' in cfg) cfg.zipPassword = '';
          return { ...row, smtp_config_json: JSON.stringify(cfg) };
        } catch {
          return row;
        }
      }
      return row;
    });
    const snapshot = {
      exported_at: new Date().toISOString(),
      version: 1,
      settings: sanitizedSettings,
      wallets: db.prepare('SELECT * FROM wallets').all(),
      categories: db.prepare('SELECT * FROM categories').all(),
      entities: db.prepare('SELECT * FROM entities').all(),
      transactions: db.prepare('SELECT * FROM transactions').all(),
      transaction_splits: db.prepare('SELECT * FROM transaction_splits').all(),
      fx_rates_cache: db.prepare('SELECT * FROM fx_rates_cache').all(),
      recurring_subscriptions: db.prepare('SELECT * FROM recurring_subscriptions').all(),
    };
    return zlib.gzipSync(Buffer.from(JSON.stringify(snapshot, null, 2), 'utf-8'));
  }

  exportJsonGz(destPath: string): string {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const gz = this.buildSnapshotJsonGzBuffer();
    fs.writeFileSync(destPath, gz);
    return destPath;
  }

  exportXlsx(destPath: string): string {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const db = this.ledger.db;
    const wb = XLSX.utils.book_new();

    const txs = db
      .prepare(
        `SELECT
          t.id, t.tx_date, t.tx_type,
          sw.name as source_wallet,
          tw.name as target_wallet,
          e.name as entity,
          c.name_en as category,
          t.original_amount, t.original_currency,
          t.target_amount, t.target_currency,
          t.base_amount, t.fx_rate_used, t.fx_source,
          sp.name as split_person, t.split_amount, t.settlement_status, t.notes
        FROM transactions t
        LEFT JOIN wallets sw ON sw.id = t.source_wallet_id
        LEFT JOIN wallets tw ON tw.id = t.target_wallet_id
        LEFT JOIN entities e ON e.id = t.entity_id
        LEFT JOIN categories c ON c.id = t.category_id
        LEFT JOIN entities sp ON sp.id = t.split_person_id
        ORDER BY t.tx_date DESC, t.id DESC`
      )
      .all();

    const wallets = this.ledger.listWalletsWithBalances(true).map((w) => ({
      ...w,
      sub_balances: w.sub_balances ? JSON.stringify(w.sub_balances) : '',
    }));

    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(txs), 'Transactions');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(wallets), 'Wallets');
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(this.ledger.listEntities()),
      'Entities'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(this.ledger.listCategories()),
      'Categories'
    );

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    fs.writeFileSync(destPath, buf);
    return destPath;
  }

  async createArchiveForEmail(encryptZip: boolean, zipPassword?: string): Promise<string> {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const tempSqlite = path.join(this.backupsDir, `jibam-${stamp}.sqlite`);
    await this.exportSqlite(tempSqlite);

    if (!encryptZip || !zipPassword) {
      return tempSqlite;
    }

    ensureZipEncryptedFormat();
    const zipPath = path.join(this.backupsDir, `jibam-${stamp}.zip`);
    await new Promise<void>((resolve, reject) => {
      const output = fs.createWriteStream(zipPath);
      const archive = archiver.create('zip-encrypted', {
        zlib: { level: 9 },
        encryptionMethod: 'aes256',
        password: zipPassword,
      } as archiver.ArchiverOptions);

      output.on('close', () => resolve());
      archive.on('error', (err) => reject(err));
      archive.pipe(output);
      archive.file(tempSqlite, { name: `jibam-${stamp}.sqlite` });
      archive.finalize();
    });

    try {
      fs.unlinkSync(tempSqlite);
    } catch {
      // ignore cleanup error
    }
    return zipPath;
  }

  async restoreFromSqlite(sourcePath: string): Promise<{ preRestoreSnapshot: string }> {
    // 1. Validate source is a readable SQLite DB with transactions table
    const probe = new Database(sourcePath, { readonly: true });
    try {
      const row = probe
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'")
        .get();
      if (!row) {
        throw new Error('Invalid Jibam backup file: missing transactions table.');
      }
    } finally {
      probe.close();
    }

    // 2. Create automatic pre-restore snapshot
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const preRestoreSnapshot = path.join(this.backupsDir, `pre-restore-${stamp}.sqlite`);
    await this.ledger.db.backup(preRestoreSnapshot);

    // 3. Copy source into active dbPath via SQLite backup API
    const srcDb = new Database(sourcePath, { readonly: true });
    try {
      await srcDb.backup(this.dbPath);
    } finally {
      srcDb.close();
    }

    return { preRestoreSnapshot };
  }

  async restoreFromJsonPayload(
    snapshot: JibamSnapshotPayload,
    onProgress?: (progress: TaskProgress) => void
  ): Promise<SnapshotRestoreResult> {
    if (!isJibamSnapshotJson(snapshot)) {
      throw new Error('Invalid Jibam JSON snapshot: missing wallets or transactions.');
    }

    // 1. Create automatic pre-restore safety snapshot
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const preRestoreSnapshot = path.join(this.backupsDir, `pre-restore-${stamp}.sqlite`);
    await this.ledger.db.backup(preRestoreSnapshot);

    // 2. Restore atomically inside SQLite
    const result = this.ledger.restoreSnapshot(snapshot, onProgress);
    return { ...result, preRestoreSnapshot };
  }

  async restoreFromJsonBuffer(
    rawBuf: Buffer,
    onProgress?: (progress: TaskProgress) => void
  ): Promise<SnapshotRestoreResult> {
    const hasGzipHeader = rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b;
    const jsonText = hasGzipHeader
      ? zlib.gunzipSync(rawBuf).toString('utf-8')
      : rawBuf.toString('utf-8');

    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      throw new Error('Invalid JSON file: could not parse snapshot content.');
    }

    if (!isJibamSnapshotJson(parsed)) {
      throw new Error(
        'This file is not a Jibam database snapshot. Use the Import Wizard for flat JSON seed files.'
      );
    }

    return this.restoreFromJsonPayload(parsed, onProgress);
  }

  async restoreFromJsonSnapshot(
    sourcePath: string,
    onProgress?: (progress: TaskProgress) => void
  ): Promise<SnapshotRestoreResult> {
    const rawBuf = fs.readFileSync(sourcePath);
    return this.restoreFromJsonBuffer(rawBuf, onProgress);
  }
}
