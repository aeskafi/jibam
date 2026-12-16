import Database from 'better-sqlite3';

export function initSchema(db: Database.Database): void {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      base_currency TEXT NOT NULL DEFAULT 'TRY',
      ui_language TEXT NOT NULL DEFAULT 'en' CHECK (ui_language IN ('en', 'fa', 'tr')),
      calendar_system TEXT NOT NULL DEFAULT 'GREGORIAN' CHECK (calendar_system IN ('GREGORIAN', 'JALALI')),
      smtp_config_json TEXT NOT NULL DEFAULT '{}',
      backup_schedule TEXT NOT NULL DEFAULT 'NONE' CHECK (backup_schedule IN ('NONE', 'DAILY', 'WEEKLY', 'MONTHLY')),
      theme TEXT NOT NULL DEFAULT 'SYSTEM',
      last_backup_at TEXT
    );

    CREATE TABLE IF NOT EXISTS wallets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL CHECK (type IN ('CHECKING', 'CREDIT_CARD', 'PHYSICAL_CASH', 'MULTI_CURRENCY_SAFE', 'DIGITAL_WALLET', 'TRANSIT')),
      base_currency TEXT NOT NULL DEFAULT 'TRY',
      initial_balance REAL NOT NULL DEFAULT 0,
      is_archived INTEGER NOT NULL DEFAULT 0,
      credit_limit REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name_en TEXT NOT NULL,
      name_fa TEXT NOT NULL,
      name_tr TEXT NOT NULL,
      parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      flow_type TEXT NOT NULL CHECK (flow_type IN ('EXPENSE', 'INCOME')),
      monthly_budget REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS entities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('MERCHANT', 'PERSON', 'EMPLOYER_CLIENT')),
      default_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      aliases_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tx_date TEXT NOT NULL,
      tx_type TEXT NOT NULL CHECK (tx_type IN ('EXPENSE', 'INCOME', 'TRANSFER', 'EXCHANGE', 'RECEIVABLE', 'PAYABLE', 'DEBT_SETTLEMENT', 'DEBT_WAIVER', 'BALANCE_ADJUSTMENT', 'EXPENSE_REFUND', 'EXPENSE_BY_PERSON', 'DEBT_ADJUSTMENT')),
      source_wallet_id INTEGER NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
      target_wallet_id INTEGER REFERENCES wallets(id) ON DELETE RESTRICT,
      entity_id INTEGER REFERENCES entities(id) ON DELETE SET NULL,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      original_amount REAL NOT NULL,
      original_currency TEXT NOT NULL,
      target_amount REAL,
      target_currency TEXT,
      base_amount REAL NOT NULL,
      fx_rate_used REAL NOT NULL DEFAULT 1,
      fx_source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (fx_source IN ('LIVE_API', 'HISTORICAL_CACHE', 'MANUAL')),
      split_person_id INTEGER REFERENCES entities(id) ON DELETE SET NULL,
      split_amount REAL NOT NULL DEFAULT 0,
      settlement_status TEXT NOT NULL DEFAULT 'SETTLED' CHECK (settlement_status IN ('SETTLED', 'PARTIAL', 'OPEN')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(tx_date);
    CREATE INDEX IF NOT EXISTS idx_tx_type ON transactions(tx_type);
    CREATE INDEX IF NOT EXISTS idx_tx_source_wallet ON transactions(source_wallet_id);
    CREATE INDEX IF NOT EXISTS idx_tx_target_wallet ON transactions(target_wallet_id);
    CREATE INDEX IF NOT EXISTS idx_tx_entity ON transactions(entity_id);
    CREATE INDEX IF NOT EXISTS idx_tx_split_person ON transactions(split_person_id);

    CREATE TABLE IF NOT EXISTS fx_rates_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_currency TEXT NOT NULL,
      to_currency TEXT NOT NULL,
      rate REAL NOT NULL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(from_currency, to_currency)
    );

    CREATE TABLE IF NOT EXISTS recurring_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      wallet_id INTEGER NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
      amount REAL NOT NULL,
      currency TEXT NOT NULL,
      billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('MONTHLY', 'YEARLY')),
      next_renewal_date TEXT NOT NULL,
      auto_log INTEGER NOT NULL DEFAULT 1,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      entity_id INTEGER REFERENCES entities(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS transaction_splits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      person_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      amount_base REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tx_splits_tx ON transaction_splits(transaction_id);
    CREATE INDEX IF NOT EXISTS idx_tx_splits_person ON transaction_splits(person_id);
  `);

  // Migrate existing transactions table if CHECK constraint lacks new tx_types
  const tableInfo = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='transactions'")
    .get() as { sql?: string } | undefined;
  if (tableInfo?.sql && !tableInfo.sql.includes('DEBT_ADJUSTMENT')) {
    db.pragma('foreign_keys = OFF');
    db.pragma('legacy_alter_table = ON');
    const migrate = db.transaction(() => {
      db.exec(`
        ALTER TABLE transactions RENAME TO transactions_old;
        CREATE TABLE transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tx_date TEXT NOT NULL,
          tx_type TEXT NOT NULL CHECK (tx_type IN ('EXPENSE', 'INCOME', 'TRANSFER', 'EXCHANGE', 'RECEIVABLE', 'PAYABLE', 'DEBT_SETTLEMENT', 'DEBT_WAIVER', 'BALANCE_ADJUSTMENT', 'EXPENSE_REFUND', 'EXPENSE_BY_PERSON', 'DEBT_ADJUSTMENT')),
          source_wallet_id INTEGER NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
          target_wallet_id INTEGER REFERENCES wallets(id) ON DELETE RESTRICT,
          entity_id INTEGER REFERENCES entities(id) ON DELETE SET NULL,
          category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
          original_amount REAL NOT NULL,
          original_currency TEXT NOT NULL,
          target_amount REAL,
          target_currency TEXT,
          base_amount REAL NOT NULL,
          fx_rate_used REAL NOT NULL DEFAULT 1,
          fx_source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (fx_source IN ('LIVE_API', 'HISTORICAL_CACHE', 'MANUAL')),
          split_person_id INTEGER REFERENCES entities(id) ON DELETE SET NULL,
          split_amount REAL NOT NULL DEFAULT 0,
          settlement_status TEXT NOT NULL DEFAULT 'SETTLED' CHECK (settlement_status IN ('SETTLED', 'PARTIAL', 'OPEN')),
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO transactions SELECT * FROM transactions_old;
        DROP TABLE transactions_old;
        CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(tx_date);
        CREATE INDEX IF NOT EXISTS idx_tx_type ON transactions(tx_type);
        CREATE INDEX IF NOT EXISTS idx_tx_source_wallet ON transactions(source_wallet_id);
        CREATE INDEX IF NOT EXISTS idx_tx_target_wallet ON transactions(target_wallet_id);
        CREATE INDEX IF NOT EXISTS idx_tx_entity ON transactions(entity_id);
        CREATE INDEX IF NOT EXISTS idx_tx_split_person ON transactions(split_person_id);
      `);
    });
    migrate();
    db.pragma('legacy_alter_table = OFF');
    db.pragma('foreign_keys = ON');
  }

  // Repair transaction_splits if an earlier migration rewrote its FK to "transactions_old"
  const splitsInfo = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='transaction_splits'")
    .get() as { sql?: string } | undefined;
  if (splitsInfo?.sql && splitsInfo.sql.includes('transactions_old')) {
    db.pragma('foreign_keys = OFF');
    const repairSplits = db.transaction(() => {
      db.exec(`
        CREATE TABLE transaction_splits_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
          person_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
          amount_base REAL NOT NULL
        );
        INSERT INTO transaction_splits_new (id, transaction_id, person_id, amount_base)
        SELECT id, transaction_id, person_id, amount_base
        FROM transaction_splits
        WHERE transaction_id IN (SELECT id FROM transactions);
        DROP TABLE transaction_splits;
        ALTER TABLE transaction_splits_new RENAME TO transaction_splits;
        CREATE INDEX IF NOT EXISTS idx_tx_splits_tx ON transaction_splits(transaction_id);
        CREATE INDEX IF NOT EXISTS idx_tx_splits_person ON transaction_splits(person_id);
      `);
    });
    repairSplits();
    db.pragma('foreign_keys = ON');
  }

  // Additive column migrations for existing DBs
  const safeAddColumn = (sql: string) => {
    try {
      db.exec(sql);
    } catch {
      // column already exists
    }
  };
  safeAddColumn("ALTER TABLE settings ADD COLUMN theme TEXT NOT NULL DEFAULT 'SYSTEM'");
  safeAddColumn('ALTER TABLE settings ADD COLUMN last_backup_at TEXT');
  safeAddColumn('ALTER TABLE wallets ADD COLUMN credit_limit REAL NOT NULL DEFAULT 0');
  safeAddColumn('ALTER TABLE categories ADD COLUMN monthly_budget REAL NOT NULL DEFAULT 0');
}
