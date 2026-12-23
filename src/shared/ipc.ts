import type {
  AppSettings,
  Category,
  CategoryMergeResult,
  CategoryPatch,
  CategoryWithStats,
  DashboardFilter,
  DashboardSummary,
  DuplicateCategoryCluster,
  Entity,
  EntityStatement,
  FxRateCache,
  FxRateResult,
  GoogleDriveBackupFile,
  GoogleDriveConfigPatch,
  GoogleDriveStatus,
  ImportCommitPayload,
  JibamSnapshotPayload,
  LockMethod,
  PersonBalance,
  RecurringSubscription,
  ReportExportOptions,
  ReportExportResult,
  ReportFilter,
  ReportResult,
  SecurityPolicyPatch,
  SecurityStatus,
  SecurityUnlockResult,
  SnapshotRestoreResult,
  TaskProgress,
  Transaction,
  TransactionFilter,
  TransactionInput,
  Wallet,
  WalletWithBalance,
} from './types';

export interface JibamApi {
  settings: {
    get: () => Promise<AppSettings>;
    update: (patch: Partial<Omit<AppSettings, 'id'>>) => Promise<AppSettings>;
    resetLedger: () => Promise<void>;
  };
  wallets: {
    list: (includeArchived?: boolean) => Promise<WalletWithBalance[]>;
    create: (input: Omit<Wallet, 'id' | 'is_archived'>) => Promise<Wallet>;
    update: (id: number, patch: Partial<Omit<Wallet, 'id'>>) => Promise<Wallet>;
    delete: (id: number) => Promise<{ deleted: boolean; reason?: string }>;
    reconcile: (walletId: number, actualBalance: number, notes?: string) => Promise<Transaction | null>;
  };
  categories: {
    list: () => Promise<Category[]>;
    listWithStats: () => Promise<CategoryWithStats[]>;
    create: (input: Omit<Category, 'id'>) => Promise<Category>;
    update: (id: number, patch: CategoryPatch) => Promise<Category>;
    delete: (id: number, reassignToCategoryId?: number | null) => Promise<void>;
    merge: (
      sourceIds: number[],
      targetId: number,
      options?: { sumBudgets?: boolean }
    ) => Promise<CategoryMergeResult>;
    detectDuplicates: () => Promise<DuplicateCategoryCluster[]>;
    updateBudget: (id: number, monthlyBudget: number) => Promise<Category>;
  };
  entities: {
    list: () => Promise<Entity[]>;
    create: (input: {
      name: string;
      entity_type: Entity['entity_type'];
      default_category_id?: number | null;
      aliases?: string[];
    }) => Promise<Entity>;
    update: (
      id: number,
      patch: {
        name?: string;
        entity_type?: Entity['entity_type'];
        default_category_id?: number | null;
        aliases?: string[];
      }
    ) => Promise<Entity>;
    merge: (sourceId: number, targetId: number) => Promise<Entity>;
    personBalances: () => Promise<PersonBalance[]>;
    statement: (entityId: number) => Promise<EntityStatement>;
    waiveDebt: (personId: number, amount: number, notes?: string) => Promise<Transaction>;
    reconcileBalance: (
      personId: number,
      actualBalance: number,
      notes?: string
    ) => Promise<Transaction | null>;
  };
  transactions: {
    list: (filter?: TransactionFilter) => Promise<Transaction[]>;
    create: (input: TransactionInput) => Promise<Transaction>;
    update: (id: number, input: Partial<TransactionInput>) => Promise<Transaction>;
    delete: (id: number) => Promise<void>;
  };
  dashboard: {
    summary: (filter?: DashboardFilter | string) => Promise<DashboardSummary>;
  };
  reports: {
    query: (filter?: ReportFilter) => Promise<ReportResult>;
    export: (options: ReportExportOptions) => Promise<ReportExportResult>;
  };
  security: {
    getStatus: () => Promise<SecurityStatus>;
    setPin: (pin: string, currentSecret?: { method: LockMethod; value: string }) => Promise<SecurityStatus>;
    removePin: () => Promise<SecurityStatus>;
    setPattern: (pattern: number[], currentSecret?: { method: LockMethod; value: string }) => Promise<SecurityStatus>;
    removePattern: () => Promise<SecurityStatus>;
    setPassword: (password: string, currentSecret?: { method: LockMethod; value: string }) => Promise<SecurityStatus>;
    removePassword: () => Promise<SecurityStatus>;
    updatePolicy: (patch: SecurityPolicyPatch) => Promise<SecurityStatus>;
    setVaultEncrypted: (
      enabled: boolean,
      verify?: { method: LockMethod; value: string }
    ) => Promise<SecurityStatus>;
    disableLock: () => Promise<SecurityStatus>;
    lockNow: () => Promise<SecurityStatus>;
    unlock: (method: LockMethod, value: string) => Promise<SecurityUnlockResult>;
    unlockBiometric: () => Promise<SecurityUnlockResult>;
    testBiometric: () => Promise<{ ok: boolean; error?: string }>;
    notifyActivity: () => Promise<void>;
  };
  onLockStateChanged: (callback: (locked: boolean) => void) => () => void;
  fx: {
    getRate: (from: string, to: string) => Promise<FxRateResult>;
    setManualRate: (from: string, to: string, rate: number) => Promise<void>;
    listCached: () => Promise<FxRateCache[]>;
  };
  recurring: {
    list: () => Promise<RecurringSubscription[]>;
    create: (input: Omit<RecurringSubscription, 'id'>) => Promise<RecurringSubscription>;
    delete: (id: number) => Promise<void>;
    processDue: () => Promise<number>;
  };
  importer: {
    commit: (payload: ImportCommitPayload) => Promise<{ inserted: number }>;
    restoreSnapshot: (snapshot: JibamSnapshotPayload) => Promise<SnapshotRestoreResult>;
  };
  backup: {
    exportSqlite: () => Promise<string | null>;
    exportJsonGz: () => Promise<string | null>;
    exportXlsx: () => Promise<string | null>;
    restoreSqlite: () => Promise<{ preRestoreSnapshot: string } | null>;
    restoreJson: () => Promise<SnapshotRestoreResult | null>;
    sendEmailNow: () => Promise<{ ok: boolean; message: string }>;
  };
  googleDrive: {
    getStatus: () => Promise<GoogleDriveStatus>;
    updateConfig: (patch: GoogleDriveConfigPatch) => Promise<GoogleDriveStatus>;
    connect: () => Promise<GoogleDriveStatus>;
    disconnect: () => Promise<GoogleDriveStatus>;
    backupNow: () => Promise<{ ok: boolean; file: GoogleDriveBackupFile }>;
    listBackups: () => Promise<GoogleDriveBackupFile[]>;
    restoreBackup: (
      fileId: string,
      passphrase?: string
    ) => Promise<SnapshotRestoreResult>;
    deleteBackup: (fileId: string) => Promise<void>;
  };
  onProgress: (callback: (progress: TaskProgress) => void) => () => void;
}
