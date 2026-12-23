import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cron, { type ScheduledTask } from 'node-cron';
import type {
  BackupSchedule,
  GoogleDriveBackupFile,
  GoogleDriveConfigPatch,
  GoogleDriveStatus,
  SnapshotRestoreResult,
  TaskProgress,
} from '../../shared/types';
import type { BackupService } from './backup';
import type { SafeStorageLike } from './security';

const DRIVE_MAGIC = Buffer.from('JIBAMGD1', 'ascii'); // 8 bytes
const DRIVE_SALT_LEN = 16;
const DRIVE_IV_LEN = 12;
const DRIVE_TAG_LEN = 16;
const DRIVE_HEADER_LEN = DRIVE_MAGIC.length + DRIVE_SALT_LEN + DRIVE_IV_LEN + DRIVE_TAG_LEN;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const ENC_PREFIX = 'enc:v1:';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GOOGLE_DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const GOOGLE_DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

const SCHEDULE_TO_CRON: Record<Exclude<BackupSchedule, 'NONE'>, string> = {
  DAILY: '0 3 * * *', // 03:00 every day
  WEEKLY: '0 3 * * 0', // 03:00 every Sunday
  MONTHLY: '0 3 1 * *', // 03:00 on the 1st of each month
};

interface StoredGoogleDriveConfig {
  version: 1;
  clientId: string;
  clientSecret?: string;
  refreshToken?: string;
  email: string | null;
  backupPassphrase?: string;
  autoBackupEnabled: boolean;
  autoBackupSchedule: BackupSchedule;
  keepLatestCount: number;
  lastBackupAt: string | null;
  lastBackupError: string | null;
}

export function encryptBackupBuffer(plain: Buffer, passphrase: string): Buffer {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('Backup encryption passphrase must be at least 4 characters.');
  }
  const salt = crypto.randomBytes(DRIVE_SALT_LEN);
  const iv = crypto.randomBytes(DRIVE_IV_LEN);
  const key = crypto.scryptSync(passphrase, salt, 32, SCRYPT_PARAMS);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([DRIVE_MAGIC, salt, iv, tag, ciphertext]);
}

export function decryptBackupBuffer(encrypted: Buffer, passphrase: string): Buffer {
  if (!passphrase) {
    throw new Error('Backup encryption passphrase is required to decrypt this backup.');
  }
  if (encrypted.length < DRIVE_HEADER_LEN) {
    throw new Error('Invalid encrypted backup file: file is too short.');
  }
  const magic = encrypted.subarray(0, DRIVE_MAGIC.length);
  if (!magic.equals(DRIVE_MAGIC)) {
    throw new Error('Invalid encrypted backup file: unrecognized format header.');
  }
  const saltStart = DRIVE_MAGIC.length;
  const ivStart = saltStart + DRIVE_SALT_LEN;
  const tagStart = ivStart + DRIVE_IV_LEN;
  const ctStart = tagStart + DRIVE_TAG_LEN;

  const salt = encrypted.subarray(saltStart, ivStart);
  const iv = encrypted.subarray(ivStart, tagStart);
  const tag = encrypted.subarray(tagStart, ctStart);
  const ciphertext = encrypted.subarray(ctStart);

  const key = crypto.scryptSync(passphrase, salt, 32, SCRYPT_PARAMS);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('Failed to decrypt backup: wrong passphrase or corrupted file.');
  }
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export class GoogleDriveBackupService {
  private readonly configPath: string;
  private config: StoredGoogleDriveConfig;
  private accessToken: string | null = null;
  private accessTokenExpiresAt = 0;
  private task: ScheduledTask | null = null;

  constructor(
    userDataDir: string,
    private readonly backupService: BackupService,
    private readonly safeStorage: SafeStorageLike,
    private readonly openExternal: (url: string) => Promise<void>
  ) {
    this.configPath = path.join(userDataDir, 'google-drive.json');
    this.config = this.loadConfig();
  }

  private defaultConfig(): StoredGoogleDriveConfig {
    return {
      version: 1,
      clientId: '',
      email: null,
      autoBackupEnabled: false,
      autoBackupSchedule: 'DAILY',
      keepLatestCount: 10,
      lastBackupAt: null,
      lastBackupError: null,
    };
  }

  private loadConfig(): StoredGoogleDriveConfig {
    if (!fs.existsSync(this.configPath)) return this.defaultConfig();
    try {
      const raw = JSON.parse(
        fs.readFileSync(this.configPath, 'utf-8')
      ) as Partial<StoredGoogleDriveConfig>;
      return {
        ...this.defaultConfig(),
        ...raw,
        keepLatestCount:
          typeof raw.keepLatestCount === 'number' && raw.keepLatestCount >= 1
            ? Math.min(100, Math.floor(raw.keepLatestCount))
            : 10,
      };
    } catch {
      return this.defaultConfig();
    }
  }

  private saveConfig(): void {
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    });
  }

  private protectSecret(plain: string): string {
    if (!plain) return '';
    try {
      if (this.safeStorage.isEncryptionAvailable()) {
        return ENC_PREFIX + this.safeStorage.encryptString(plain).toString('base64');
      }
    } catch {
      // fall back to raw if OS keychain is unavailable
    }
    return plain;
  }

  private unprotectSecret(stored?: string): string {
    if (!stored) return '';
    if (!stored.startsWith(ENC_PREFIX)) return stored;
    try {
      if (this.safeStorage.isEncryptionAvailable()) {
        const buf = Buffer.from(stored.slice(ENC_PREFIX.length), 'base64');
        return this.safeStorage.decryptString(buf);
      }
    } catch {
      return '';
    }
    return '';
  }

  getStatus(): GoogleDriveStatus {
    return {
      configured: Boolean(this.config.clientId.trim()),
      connected: Boolean(this.config.refreshToken),
      email: this.config.email,
      clientId: this.config.clientId,
      hasClientSecret: Boolean(this.config.clientSecret),
      autoBackupEnabled: this.config.autoBackupEnabled,
      autoBackupSchedule: this.config.autoBackupSchedule,
      hasBackupPassphrase: Boolean(this.config.backupPassphrase),
      keepLatestCount: this.config.keepLatestCount,
      lastBackupAt: this.config.lastBackupAt,
      lastBackupError: this.config.lastBackupError,
    };
  }

  updateConfig(patch: GoogleDriveConfigPatch): GoogleDriveStatus {
    if (patch.clientId !== undefined) {
      this.config.clientId = patch.clientId.trim();
    }
    if (patch.clientSecret !== undefined) {
      this.config.clientSecret = patch.clientSecret.trim()
        ? this.protectSecret(patch.clientSecret.trim())
        : undefined;
    }
    if (patch.backupPassphrase !== undefined) {
      this.config.backupPassphrase = patch.backupPassphrase
        ? this.protectSecret(patch.backupPassphrase)
        : undefined;
    }
    if (patch.autoBackupEnabled !== undefined) {
      this.config.autoBackupEnabled = Boolean(patch.autoBackupEnabled);
    }
    if (patch.autoBackupSchedule !== undefined) {
      this.config.autoBackupSchedule = patch.autoBackupSchedule;
    }
    if (patch.keepLatestCount !== undefined) {
      this.config.keepLatestCount = Math.max(1, Math.min(100, Math.floor(patch.keepLatestCount)));
    }
    this.saveConfig();
    this.reloadSchedule();
    return this.getStatus();
  }

  reloadSchedule(): void {
    this.stop();
    if (!this.config.autoBackupEnabled) return;
    if (!this.config.refreshToken || !this.config.backupPassphrase) return;
    if (this.config.autoBackupSchedule === 'NONE') return;

    const expr = SCHEDULE_TO_CRON[this.config.autoBackupSchedule];
    if (!expr) return;

    this.task = cron.schedule(expr, () => {
      void this.backupNow().catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.config.lastBackupError = msg;
        this.saveConfig();
        console.error('[GoogleDriveBackupService] Scheduled backup failed:', err);
      });
    });
  }

  stop(): void {
    if (this.task) {
      this.task.stop();
      this.task = null;
    }
  }

  async connect(): Promise<GoogleDriveStatus> {
    const clientId = this.config.clientId.trim();
    if (!clientId) {
      throw new Error('Please enter your Google OAuth Desktop Client ID first.');
    }
    const clientSecret = this.unprotectSecret(this.config.clientSecret);
    const codeVerifier = base64Url(crypto.randomBytes(32));
    const codeChallenge = base64Url(
      crypto.createHash('sha256').update(codeVerifier).digest()
    );
    const expectedState = base64Url(crypto.randomBytes(16));

    const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>(
      (resolve, reject) => {
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          server.close();
          fn();
        };

        const server = http.createServer((req, res) => {
          const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
          const errParam = reqUrl.searchParams.get('error');
          const stateParam = reqUrl.searchParams.get('state');
          const codeParam = reqUrl.searchParams.get('code');

          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          if (errParam) {
            res.end(
              '<html><body style="font-family:sans-serif;text-align:center;padding:48px"><h2>Sign-in cancelled</h2><p>You can close this browser tab.</p></body></html>'
            );
            finish(() => reject(new Error(`Google sign-in error: ${errParam}`)));
            return;
          }
          if (!codeParam || stateParam !== expectedState) {
            res.end(
              '<html><body style="font-family:sans-serif;text-align:center;padding:48px"><h2>Invalid sign-in response</h2><p>You can close this browser tab and try again.</p></body></html>'
            );
            finish(() => reject(new Error('Invalid OAuth callback state or missing code.')));
            return;
          }

          res.end(
            '<html><body style="font-family:sans-serif;text-align:center;padding:48px"><h2>Connected to Jibam!</h2><p>You can close this browser tab and return to the app.</p></body></html>'
          );
          const addr = server.address();
          const port = typeof addr === 'object' && addr ? addr.port : 0;
          finish(() => resolve({ code: codeParam, redirectUri: `http://127.0.0.1:${port}` }));
        });

        const timer = setTimeout(() => {
          finish(() => reject(new Error('Google sign-in timed out after 3 minutes.')));
        }, 180_000);

        server.on('error', (err) => {
          finish(() => reject(err));
        });

        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (!addr || typeof addr !== 'object') {
            finish(() => reject(new Error('Failed to start local OAuth callback server.')));
            return;
          }
          const localRedirect = `http://127.0.0.1:${addr.port}`;
          const params = new URLSearchParams({
            client_id: clientId,
            redirect_uri: localRedirect,
            response_type: 'code',
            scope: GOOGLE_SCOPES,
            access_type: 'offline',
            prompt: 'consent',
            state: expectedState,
            code_challenge: codeChallenge,
            code_challenge_method: 'S256',
          });
          const authUrl = `${GOOGLE_AUTH_URL}?${params.toString()}`;
          void this.openExternal(authUrl).catch((err) => finish(() => reject(err)));
        });
      }
    );

    const tokenBody = new URLSearchParams({
      client_id: clientId,
      code,
      code_verifier: codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });
    if (clientSecret) {
      tokenBody.set('client_secret', clientSecret);
    }

    const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenBody.toString(),
    });
    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new Error(
        tokenJson.error_description || tokenJson.error || 'Failed to exchange Google OAuth code.'
      );
    }

    this.accessToken = tokenJson.access_token;
    this.accessTokenExpiresAt = Date.now() + (tokenJson.expires_in ?? 3600) * 1000 - 60_000;
    if (tokenJson.refresh_token) {
      this.config.refreshToken = this.protectSecret(tokenJson.refresh_token);
    }

    // Fetch user email for display
    try {
      const userRes = await fetch(GOOGLE_USERINFO_URL, {
        headers: { Authorization: `Bearer ${this.accessToken}` },
      });
      if (userRes.ok) {
        const user = (await userRes.json()) as { email?: string };
        this.config.email = user.email ?? null;
      }
    } catch {
      // non-fatal
    }

    this.config.lastBackupError = null;
    this.saveConfig();
    this.reloadSchedule();
    return this.getStatus();
  }

  disconnect(): GoogleDriveStatus {
    this.stop();
    this.accessToken = null;
    this.accessTokenExpiresAt = 0;
    this.config.refreshToken = undefined;
    this.config.email = null;
    this.config.lastBackupError = null;
    this.saveConfig();
    return this.getStatus();
  }

  private async ensureAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.accessTokenExpiresAt) {
      return this.accessToken;
    }
    const refreshToken = this.unprotectSecret(this.config.refreshToken);
    if (!refreshToken) {
      throw new Error('Google Drive is not connected. Please sign in first.');
    }
    const clientId = this.config.clientId.trim();
    if (!clientId) {
      throw new Error('Google OAuth Client ID is missing.');
    }
    const clientSecret = this.unprotectSecret(this.config.clientSecret);
    const body = new URLSearchParams({
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    if (clientSecret) {
      body.set('client_secret', clientSecret);
    }
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !data.access_token) {
      throw new Error(
        data.error_description || data.error || 'Failed to refresh Google access token.'
      );
    }
    this.accessToken = data.access_token;
    this.accessTokenExpiresAt = Date.now() + (data.expires_in ?? 3600) * 1000 - 60_000;
    return this.accessToken;
  }

  async listBackups(): Promise<GoogleDriveBackupFile[]> {
    const token = await this.ensureAccessToken();
    const params = new URLSearchParams({
      spaces: 'appDataFolder',
      q: "trashed = false and name contains 'jibam-backup-'",
      fields: 'files(id,name,createdTime,size)',
      orderBy: 'createdTime desc',
      pageSize: '50',
    });
    const res = await fetch(`${GOOGLE_DRIVE_FILES_URL}?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Google Drive list failed (${res.status}): ${txt}`);
    }
    const data = (await res.json()) as {
      files?: Array<{ id: string; name: string; createdTime?: string; size?: string }>;
    };
    return (data.files ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      createdTime: f.createdTime ?? new Date().toISOString(),
      size: Number(f.size ?? 0),
    }));
  }

  async backupNow(): Promise<{ ok: boolean; file: GoogleDriveBackupFile }> {
    const passphrase = this.unprotectSecret(this.config.backupPassphrase);
    if (!passphrase) {
      throw new Error('Please set a backup encryption passphrase before uploading to Google Drive.');
    }
    const token = await this.ensureAccessToken();
    const gzBuffer = this.backupService.buildSnapshotJsonGzBuffer();
    const encrypted = encryptBackupBuffer(gzBuffer, passphrase);

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `jibam-backup-${stamp}.jibam.enc`;
    const boundary = `jibam-${crypto.randomBytes(12).toString('hex')}`;
    const metadata = JSON.stringify({
      name: fileName,
      parents: ['appDataFolder'],
      mimeType: 'application/octet-stream',
    });

    const preamble = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
        `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
      'utf-8'
    );
    const epilogue = Buffer.from(`\r\n--${boundary}--`, 'utf-8');
    const body = Buffer.concat([preamble, encrypted, epilogue]);

    const res = await fetch(`${GOOGLE_DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,name,createdTime,size`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });
    if (!res.ok) {
      const txt = await res.text();
      const msg = `Google Drive upload failed (${res.status}): ${txt}`;
      this.config.lastBackupError = msg;
      this.saveConfig();
      throw new Error(msg);
    }

    const uploaded = (await res.json()) as {
      id: string;
      name: string;
      createdTime?: string;
      size?: string;
    };
    const file: GoogleDriveBackupFile = {
      id: uploaded.id,
      name: uploaded.name,
      createdTime: uploaded.createdTime ?? new Date().toISOString(),
      size: Number(uploaded.size ?? encrypted.length),
    };

    this.config.lastBackupAt = new Date().toISOString();
    this.config.lastBackupError = null;
    this.saveConfig();

    // Prune older backups beyond keepLatestCount (best effort)
    try {
      const all = await this.listBackups();
      const toDelete = all.slice(this.config.keepLatestCount);
      for (const old of toDelete) {
        await this.deleteBackup(old.id);
      }
    } catch {
      // non-fatal pruning failure
    }

    return { ok: true, file };
  }

  async restoreBackup(
    fileId: string,
    passphraseOverride?: string,
    onProgress?: (progress: TaskProgress) => void
  ): Promise<SnapshotRestoreResult> {
    const passphrase =
      passphraseOverride?.trim() || this.unprotectSecret(this.config.backupPassphrase);
    if (!passphrase) {
      throw new Error('Please enter the backup encryption passphrase to restore.');
    }
    const token = await this.ensureAccessToken();
    const res = await fetch(`${GOOGLE_DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Google Drive download failed (${res.status}): ${txt}`);
    }
    const arrayBuf = await res.arrayBuffer();
    const encrypted = Buffer.from(arrayBuf);
    const decryptedGz = decryptBackupBuffer(encrypted, passphrase);
    return this.backupService.restoreFromJsonBuffer(decryptedGz, onProgress);
  }

  async deleteBackup(fileId: string): Promise<void> {
    const token = await this.ensureAccessToken();
    const res = await fetch(`${GOOGLE_DRIVE_FILES_URL}/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok && res.status !== 404) {
      const txt = await res.text();
      throw new Error(`Google Drive delete failed (${res.status}): ${txt}`);
    }
  }
}
