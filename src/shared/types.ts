export type UiLanguage = 'en' | 'fa' | 'tr';
export type CalendarSystem = 'GREGORIAN' | 'JALALI';
export type BackupSchedule = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
export type ThemeMode = 'LIGHT' | 'DARK' | 'SYSTEM';

export type WalletType =
  | 'CHECKING'
  | 'CREDIT_CARD'
  | 'PHYSICAL_CASH'
  | 'MULTI_CURRENCY_SAFE'
  | 'DIGITAL_WALLET'
  | 'TRANSIT';

export type EntityType = 'MERCHANT' | 'PERSON' | 'EMPLOYER_CLIENT';
export type FlowType = 'EXPENSE' | 'INCOME';

export type TxType =
  | 'EXPENSE'
  | 'INCOME'
  | 'TRANSFER'
  | 'EXCHANGE'
  | 'RECEIVABLE'
  | 'PAYABLE'
  | 'DEBT_SETTLEMENT'
  | 'DEBT_WAIVER'
  | 'BALANCE_ADJUSTMENT'
  | 'EXPENSE_REFUND'
  | 'EXPENSE_BY_PERSON'
  | 'DEBT_ADJUSTMENT';

export type FxSource = 'LIVE_API' | 'HISTORICAL_CACHE' | 'MANUAL';
export type SettlementStatus = 'SETTLED' | 'PARTIAL' | 'OPEN';
export type BillingCycle = 'MONTHLY' | 'YEARLY';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  email: string;
  appPassword: string;
  targetEmail: string;
  encryptZip: boolean;
  zipPassword?: string;
}

export interface AppSettings {
  id: number;
  base_currency: string;
  ui_language: UiLanguage;
  calendar_system: CalendarSystem;
  smtp_config_json: string;
  backup_schedule: BackupSchedule;
  theme?: ThemeMode;
  last_backup_at?: string | null;
}

export interface Wallet {
  id: number;
  name: string;
  type: WalletType;
  base_currency: string;
  initial_balance: number;
  is_archived: number; // 0 or 1 in SQLite
  credit_limit?: number;
}

export interface WalletWithBalance extends Wallet {
  current_balance: number;
  base_currency_balance: number;
  sub_balances?: Record<string, number>;
}

export interface Entity {
  id: number;
  name: string;
  entity_type: EntityType;
  default_category_id: number | null;
  aliases_json: string;
}

export interface Category {
  id: number;
  name_en: string;
  name_fa: string;
  name_tr: string;
  parent_id: number | null;
  flow_type: FlowType;
  monthly_budget?: number;
}

export interface CategoryWithStats extends Category {
  tx_count: number;
  total_base: number;
  entity_count: number;
  subscription_count: number;
  child_count: number;
}

export interface CategoryPatch {
  name_en?: string;
  name_fa?: string;
  name_tr?: string;
  parent_id?: number | null;
  flow_type?: FlowType;
  monthly_budget?: number;
}

export interface CategoryMergeResult {
  target: Category;
  mergedCount: number;
  reassignedTransactions: number;
  reassignedEntities: number;
  reassignedSubscriptions: number;
  reparentedChildren: number;
}

export interface DuplicateCategoryCluster {
  id: string;
  reason: 'EXACT_MATCH' | 'SIMILAR_NAME' | 'SUBSTRING_MATCH';
  score: number;
  suggestedTargetId: number;
  categories: CategoryWithStats[];
}

export type ReportGroupBy = 'NONE' | 'CATEGORY' | 'ENTITY' | 'WALLET' | 'MONTH' | 'CURRENCY';
export type ReportAmountMode = 'BASE' | 'ORIGINAL';
export type ReportSortField =
  | 'tx_date'
  | 'tx_type'
  | 'entity_name'
  | 'category_name'
  | 'source_wallet_name'
  | 'original_amount'
  | 'base_amount'
  | 'settlement_status';
export type ReportSortDir = 'ASC' | 'DESC';
export type ReportExportFormat = 'pdf' | 'xlsx' | 'csv' | 'html' | 'json';

export interface ReportFilter {
  startDate?: string;
  endDate?: string;
  minAmount?: number;
  maxAmount?: number;
  amountMode?: ReportAmountMode;
  walletIds?: number[];
  categoryIds?: number[];
  includeUncategorized?: boolean;
  includeSubcategories?: boolean;
  entityIds?: number[];
  entityType?: EntityType;
  txTypes?: TxType[];
  currencies?: string[];
  settlementStatus?: SettlementStatus;
  onlySplits?: boolean;
  search?: string;
  sortBy?: ReportSortField;
  sortDir?: ReportSortDir;
}

export interface ReportTransactionRow extends Transaction {
  source_wallet_name: string;
  target_wallet_name: string | null;
  entity_name: string | null;
  entity_type: EntityType | null;
  category_name_en: string | null;
  category_name_fa: string | null;
  category_name_tr: string | null;
  split_person_name: string | null;
}

export interface ReportGroupRow {
  key: string;
  label: string;
  sublabel?: string;
  tx_count: number;
  income_base: number;
  expense_base: number;
  net_base: number;
  total_volume_base: number;
  avg_base: number;
  share_pct: number;
  budget_base?: number;
  original_total?: number;
  original_currency?: string;
}

export interface ReportSummaryStats {
  total_count: number;
  total_income_base: number;
  total_expense_base: number;
  net_cashflow_base: number;
  total_transfers_base: number;
  total_volume_base: number;
  avg_base: number;
  min_base: number;
  max_base: number;
  first_date: string | null;
  last_date: string | null;
  base_currency: string;
}

export interface ReportResult {
  summary: ReportSummaryStats;
  rows: ReportTransactionRow[];
  byCategory: ReportGroupRow[];
  byEntity: ReportGroupRow[];
  byWallet: ReportGroupRow[];
  byMonth: ReportGroupRow[];
  byCurrency: ReportGroupRow[];
}

export interface ReportExportOptions {
  format: ReportExportFormat;
  title?: string;
  subtitle?: string;
  groupBy?: ReportGroupBy;
  columns?: string[];
  orientation?: 'portrait' | 'landscape';
  includeSummary?: boolean;
  includeBreakdowns?: boolean;
  filter: ReportFilter;
}

export interface ReportExportResult {
  filePath: string | null;
  rowCount: number;
}

export type LockMethod = 'PIN' | 'PATTERN' | 'PASSWORD';

export interface BiometricCapability {
  available: boolean;
  label: string;
  platform: string;
}

export interface SecurityStatus {
  enabled: boolean;
  locked: boolean;
  primaryMethod: LockMethod;
  hasPin: boolean;
  pinLength: number;
  hasPattern: boolean;
  hasPassword: boolean;
  biometricEnabled: boolean;
  biometric: BiometricCapability;
  autoLockMinutes: number;
  lockOnMinimize: boolean;
  lockOnSystemSleep: boolean;
  vaultEncrypted: boolean;
  vaultMethods: LockMethod[];
  safeStorageAvailable: boolean;
  failedAttempts: number;
  lockedUntilIso: string | null;
  uiLanguage: UiLanguage;
  theme: ThemeMode;
}

export interface SecurityUnlockResult {
  ok: boolean;
  error?: string;
  failedAttempts: number;
  lockedUntilIso: string | null;
}

export interface SecurityPolicyPatch {
  primaryMethod?: LockMethod;
  biometricEnabled?: boolean;
  autoLockMinutes?: number;
  lockOnMinimize?: boolean;
  lockOnSystemSleep?: boolean;
}

export interface Transaction {
  id: number;
  tx_date: string; // ISO YYYY-MM-DD
  tx_type: TxType;
  source_wallet_id: number;
  target_wallet_id: number | null;
  entity_id: number | null;
  category_id: number | null;
  original_amount: number;
  original_currency: string;
  target_amount: number | null;
  target_currency: string | null;
  base_amount: number;
  fx_rate_used: number;
  fx_source: FxSource;
  split_person_id: number | null;
  split_amount: number;
  settlement_status: SettlementStatus;
  notes: string;
  created_at: string;
}

export interface TransactionInput {
  tx_date: string;
  tx_type: TxType;
  source_wallet_id: number;
  target_wallet_id?: number | null;
  entity_id?: number | null;
  category_id?: number | null;
  original_amount: number;
  original_currency: string;
  target_amount?: number | null;
  target_currency?: string | null;
  base_amount: number;
  fx_rate_used: number;
  fx_source: FxSource;
  split_person_id?: number | null;
  split_amount?: number;
  extra_splits?: Array<{ person_id: number; amount: number }>;
  settlement_status?: SettlementStatus;
  notes?: string;
}

export interface TransactionFilter {
  startDate?: string;
  endDate?: string;
  walletId?: number;
  entityId?: number;
  categoryId?: number;
  txType?: TxType;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface FxRateCache {
  id: number;
  from_currency: string;
  to_currency: string;
  rate: number;
  fetched_at: string;
}

export interface FxRateResult {
  from: string;
  to: string;
  rate: number;
  source: FxSource;
  fetched_at: string;
  is_offline_fallback: boolean;
}

export interface RecurringSubscription {
  id: number;
  name: string;
  wallet_id: number;
  amount: number;
  currency: string;
  billing_cycle: BillingCycle;
  next_renewal_date: string;
  auto_log: number; // 0 or 1
  category_id?: number | null;
  entity_id?: number | null;
}

export interface PersonBalance {
  person_id: number;
  person_name: string;
  total_receivable: number; // They owe user
  total_payable: number; // User owes them
  net_balance: number; // positive = owed to user, negative = user owes
}

export interface TaskProgress {
  task: string;
  current: number;
  total: number;
  percent: number;
  message: string;
}

export interface DashboardFilter {
  preset?:
    | 'LAST_ACTIVE_MONTH'
    | 'THIS_MONTH'
    | 'LAST_3_MONTHS'
    | 'LAST_6_MONTHS'
    | 'YTD'
    | 'ALL_TIME'
    | 'CUSTOM';
  startDate?: string;
  endDate?: string;
  walletId?: number;
}

export interface EntityStatement {
  entity: Entity;
  total_charged: number;
  total_settled: number;
  total_waived: number;
  net_balance: number;
  transactions: Transaction[];
}

export interface DashboardSummary {
  base_currency: string;
  active_period_label: string;
  start_date: string;
  end_date: string;
  net_worth_base: number;
  monthly_income_base: number;
  monthly_expense_base: number;
  monthly_savings_base: number;
  total_receivables_base: number;
  total_payables_base: number;
  wallets: WalletWithBalance[];
  category_breakdown: Array<{
    category_id: number | null;
    name_en: string;
    name_fa: string;
    name_tr: string;
    total_base: number;
    monthly_budget: number;
  }>;
  monthly_trend: Array<{
    month: string; // YYYY-MM
    income: number;
    expense: number;
    savings: number;
  }>;
  top_merchants: Array<{
    entity_id: number | null;
    name: string;
    total_base: number;
  }>;
  daily_cashflow: Array<{
    date: string;
    net: number;
  }>;
}

export interface TransactionSplit {
  id?: number;
  transaction_id: number;
  person_id: number;
  amount_base: number;
}

export interface JibamSnapshotPayload {
  exported_at?: string;
  version: number;
  settings?: AppSettings[];
  wallets: Wallet[];
  categories?: Category[];
  entities?: Entity[];
  transactions: Transaction[];
  fx_rates_cache?: FxRateCache[];
  recurring_subscriptions?: RecurringSubscription[];
  transaction_splits?: TransactionSplit[];
}

export interface SnapshotRestoreResult {
  preRestoreSnapshot?: string;
  wallets: number;
  categories: number;
  entities: number;
  transactions: number;
  subscriptions: number;
  fxRates: number;
}

export interface ImportCommitPayload {
  newWallets: Array<{
    name: string;
    type: WalletType;
    base_currency: string;
    initial_balance?: number;
    is_archived?: number;
    credit_limit?: number;
  }>;
  newCategories?: Array<{
    name_en: string;
    name_fa: string;
    name_tr: string;
    flow_type: FlowType;
    monthly_budget?: number;
  }>;
  newEntities: Array<{
    name: string;
    entity_type: EntityType;
    aliases: string[];
    default_category_name?: string | null;
  }>;
  entityAliasUpdates: Array<{
    entityId: number;
    aliases: string[];
  }>;
  fxRates?: Array<{
    from_currency: string;
    to_currency: string;
    rate: number;
  }>;
  newSubscriptions?: Array<{
    name: string;
    wallet_name: string;
    amount: number;
    currency: string;
    billing_cycle: BillingCycle;
    next_renewal_date: string;
    auto_log?: number;
    category_name?: string | null;
    entity_name?: string | null;
  }>;
  transactions: Array<{
    tx_date: string;
    tx_type: TxType;
    source_wallet_name: string;
    target_wallet_name?: string | null;
    entity_name?: string | null;
    entity_type?: EntityType | null;
    category_id?: number | null;
    category_name?: string | null;
    original_amount: number;
    original_currency: string;
    target_amount?: number | null;
    target_currency?: string | null;
    base_amount: number;
    fx_rate_used: number;
    fx_source: FxSource;
    split_person_name?: string | null;
    split_amount?: number;
    extra_splits?: Array<{ person_name: string; amount_base: number }>;
    settlement_status?: SettlementStatus;
    notes?: string;
  }>;
}

export interface GoogleDriveBackupFile {
  id: string;
  name: string;
  createdTime: string;
  size: number;
}

export interface GoogleDriveStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
  clientId: string;
  hasClientSecret: boolean;
  autoBackupEnabled: boolean;
  autoBackupSchedule: BackupSchedule;
  hasBackupPassphrase: boolean;
  keepLatestCount: number;
  lastBackupAt: string | null;
  lastBackupError: string | null;
}

export interface GoogleDriveConfigPatch {
  clientId?: string;
  clientSecret?: string;
  backupPassphrase?: string;
  autoBackupEnabled?: boolean;
  autoBackupSchedule?: BackupSchedule;
  keepLatestCount?: number;
}
