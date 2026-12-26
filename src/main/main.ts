import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  powerMonitor,
  safeStorage,
  shell,
  systemPreferences,
} from 'electron';
import Database from 'better-sqlite3';
import { initSchema } from './db/schema';
import { seedDefaults } from './db/seed';
import { LedgerRepository } from './db/ledger';
import { FxService } from './services/fx';
import { BackupService } from './services/backup';
import { EmailBackupScheduler } from './services/emailScheduler';
import { GoogleDriveBackupService } from './services/googleDrive';
import { ReportService } from './services/reports';
import { createOsBiometricAdapter } from './services/biometrics';
import { SecurityService } from './services/security';
import type {
  AppSettings,
  Category,
  CategoryPatch,
  DashboardFilter,
  Entity,
  GoogleDriveConfigPatch,
  ImportCommitPayload,
  JibamSnapshotPayload,
  LockMethod,
  RecurringSubscription,
  ReportExportOptions,
  ReportFilter,
  SecurityPolicyPatch,
  TransactionFilter,
  TransactionInput,
  Wallet,
} from '../shared/types';

let mainWindow: BrowserWindow | null = null;
let db: Database.Database | null = null;
let ledger: LedgerRepository | null = null;
let fxService: FxService | null = null;
let backupService: BackupService | null = null;
let emailScheduler: EmailBackupScheduler | null = null;
let googleDriveService: GoogleDriveBackupService | null = null;
let reportService: ReportService | null = null;
let securityService: SecurityService;

async function renderHtmlToPdf(
  html: string,
  options: { landscape: boolean; destPath: string }
): Promise<void> {
  const tmpFile = path.join(
    os.tmpdir(),
    `jibam-report-${Date.now()}-${Math.random().toString(36).slice(2)}.html`
  );
  fs.writeFileSync(tmpFile, html, 'utf-8');
  const pdfWin = new BrowserWindow({
    show: false,
    width: options.landscape ? 1123 : 794,
    height: options.landscape ? 794 : 1123,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  try {
    await pdfWin.loadFile(tmpFile);
    await pdfWin.webContents.executeJavaScript(
      'document.fonts ? document.fonts.ready.then(() => true) : true'
    );
    const pdfBuffer = await pdfWin.webContents.printToPDF({
      printBackground: true,
      landscape: options.landscape,
      pageSize: 'A4',
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="font-size:8px;color:#64748b;width:100%;text-align:center;padding:0 12mm;">Jibam Financial Report &nbsp;•&nbsp; Page <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      margins: { top: 0.45, bottom: 0.55, left: 0.35, right: 0.35 },
    });
    fs.writeFileSync(options.destPath, pdfBuffer);
  } finally {
    if (!pdfWin.isDestroyed()) {
      pdfWin.destroy();
    }
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore temp cleanup failure
    }
  }
}

function closeDatabaseServices(): void {
  emailScheduler?.stop();
  emailScheduler = null;
  googleDriveService?.stop();
  googleDriveService = null;
  if (db) {
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      // ignore checkpoint error if already closed
    }
    try {
      db.close();
    } catch {
      // ignore close error
    }
    db = null;
  }
  ledger = null;
  fxService = null;
  backupService = null;
  reportService = null;
}

function openDatabaseServices(): void {
  if (db && ledger) return;
  const userData = app.getPath('userData');
  const dbPath = path.join(userData, 'jibam.sqlite');
  const backupsDir = path.join(userData, 'backups');

  db = new Database(dbPath);
  initSchema(db);
  seedDefaults(db);

  ledger = new LedgerRepository(db);
  fxService = new FxService(ledger);
  backupService = new BackupService(ledger, dbPath, backupsDir);
  emailScheduler = new EmailBackupScheduler(ledger, backupService, (raw) =>
    securityService.decryptSmtpJson(raw)
  );
  googleDriveService = new GoogleDriveBackupService(
    userData,
    backupService,
    safeStorage,
    (url) => shell.openExternal(url)
  );
  reportService = new ReportService(ledger, renderHtmlToPdf);

  // Sync display prefs into security.json so Lock Screen matches language & theme before unlock
  const s = ledger.getSettings();
  securityService.syncDisplayPrefs(s.ui_language, s.theme ?? 'SYSTEM');

  ledger.processDueRecurring();
  emailScheduler.reloadSchedule();
  googleDriveService.reloadSchedule();
}

function initSecurityAndDatabase(): void {
  const userData = app.getPath('userData');
  const dbPath = path.join(userData, 'jibam.sqlite');
  const biometrics = createOsBiometricAdapter(systemPreferences);

  securityService = new SecurityService(userData, dbPath, safeStorage, biometrics, {
    onBeforeEncryptVault: () => {
      closeDatabaseServices();
    },
    onAfterDecryptVault: () => {
      openDatabaseServices();
    },
    onLockStateChanged: (locked) => {
      mainWindow?.webContents.send('security:lockChanged', locked);
    },
  });

  if (!securityService.shouldDelayDatabaseOpen()) {
    openDatabaseServices();
  }
}

function requireLedger(): LedgerRepository {
  if (securityService.isLocked()) {
    throw new Error('APP_LOCKED');
  }
  if (!ledger) {
    openDatabaseServices();
  }
  if (!ledger) {
    throw new Error('Ledger database is unavailable.');
  }
  return ledger;
}

function registerIpc(): void {
  // --- Security & App Lock IPC (accessible while locked for status/unlock) ---
  ipcMain.handle('security:getStatus', () => securityService.getStatus());
  ipcMain.handle('security:setPin', (_e, pin: string) => securityService.setPin(pin));
  ipcMain.handle('security:removePin', () => securityService.removePin());
  ipcMain.handle('security:setPattern', (_e, pattern: number[]) =>
    securityService.setPattern(pattern)
  );
  ipcMain.handle('security:removePattern', () => securityService.removePattern());
  ipcMain.handle('security:setPassword', (_e, password: string) =>
    securityService.setPassword(password)
  );
  ipcMain.handle('security:removePassword', () => securityService.removePassword());
  ipcMain.handle('security:updatePolicy', (_e, patch: SecurityPolicyPatch) =>
    securityService.updatePolicy(patch)
  );
  ipcMain.handle(
    'security:setVaultEncrypted',
    (_e, enabled: boolean, verify?: { method: LockMethod; value: string }) =>
      securityService.setVaultEncrypted(enabled, verify)
  );
  ipcMain.handle('security:disableLock', () => securityService.disableLock());
  ipcMain.handle('security:lockNow', () => securityService.lockNow());
  ipcMain.handle('security:unlock', async (_e, method: LockMethod, value: string) => {
    const res = await securityService.unlock(method, value);
    if (res.ok && !ledger) {
      openDatabaseServices();
    }
    return res;
  });
  ipcMain.handle('security:unlockBiometric', async () => {
    const res = await securityService.unlockBiometric();
    if (res.ok && !ledger) {
      openDatabaseServices();
    }
    return res;
  });
  ipcMain.handle('security:testBiometric', () => securityService.testBiometric());
  ipcMain.handle('security:notifyActivity', () => {
    securityService.notifyActivity();
  });

  // Helper that gates all ledger/data IPC channels while the app is locked
  const handleUnlocked = <Args extends unknown[], R>(
    channel: string,
    fn: (repo: LedgerRepository, ...args: Args) => R
  ) => {
    ipcMain.handle(channel, (_e, ...args) => {
      const repo = requireLedger();
      securityService.notifyActivity();
      return fn(repo, ...(args as Args));
    });
  };

  handleUnlocked('settings:get', (repo) => {
    const raw = repo.getSettings();
    return {
      ...raw,
      smtp_config_json: securityService.decryptSmtpJson(raw.smtp_config_json),
    };
  });
  handleUnlocked('settings:update', (repo, patch: Partial<Omit<AppSettings, 'id'>>) => {
    const nextPatch = { ...patch };
    if (nextPatch.smtp_config_json !== undefined) {
      nextPatch.smtp_config_json = securityService.encryptSmtpJson(nextPatch.smtp_config_json);
    }
    const updated = repo.updateSettings(nextPatch);
    securityService.syncDisplayPrefs(updated.ui_language, updated.theme ?? 'SYSTEM');
    emailScheduler?.reloadSchedule();
    return {
      ...updated,
      smtp_config_json: securityService.decryptSmtpJson(updated.smtp_config_json),
    };
  });
  handleUnlocked('settings:resetLedger', (repo) => repo.resetLedger());

  handleUnlocked('wallets:list', (repo, includeArchived: boolean = false) =>
    repo.listWalletsWithBalances(includeArchived)
  );
  handleUnlocked('wallets:create', (repo, input: Omit<Wallet, 'id' | 'is_archived'>) =>
    repo.createWallet(input)
  );
  handleUnlocked('wallets:update', (repo, id: number, patch: Partial<Omit<Wallet, 'id'>>) =>
    repo.updateWallet(id, patch)
  );
  handleUnlocked('wallets:delete', (repo, id: number) => repo.deleteWallet(id));
  handleUnlocked('wallets:reconcile', (repo, walletId: number, actualBalance: number, notes?: string) =>
    repo.reconcileWallet(walletId, actualBalance, notes)
  );

  handleUnlocked('categories:list', (repo) => repo.listCategories());
  handleUnlocked('categories:listWithStats', (repo) => repo.listCategoriesWithStats());
  handleUnlocked('categories:create', (repo, input: Omit<Category, 'id'>) =>
    repo.createCategory(input)
  );
  handleUnlocked('categories:update', (repo, id: number, patch: CategoryPatch) =>
    repo.updateCategory(id, patch)
  );
  handleUnlocked('categories:delete', (repo, id: number, reassignToCategoryId?: number | null) =>
    repo.deleteCategory(id, reassignToCategoryId)
  );
  handleUnlocked(
    'categories:merge',
    (repo, sourceIds: number[], targetId: number, options?: { sumBudgets?: boolean }) =>
      repo.mergeCategories(sourceIds, targetId, options)
  );
  handleUnlocked('categories:detectDuplicates', (repo) => repo.detectDuplicateCategories());
  handleUnlocked('categories:updateBudget', (repo, id: number, monthlyBudget: number) =>
    repo.updateCategoryBudget(id, monthlyBudget)
  );

  handleUnlocked('entities:list', (repo) => repo.listEntities());
  handleUnlocked(
    'entities:create',
    (
      repo,
      input: {
        name: string;
        entity_type: Entity['entity_type'];
        default_category_id?: number | null;
        aliases?: string[];
      }
    ) => repo.createEntity(input)
  );
  handleUnlocked(
    'entities:update',
    (
      repo,
      id: number,
      patch: {
        name?: string;
        entity_type?: Entity['entity_type'];
        default_category_id?: number | null;
        aliases?: string[];
      }
    ) => repo.updateEntity(id, patch)
  );
  handleUnlocked('entities:merge', (repo, sourceId: number, targetId: number) =>
    repo.mergeEntities(sourceId, targetId)
  );
  handleUnlocked('entities:personBalances', (repo) => repo.getPersonBalances());
  handleUnlocked('entities:statement', (repo, entityId: number) =>
    repo.getEntityStatement(entityId)
  );
  handleUnlocked('entities:waiveDebt', (repo, personId: number, amount: number, notes?: string) =>
    repo.waivePersonDebt(personId, amount, notes)
  );
  handleUnlocked(
    'entities:reconcileBalance',
    (repo, personId: number, actualBalance: number, notes?: string) =>
      repo.reconcilePersonBalance(personId, actualBalance, notes)
  );

  handleUnlocked('transactions:list', (repo, filter?: TransactionFilter) =>
    repo.listTransactions(filter)
  );
  handleUnlocked('transactions:create', (repo, input: TransactionInput) =>
    repo.createTransaction(input)
  );
  handleUnlocked('transactions:update', (repo, id: number, input: Partial<TransactionInput>) =>
    repo.updateTransaction(id, input)
  );
  handleUnlocked('transactions:delete', (repo, id: number) => repo.deleteTransaction(id));

  handleUnlocked('dashboard:summary', (repo, filter?: DashboardFilter | string) =>
    repo.getDashboardSummary(filter)
  );

  handleUnlocked('reports:query', (repo, filter?: ReportFilter) => repo.queryReport(filter));
  handleUnlocked('reports:export', async (_repo, options: ReportExportOptions) => {
    const extMap: Record<ReportExportOptions['format'], { name: string; ext: string }> = {
      pdf: { name: 'PDF Document', ext: 'pdf' },
      xlsx: { name: 'Excel Workbook', ext: 'xlsx' },
      csv: { name: 'CSV Spreadsheet', ext: 'csv' },
      html: { name: 'HTML Report', ext: 'html' },
      json: { name: 'JSON Report', ext: 'json' },
    };
    const meta = extMap[options.format] ?? extMap.pdf;
    const slug =
      (options.title || 'jibam-report')
        .toLowerCase()
        .replace(/[^a-z0-9\u0600-\u06ff]+/gi, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'jibam-report';
    const stamp = new Date().toISOString().slice(0, 10);
    const res = await dialog.showSaveDialog({
      defaultPath: `${slug}-${stamp}.${meta.ext}`,
      filters: [{ name: meta.name, extensions: [meta.ext] }],
    });
    if (res.canceled || !res.filePath) {
      return { filePath: null, rowCount: 0 };
    }
    return reportService!.exportToFile(res.filePath, options);
  });

  handleUnlocked('fx:getRate', (_repo, from: string, to: string) => fxService!.getRate(from, to));
  handleUnlocked('fx:setManualRate', (repo, from: string, to: string, rate: number) =>
    repo.upsertFxRate(from, to, rate)
  );
  handleUnlocked('fx:listCached', (repo) => repo.listCachedFxRates());

  handleUnlocked('recurring:list', (repo) => repo.listRecurring());
  handleUnlocked('recurring:create', (repo, input: Omit<RecurringSubscription, 'id'>) =>
    repo.createRecurring(input)
  );
  handleUnlocked('recurring:delete', (repo, id: number) => repo.deleteRecurring(id));
  handleUnlocked('recurring:processDue', (repo) => repo.processDueRecurring());

  handleUnlocked('importer:commit', (repo, payload: ImportCommitPayload) => {
    const sendProgress = (p: import('../shared/types').TaskProgress) => {
      mainWindow?.webContents.send('task:progress', p);
    };
    const res = repo.commitImport(payload, sendProgress);
    sendProgress({
      task: 'import',
      current: res.inserted,
      total: res.inserted,
      percent: 100,
      message: `Committed ${res.inserted.toLocaleString()} transactions.`,
    });
    return res;
  });

  handleUnlocked('importer:restoreSnapshot', async (_repo, snapshot: JibamSnapshotPayload) => {
    const sendProgress = (p: import('../shared/types').TaskProgress) => {
      mainWindow?.webContents.send('task:progress', p);
    };
    const res = await backupService!.restoreFromJsonPayload(snapshot, sendProgress);
    emailScheduler?.reloadSchedule();
    sendProgress({
      task: 'import',
      current: res.transactions,
      total: res.transactions,
      percent: 100,
      message: `Restored ${res.transactions.toLocaleString()} transactions, ${res.entities.toLocaleString()} entities, and ${res.wallets} wallets.`,
    });
    return res;
  });

  const getDefaultSavePath = (filename: string): string => {
    try {
      return path.join(app.getPath('documents'), filename);
    } catch {
      return path.join(app.getPath('home'), filename);
    }
  };

  const showSaveDialogAttached = (options: Electron.SaveDialogOptions) =>
    mainWindow && !mainWindow.isDestroyed()
      ? dialog.showSaveDialog(mainWindow, options)
      : dialog.showSaveDialog(options);

  const showOpenDialogAttached = (options: Electron.OpenDialogOptions) =>
    mainWindow && !mainWindow.isDestroyed()
      ? dialog.showOpenDialog(mainWindow, options)
      : dialog.showOpenDialog(options);

  handleUnlocked('backup:exportSqlite', async () => {
    const res = await showSaveDialogAttached({
      defaultPath: getDefaultSavePath(`jibam-backup-${new Date().toISOString().slice(0, 10)}.sqlite`),
      filters: [{ name: 'SQLite Database', extensions: ['sqlite', 'db'] }],
    });
    if (res.canceled || !res.filePath) return null;
    if (!backupService) {
      throw new Error('Backup service is unavailable.');
    }
    return backupService.exportSqlite(res.filePath);
  });

  handleUnlocked('backup:exportJsonGz', async () => {
    const res = await showSaveDialogAttached({
      defaultPath: getDefaultSavePath(`jibam-snapshot-${new Date().toISOString().slice(0, 10)}.json.gz`),
      filters: [{ name: 'Gzipped JSON', extensions: ['gz'] }],
    });
    if (res.canceled || !res.filePath) return null;
    if (!backupService) {
      throw new Error('Backup service is unavailable.');
    }
    return backupService.exportJsonGz(res.filePath);
  });

  handleUnlocked('backup:exportXlsx', async () => {
    const res = await showSaveDialogAttached({
      defaultPath: getDefaultSavePath(`jibam-ledger-${new Date().toISOString().slice(0, 10)}.xlsx`),
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
    });
    if (res.canceled || !res.filePath) return null;
    if (!backupService) {
      throw new Error('Backup service is unavailable.');
    }
    return backupService.exportXlsx(res.filePath);
  });

  handleUnlocked('backup:restoreSqlite', async () => {
    const res = await showOpenDialogAttached({
      properties: ['openFile'],
      filters: [{ name: 'SQLite Database', extensions: ['sqlite', 'db'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    if (!backupService) {
      throw new Error('Backup service is unavailable.');
    }
    return backupService.restoreFromSqlite(res.filePaths[0]);
  });

  handleUnlocked('backup:restoreJson', async () => {
    const res = await showOpenDialogAttached({
      properties: ['openFile'],
      filters: [{ name: 'Jibam Snapshot (.json, .json.gz, .gz)', extensions: ['json', 'gz'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    if (!backupService) {
      throw new Error('Backup service is unavailable.');
    }
    const sendProgress = (p: import('../shared/types').TaskProgress) => {
      mainWindow?.webContents.send('task:progress', p);
    };
    const restored = await backupService.restoreFromJsonSnapshot(res.filePaths[0], sendProgress);
    emailScheduler?.reloadSchedule();
    return restored;
  });

  handleUnlocked('backup:sendEmailNow', () => emailScheduler!.sendBackupNow());

  // --- Google Drive Encrypted Backup IPC ---
  handleUnlocked('googleDrive:getStatus', () => googleDriveService!.getStatus());
  handleUnlocked('googleDrive:updateConfig', (_e, patch: GoogleDriveConfigPatch) =>
    googleDriveService!.updateConfig(patch)
  );
  handleUnlocked('googleDrive:connect', () => googleDriveService!.connect());
  handleUnlocked('googleDrive:disconnect', () => googleDriveService!.disconnect());
  handleUnlocked('googleDrive:backupNow', () => googleDriveService!.backupNow());
  handleUnlocked('googleDrive:listBackups', () => googleDriveService!.listBackups());
  handleUnlocked(
    'googleDrive:restoreBackup',
    async (_e, fileId: string, passphrase?: string) => {
      const sendProgress = (p: import('../shared/types').TaskProgress) => {
        mainWindow?.webContents.send('task:progress', p);
      };
      const restored = await googleDriveService!.restoreBackup(fileId, passphrase, sendProgress);
      emailScheduler?.reloadSchedule();
      return restored;
    }
  );
  handleUnlocked('googleDrive:deleteBackup', (_e, fileId: string) =>
    googleDriveService!.deleteBackup(fileId)
  );
}

function configureApplicationMenu(): void {
  if (process.platform === 'darwin') {
    // macOS requires a minimal Edit/App menu so Cmd+C/V/X/A/Z/Q shortcuts keep working
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: app.name,
        submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'quit' }],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } else {
    // Completely remove the default File/Edit/View/Window/Help menu bar on Linux & Windows
    Menu.setApplicationMenu(null);
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    autoHideMenuBar: true,
    title: 'Jibam — Personal & Household Double-Entry Accounting',
    icon: path.join(__dirname, '../build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (process.platform !== 'darwin') {
    mainWindow.setMenuBarVisibility(false);
    mainWindow.removeMenu();
  }

  mainWindow.on('minimize', () => {
    void securityService.getStatus().then((st) => {
      if (st.enabled && st.lockOnMinimize) {
        securityService.lockNow();
      }
    });
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (
    !app.isPackaged &&
    (process.env.NODE_ENV === 'development' || process.argv.includes('--dev'))
  ) {
    void mainWindow.loadURL('http://127.0.0.1:5173');
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

app.whenReady().then(() => {
  configureApplicationMenu();
  initSecurityAndDatabase();
  registerIpc();
  createWindow();

  const lockOnPowerEvent = () => {
    void securityService.getStatus().then((st) => {
      if (st.enabled && st.lockOnSystemSleep) {
        securityService.lockNow();
      }
    });
  };
  powerMonitor.on('suspend', lockOnPowerEvent);
  powerMonitor.on('lock-screen', lockOnPowerEvent);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  securityService?.stopTimers();
  securityService?.flushVaultOnClose();
  closeDatabaseServices();
});

app.on('window-all-closed', () => {
  securityService?.stopTimers();
  securityService?.flushVaultOnClose();
  closeDatabaseServices();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
