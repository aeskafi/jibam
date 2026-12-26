import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { initSchema } from '../src/main/db/schema';
import { seedDefaults } from '../src/main/db/seed';
import { LedgerRepository } from '../src/main/db/ledger';
import { BackupService } from '../src/main/services/backup';
import { ReportService } from '../src/main/services/reports';
import * as XLSX from 'xlsx';
import { parseJsonSeedBuffer } from '../src/shared/etl';
import type { JibamSnapshotPayload } from '../src/shared/types';

function createTestLedger() {
  const db = new Database(':memory:');
  initSchema(db);
  seedDefaults(db);
  return new LedgerRepository(db);
}

describe('Double-Entry LedgerRepository', () => {
  it('prevents double-counting on credit card repayments and currency exchanges', () => {
    const ledger = createTestLedger();
    const wallets = ledger.listWalletsWithBalances();
    const checking = wallets.find((w) => w.name === 'Main Checking')!;
    const cc = wallets.find((w) => w.name === 'Credit Card')!;
    const usdSafe = wallets.find((w) => w.name === 'USD Safe')!;

    // 1. Income into checking: +10,000 TRY
    ledger.createTransaction({
      tx_date: '2026-12-01',
      tx_type: 'INCOME',
      source_wallet_id: checking.id,
      original_amount: 10000,
      original_currency: 'TRY',
      base_amount: 10000,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });

    // 2. Expense on Credit Card: 2,000 TRY
    ledger.createTransaction({
      tx_date: '2026-12-02',
      tx_type: 'EXPENSE',
      source_wallet_id: cc.id,
      original_amount: 2000,
      original_currency: 'TRY',
      base_amount: 2000,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });

    // 3. Repay Credit Card from Checking (TRANSFER): 2,000 TRY
    ledger.createTransaction({
      tx_date: '2026-12-03',
      tx_type: 'TRANSFER',
      source_wallet_id: checking.id,
      target_wallet_id: cc.id,
      original_amount: 2000,
      original_currency: 'TRY',
      target_amount: 2000,
      target_currency: 'TRY',
      base_amount: 2000,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });

    // 4. Exchange 100 USD from USD Safe -> 3,450 TRY into Checking
    ledger.createTransaction({
      tx_date: '2026-12-04',
      tx_type: 'EXCHANGE',
      source_wallet_id: usdSafe.id,
      target_wallet_id: checking.id,
      original_amount: 100,
      original_currency: 'USD',
      target_amount: 3450,
      target_currency: 'TRY',
      base_amount: 3450,
      fx_rate_used: 34.5,
      fx_source: 'MANUAL',
    });

    const updated = ledger.listWalletsWithBalances();
    expect(updated.find((w) => w.id === checking.id)!.current_balance).toBe(11450);
    expect(updated.find((w) => w.id === cc.id)!.current_balance).toBe(0);
    expect(updated.find((w) => w.id === usdSafe.id)!.current_balance).toBe(-100);

    const summary = ledger.getDashboardSummary('2026-12');
    expect(summary.monthly_income_base).toBe(10000);
    expect(summary.monthly_expense_base).toBe(2000); // Transfer & Exchange did NOT inflate P&L
  });

  it('tracks person split expenses, receivables, and settlements accurately', () => {
    const ledger = createTestLedger();
    const checking = ledger.listWallets()[0];
    const ali = ledger.createEntity({ name: 'Ali', entity_type: 'PERSON' });

    // Shared dinner: 1000 TRY paid by user, Ali owes 400 TRY
    ledger.createTransaction({
      tx_date: '2026-12-01',
      tx_type: 'EXPENSE',
      source_wallet_id: checking.id,
      original_amount: 1000,
      original_currency: 'TRY',
      base_amount: 1000,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
      split_person_id: ali.id,
      split_amount: 400,
      settlement_status: 'OPEN',
    });

    // Ali pays back 250 TRY
    ledger.createTransaction({
      tx_date: '2026-12-02',
      tx_type: 'DEBT_SETTLEMENT',
      source_wallet_id: checking.id,
      target_wallet_id: checking.id,
      entity_id: ali.id,
      original_amount: 250,
      original_currency: 'TRY',
      base_amount: 250,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });

    const balances = ledger.getPersonBalances();
    const aliBal = balances.find((b) => b.person_id === ali.id)!;
    expect(aliBal.net_balance).toBe(150);
  });

  it('merges duplicate entities and preserves aliases', () => {
    const ledger = createTestLedger();
    const checking = ledger.listWallets()[0];
    const e1 = ledger.createEntity({ name: 'B|IM', entity_type: 'MERCHANT' });
    const e2 = ledger.createEntity({ name: 'BIM', entity_type: 'MERCHANT' });

    ledger.createTransaction({
      tx_date: '2026-12-01',
      tx_type: 'EXPENSE',
      source_wallet_id: checking.id,
      entity_id: e1.id,
      original_amount: 120,
      original_currency: 'TRY',
      base_amount: 120,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });

    const merged = ledger.mergeEntities(e1.id, e2.id);
    expect(merged.name).toBe('BIM');
    expect(JSON.parse(merged.aliases_json)).toContain('B|IM');
    const txs = ledger.listTransactions({ entityId: e2.id });
    expect(txs.length).toBe(1);
  });

  it('auto-logs due recurring subscriptions', () => {
    const ledger = createTestLedger();
    const checking = ledger.listWallets()[0];
    ledger.createRecurring({
      name: 'Netflix',
      wallet_id: checking.id,
      amount: 200,
      currency: 'TRY',
      billing_cycle: 'MONTHLY',
      next_renewal_date: '2026-11-01',
      auto_log: 1,
    });

    const count = ledger.processDueRecurring('2026-12-02');
    expect(count).toBe(2); // Nov 1 and Dec 1
    const subs = ledger.listRecurring();
    expect(subs[0].next_renewal_date).toBe('2027-01-01');
  });

  it('tracks MULTI wallet sub-balances, per-currency conversion, and resetLedger', () => {
    const ledger = createTestLedger();
    const safe = ledger.createWallet({
      name: 'Savings Safe',
      type: 'MULTI_CURRENCY_SAFE',
      base_currency: 'MULTI',
      initial_balance: 0,
    });

    ledger.createTransaction({
      tx_date: '2026-12-01',
      tx_type: 'INCOME',
      source_wallet_id: safe.id,
      original_amount: 1000,
      original_currency: 'USD',
      base_amount: 34500,
      fx_rate_used: 34.5,
      fx_source: 'MANUAL',
    });

    ledger.createTransaction({
      tx_date: '2026-12-02',
      tx_type: 'INCOME',
      source_wallet_id: safe.id,
      original_amount: 500,
      original_currency: 'EUR',
      base_amount: 18400,
      fx_rate_used: 36.8,
      fx_source: 'MANUAL',
    });

    const wallets = ledger.listWalletsWithBalances();
    const safeBal = wallets.find((w) => w.id === safe.id)!;
    expect(safeBal.sub_balances).toEqual({ USD: 1000, EUR: 500 });
    expect(safeBal.base_currency_balance).toBeCloseTo(1000 * 34.5 + 500 * 36.8, 1);

    // Auto-set predominant wallet currency on commitImport
    ledger.commitImport({
      newWallets: [],
      newEntities: [],
      entityAliasUpdates: [],
      transactions: [
        {
          tx_date: '2026-12-03',
          tx_type: 'INCOME',
          source_wallet_name: 'Bank A',
          original_amount: 5000000,
          original_currency: 'IRR',
          base_amount: 246,
          fx_rate_used: 0.0000492,
          fx_source: 'MANUAL',
        },
      ],
    });
    const bankA = ledger.listWalletsWithBalances().find((w) => w.name === 'Bank A')!;
    expect(bankA.base_currency).toBe('IRR');
    expect(bankA.current_balance).toBe(5000000);

    // Reset ledger wipes transactions and custom wallets
    ledger.resetLedger();
    expect(ledger.listTransactions().length).toBe(0);
    expect(ledger.listWallets().some((w) => w.name === 'Bank A')).toBe(false);
  });

  it('supports DEBT_WAIVER, BALANCE_ADJUSTMENT, EXPENSE_REFUND, getEntityStatement, and deleteWallet', () => {
    const ledger = createTestLedger();
    const checking = ledger.listWallets().find((w) => w.name === 'Main Checking')!;
    const unused = ledger.listWallets().find((w) => w.name === 'USD Safe')!;

    // Delete unused empty wallet
    expect(ledger.deleteWallet(unused.id).deleted).toBe(true);

    const alice = ledger.createEntity({ name: 'Alice Morgan', entity_type: 'PERSON' });
    ledger.createTransaction({
      tx_date: '2026-11-10',
      tx_type: 'RECEIVABLE',
      source_wallet_id: checking.id,
      entity_id: alice.id,
      original_amount: 1000,
      original_currency: 'TRY',
      base_amount: 1000,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });

    // Waive 400 TRY without changing wallet balance
    ledger.waivePersonDebt(alice.id, 400, 'Gift');
    const stmt = ledger.getEntityStatement(alice.id);
    expect(stmt.total_charged).toBe(1000);
    expect(stmt.total_waived).toBe(400);
    expect(stmt.net_balance).toBe(600);

    // Wallet still has -1000 TRY; cannot delete wallet with txs
    expect(ledger.deleteWallet(checking.id).deleted).toBe(false);
    expect(ledger.listWalletsWithBalances().find((w) => w.id === checking.id)!.current_balance).toBe(-1000);

    // Reconcile checking to actual balance of +250 TRY
    ledger.reconcileWallet(checking.id, 250);
    expect(ledger.listWalletsWithBalances().find((w) => w.id === checking.id)!.current_balance).toBe(250);

    // Expense refund reduces net monthly expense
    ledger.createTransaction({
      tx_date: '2026-11-12',
      tx_type: 'EXPENSE',
      source_wallet_id: checking.id,
      original_amount: 300,
      original_currency: 'TRY',
      base_amount: 300,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });
    ledger.createTransaction({
      tx_date: '2026-11-13',
      tx_type: 'EXPENSE_REFUND',
      source_wallet_id: checking.id,
      original_amount: 100,
      original_currency: 'TRY',
      base_amount: 100,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });

    const summary = ledger.getDashboardSummary({ preset: 'LAST_ACTIVE_MONTH' });
    expect(summary.active_period_label).toBe('2026-11');
    expect(summary.monthly_expense_base).toBe(200);
  });

  it('handles EXPENSE_BY_PERSON with zero wallet impact, person credit, and household expense reporting', () => {
    const ledger = createTestLedger();
    const checking = ledger.listWallets().find((w) => w.name === 'Main Checking')!;
    const alice = ledger.createEntity({ name: 'Alice Morgan', entity_type: 'PERSON' });
    const bim = ledger.createEntity({ name: 'BIM', entity_type: 'MERCHANT' });

    // User lent 500 TRY to Alice
    ledger.createTransaction({
      tx_date: '2026-12-01',
      tx_type: 'RECEIVABLE',
      source_wallet_id: checking.id,
      entity_id: alice.id,
      original_amount: 500,
      original_currency: 'TRY',
      base_amount: 500,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });

    // Alice paid 200 TRY at BIM directly out of her pocket
    ledger.createTransaction({
      tx_date: '2026-12-02',
      tx_type: 'EXPENSE_BY_PERSON',
      source_wallet_id: checking.id,
      entity_id: bim.id,
      split_person_id: alice.id,
      original_amount: 200,
      original_currency: 'TRY',
      base_amount: 200,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });

    // Checking wallet remains -500 (untouched by Alice's direct payment)
    expect(ledger.listWalletsWithBalances().find((w) => w.id === checking.id)!.current_balance).toBe(-500);

    // Alice's net receivable reduced from 500 to 300
    expect(ledger.getPersonBalances().find((p) => p.person_id === alice.id)!.net_balance).toBe(300);

    // Household expense includes the 200 TRY paid by Alice
    const sum = ledger.getDashboardSummary({ preset: 'LAST_ACTIVE_MONTH' });
    expect(sum.monthly_expense_base).toBe(200);
  });

  it('keeps INCOME from a Person separate from debt, supports multi-person splits, and reconciles person balance', () => {
    const ledger = createTestLedger();
    const checking = ledger.listWallets().find((w) => w.name === 'Main Checking')!;
    const bob = ledger.createEntity({ name: 'Bob', entity_type: 'PERSON' });
    const carol = ledger.createEntity({ name: 'Carol', entity_type: 'PERSON' });

    // INCOME from Bob for website fee must NOT affect Bob's debt balance
    ledger.createTransaction({
      tx_date: '2026-12-01',
      tx_type: 'INCOME',
      source_wallet_id: checking.id,
      entity_id: bob.id,
      original_amount: 3000,
      original_currency: 'TRY',
      base_amount: 3000,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
      notes: 'Website consulting fee',
    });

    expect(ledger.getPersonBalances().find((p) => p.person_id === bob.id)!.net_balance).toBe(0);

    // Multi-person equal split: 300 TRY dinner for Carol and Bob (100 each)
    ledger.createTransaction({
      tx_date: '2026-12-02',
      tx_type: 'EXPENSE',
      source_wallet_id: checking.id,
      original_amount: 300,
      original_currency: 'TRY',
      base_amount: 300,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
      split_person_id: carol.id,
      split_amount: 100,
      extra_splits: [{ person_id: bob.id, amount: 100 }],
      settlement_status: 'OPEN',
      notes: 'Dinner for Carol and Bob',
    });

    expect(ledger.getPersonBalances().find((p) => p.person_id === carol.id)!.net_balance).toBe(100);
    expect(ledger.getPersonBalances().find((p) => p.person_id === bob.id)!.net_balance).toBe(100);

    // Reconcile Bob balance to 0.00 (DEBT_ADJUSTMENT) without touching wallet cash
    ledger.reconcilePersonBalance(bob.id, 0);
    expect(ledger.getPersonBalances().find((p) => p.person_id === bob.id)!.net_balance).toBe(0);
    expect(ledger.listWalletsWithBalances().find((w) => w.id === checking.id)!.current_balance).toBe(2700);
  });

  it('searches across entity names, aliases, split persons, transaction_splits, wallets, and multi-word tokens', () => {
    const ledger = createTestLedger();
    const checking = ledger.listWallets().find((w) => w.name === 'Main Checking')!;
    const david = ledger.createEntity({
      name: 'David',
      entity_type: 'PERSON',
      aliases: ['Dave', 'David Carter'],
    });
    const carol = ledger.createEntity({
      name: 'Carol',
      entity_type: 'PERSON',
      aliases: ['Caz'],
    });
    const cafe = ledger.createEntity({ name: 'Starbucks', entity_type: 'MERCHANT' });

    // Primary entity tx
    ledger.createTransaction({
      tx_type: 'RECEIVABLE',
      tx_date: '2026-04-01',
      source_wallet_id: checking.id,
      entity_id: david.id,
      original_amount: 500,
      original_currency: 'TRY',
      fx_rate_used: 1,
      fx_source: 'MANUAL',
      base_amount: 500,
      notes: 'Coffee loan',
    });

    // Split-expense tx via split_person_id & extra_splits (entity is Starbucks, split persons are David & Carol)
    ledger.createTransaction({
      tx_type: 'EXPENSE',
      tx_date: '2026-04-02',
      source_wallet_id: checking.id,
      entity_id: cafe.id,
      original_amount: 300,
      original_currency: 'TRY',
      fx_rate_used: 1,
      fx_source: 'MANUAL',
      base_amount: 300,
      notes: 'Group brunch',
      split_person_id: david.id,
      split_amount: 100,
      extra_splits: [{ person_id: carol.id, amount: 100 }],
      settlement_status: 'OPEN',
    });

    // Multi-word query matching alias & entity name
    expect(ledger.listTransactions({ search: 'David Carter' }).length).toBe(2);
    // Alias-only query on split person
    expect(ledger.listTransactions({ search: 'Caz' }).length).toBe(1);
    // Wallet name query
    expect(ledger.listTransactions({ search: 'Main Checking' }).length).toBe(2);
    // Notes query
    expect(ledger.listTransactions({ search: 'brunch' }).length).toBe(1);
    // entityId filter includes transaction_splits matches
    expect(ledger.listTransactions({ entityId: carol.id }).length).toBe(1);
    expect(ledger.listTransactions({ entityId: david.id }).length).toBe(2);
  });

  it('resetLedger cleanly wipes transactions, splits, subscriptions, entities, wallets and re-seeds defaults', () => {
    const ledger = createTestLedger();
    const checking = ledger.listWallets().find((w) => w.name === 'Main Checking')!;
    const person = ledger.createEntity({ name: 'Test Person', entity_type: 'PERSON' });

    ledger.createTransaction({
      tx_type: 'EXPENSE',
      tx_date: '2026-12-01',
      source_wallet_id: checking.id,
      entity_id: person.id,
      original_amount: 200,
      original_currency: 'TRY',
      fx_rate_used: 1,
      fx_source: 'MANUAL',
      base_amount: 200,
      split_person_id: person.id,
      split_amount: 100,
      settlement_status: 'OPEN',
    });

    ledger.createRecurring({
      name: 'Netflix',
      wallet_id: checking.id,
      amount: 150,
      currency: 'TRY',
      billing_cycle: 'MONTHLY',
      next_renewal_date: '2026-12-15',
      auto_log: 1,
      category_id: null,
      entity_id: null,
    });

    ledger.resetLedger();

    expect(ledger.listTransactions().length).toBe(0);
    expect(ledger.listEntities().length).toBe(0);
    expect(ledger.listRecurring().length).toBe(0);
    // Re-seeded default wallets
    expect(ledger.listWallets().length).toBe(4);
  });

  it('repairs corrupted transaction_splits FK referencing transactions_old so resetLedger works', () => {
    const db = new Database(':memory:');
    initSchema(db);
    seedDefaults(db);

    // Simulate an older DB where ALTER TABLE transactions RENAME TO transactions_old rewrote transaction_splits FK
    db.pragma('foreign_keys = OFF');
    db.exec(`
      DROP TABLE transaction_splits;
      CREATE TABLE transaction_splits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transaction_id INTEGER NOT NULL REFERENCES "transactions_old"(id) ON DELETE CASCADE,
        person_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
        amount_base REAL NOT NULL
      );
    `);
    db.pragma('foreign_keys = ON');

    // Re-running initSchema must repair transaction_splits FK back to transactions(id)
    initSchema(db);
    const ledger = new LedgerRepository(db);
    expect(() => ledger.resetLedger()).not.toThrow();
    expect(ledger.listWallets().length).toBe(4);
  });

  it('restores a full Jibam JSON snapshot with 1:1 entity, wallet balance, archive, FX, and subscription fidelity', () => {
    const ledger = createTestLedger();

    // Seed pre-existing dirty data to verify restore replaces it cleanly
    const oldWallet = ledger.listWallets()[0];
    ledger.createTransaction({
      tx_date: '2026-01-01',
      tx_type: 'EXPENSE',
      source_wallet_id: oldWallet.id,
      original_amount: 999999,
      original_currency: 'TRY',
      base_amount: 999999,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });

    const snapshot: JibamSnapshotPayload = {
      exported_at: '2026-12-10T11:56:14.923Z',
      version: 1,
      settings: [
        {
          id: 1,
          base_currency: 'TRY',
          ui_language: 'en',
          calendar_system: 'GREGORIAN',
          smtp_config_json: '{}',
          backup_schedule: 'WEEKLY',
          theme: 'LIGHT',
          last_backup_at: null,
        },
      ],
      wallets: [
        { id: 81, name: 'Cash', type: 'PHYSICAL_CASH', base_currency: 'TRY', initial_balance: 0, is_archived: 0, credit_limit: 0 },
        { id: 85, name: 'Checking Bank', type: 'CHECKING', base_currency: 'TRY', initial_balance: 0, is_archived: 0, credit_limit: 0 },
        { id: 78, name: 'Bank A', type: 'CHECKING', base_currency: 'IRR', initial_balance: 0, is_archived: 1, credit_limit: 0 },
      ],
      categories: [
        { id: 1, name_en: 'Groceries', name_fa: 'خواربار', name_tr: 'Market', parent_id: null, flow_type: 'EXPENSE', monthly_budget: 5000 },
        { id: 17, name_en: 'Other Income', name_fa: 'سایر درآمدها', name_tr: 'Diğer Gelirler', parent_id: null, flow_type: 'INCOME', monthly_budget: 0 },
      ],
      entities: [
        { id: 100, name: 'BIM', entity_type: 'MERCHANT', default_category_id: 1, aliases_json: '["BiM"]' },
        { id: 200, name: 'Charlie', entity_type: 'PERSON', default_category_id: null, aliases_json: '[]' },
      ],
      transactions: [
        {
          id: 10,
          tx_date: '2026-12-01',
          tx_type: 'INCOME',
          source_wallet_id: 81,
          target_wallet_id: null,
          entity_id: null,
          category_id: 17,
          original_amount: 5000,
          original_currency: 'TRY',
          target_amount: null,
          target_currency: null,
          base_amount: 5000,
          fx_rate_used: 1,
          fx_source: 'MANUAL',
          split_person_id: null,
          split_amount: 0,
          settlement_status: 'SETTLED',
          notes: 'Cash deposit',
          created_at: '2026-12-01 10:00:00',
        },
        {
          id: 11,
          tx_date: '2026-12-08',
          tx_type: 'TRANSFER',
          source_wallet_id: 81,
          target_wallet_id: 85,
          entity_id: null,
          category_id: null,
          original_amount: 5000,
          original_currency: 'TRY',
          target_amount: 5000,
          target_currency: 'TRY',
          base_amount: 5000,
          fx_rate_used: 1,
          fx_source: 'MANUAL',
          split_person_id: null,
          split_amount: 0,
          settlement_status: 'SETTLED',
          notes: 'Moved cash to bank',
          created_at: '2026-12-08 11:00:00',
        },
        {
          id: 12,
          tx_date: '2026-12-09',
          tx_type: 'EXPENSE',
          source_wallet_id: 85,
          target_wallet_id: null,
          entity_id: 100,
          category_id: 1,
          original_amount: 600,
          original_currency: 'TRY',
          target_amount: null,
          target_currency: null,
          base_amount: 600,
          fx_rate_used: 1,
          fx_source: 'MANUAL',
          split_person_id: 200,
          split_amount: 300,
          settlement_status: 'OPEN',
          notes: 'Groceries split',
          created_at: '2026-12-09 12:00:00',
        },
        {
          id: 13,
          tx_date: '2026-12-03',
          tx_type: 'BALANCE_ADJUSTMENT',
          source_wallet_id: 78,
          target_wallet_id: 78,
          entity_id: null,
          category_id: null,
          original_amount: 1000000,
          original_currency: 'IRR',
          target_amount: 1000000,
          target_currency: 'IRR',
          base_amount: 49.2,
          fx_rate_used: 0.0000492,
          fx_source: 'MANUAL',
          split_person_id: null,
          split_amount: 0,
          settlement_status: 'SETTLED',
          notes: 'Positive adjustment',
          created_at: '2026-12-03 08:24:11',
        },
      ],
      fx_rates_cache: [
        { id: 1, from_currency: 'USD', to_currency: 'TRY', rate: 51.09, fetched_at: '2026-12-10 11:52:05' },
      ],
      recurring_subscriptions: [
        {
          id: 1,
          name: 'Netflix',
          wallet_id: 85,
          amount: 379.99,
          currency: 'TRY',
          billing_cycle: 'MONTHLY',
          next_renewal_date: '2026-12-12',
          auto_log: 1,
          category_id: null,
          entity_id: null,
        },
      ],
    };

    const res = ledger.restoreSnapshot(snapshot);
    expect(res.wallets).toBe(3);
    expect(res.entities).toBe(2);
    expect(res.transactions).toBe(4);
    expect(res.subscriptions).toBe(1);

    // Verify exact wallet balances (Cash = 0, Checking Bank = 4400, Bank A = 1,000,000 IRR and archived)
    const allWallets = ledger.listWalletsWithBalances(true);
    expect(allWallets.find((w) => w.name === 'Cash')!.current_balance).toBe(0);
    expect(allWallets.find((w) => w.name === 'Checking Bank')!.current_balance).toBe(4400);
    expect(allWallets.find((w) => w.name === 'Bank A')!.current_balance).toBe(1000000);
    expect(allWallets.find((w) => w.name === 'Bank A')!.is_archived).toBe(1);

    // Verify entities & person balances
    expect(ledger.listEntities().length).toBe(2);
    expect(ledger.getPersonBalances().find((p) => p.person_name === 'Charlie')!.net_balance).toBe(300);

    // Verify additive commitImport via parseJsonSeedBuffer ALSO produces identical balances & entities on a clean ledger
    const ledger2 = createTestLedger();
    ledger2.resetLedger();
    const payload = parseJsonSeedBuffer(JSON.stringify(snapshot), 'TRY');
    const commitRes = ledger2.commitImport(payload);
    expect(commitRes.inserted).toBe(4);
    const w2 = ledger2.listWalletsWithBalances(true);
    expect(w2.find((w) => w.name === 'Cash')!.current_balance).toBe(0);
    expect(w2.find((w) => w.name === 'Checking Bank')!.current_balance).toBe(4400);
    expect(w2.find((w) => w.name === 'Bank A')!.current_balance).toBe(1000000);
    expect(w2.find((w) => w.name === 'Bank A')!.is_archived).toBe(1);
    expect(ledger2.listEntities().length).toBe(2);
    expect(ledger2.getPersonBalances().find((p) => p.person_name === 'Charlie')!.net_balance).toBe(300);
  });

  it('exports .json.gz and restores both .json.gz and .gz snapshots via BackupService with transaction_splits', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jibam-gz-test-'));
    try {
      const ledger1 = createTestLedger();
      const checking = ledger1.listWallets().find((w) => w.name === 'Main Checking')!;
      const ali = ledger1.createEntity({ name: 'Ali', entity_type: 'PERSON' });
      const sara = ledger1.createEntity({ name: 'Sara', entity_type: 'PERSON' });
      const cafe = ledger1.createEntity({ name: 'Cafe Nero', entity_type: 'MERCHANT' });

      ledger1.createTransaction({
        tx_date: '2026-12-10',
        tx_type: 'EXPENSE',
        source_wallet_id: checking.id,
        entity_id: cafe.id,
        original_amount: 300,
        original_currency: 'TRY',
        base_amount: 300,
        fx_rate_used: 1,
        fx_source: 'MANUAL',
        split_person_id: ali.id,
        split_amount: 100,
        extra_splits: [{ person_id: sara.id, amount: 100 }],
        settlement_status: 'OPEN',
        notes: 'Group coffee',
      });

      const backup1 = new BackupService(
        ledger1,
        path.join(tmpDir, 'src.sqlite'),
        path.join(tmpDir, 'backups-src')
      );
      const gzPath = path.join(tmpDir, 'nested', 'jibam-snapshot-test.json.gz');
      const plainGzPath = path.join(tmpDir, 'jibam-snapshot-test.gz');
      const sqlitePath = path.join(tmpDir, 'nested', 'jibam-backup-test.sqlite');
      const xlsxPath = path.join(tmpDir, 'nested', 'jibam-ledger-test.xlsx');
      backup1.exportJsonGz(gzPath);
      fs.copyFileSync(gzPath, plainGzPath);
      await backup1.exportSqlite(sqlitePath);
      backup1.exportXlsx(xlsxPath);

      expect(fs.existsSync(sqlitePath) && fs.statSync(sqlitePath).size > 0).toBe(true);
      expect(fs.existsSync(xlsxPath) && fs.statSync(xlsxPath).size > 0).toBe(true);
      const sqliteProbe = new Database(sqlitePath, { readonly: true });
      try {
        const txCount = sqliteProbe.prepare('SELECT COUNT(*) as c FROM transactions').get() as {
          c: number;
        };
        expect(txCount.c).toBe(1);
      } finally {
        sqliteProbe.close();
      }

      for (const filePath of [gzPath, plainGzPath]) {
        const ledger2 = createTestLedger();
        const backup2 = new BackupService(
          ledger2,
          path.join(tmpDir, 'dst.sqlite'),
          path.join(tmpDir, 'backups-dst')
        );
        const restored = await backup2.restoreFromJsonSnapshot(filePath);
        expect(restored.transactions).toBe(1);
        expect(restored.entities).toBe(3);
        expect(restored.preRestoreSnapshot && fs.existsSync(restored.preRestoreSnapshot)).toBe(true);
        expect(ledger2.getPersonBalances().find((p) => p.person_name === 'Ali')!.net_balance).toBe(100);
        expect(ledger2.getPersonBalances().find((p) => p.person_name === 'Sara')!.net_balance).toBe(100);
        expect(
          ledger2.listWalletsWithBalances(true).find((w) => w.name === 'Main Checking')!.current_balance
        ).toBe(-300);
        ledger2.db.close();
      }
      ledger1.db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('organizes, edits, prevents cycles, detects duplicates, merges, and safely deletes categories', () => {
    const ledger = createTestLedger();
    const checking = ledger.listWallets().find((w) => w.name === 'Main Checking')!;
    const groceries = ledger.listCategories().find((c) => c.name_en === 'Groceries')!;

    // Create duplicate / similar categories and a subcategory
    const dupGrocery = ledger.createCategory({
      name_en: 'Grocery',
      name_fa: 'خواربار',
      name_tr: 'Market',
      parent_id: null,
      flow_type: 'EXPENSE',
      monthly_budget: 2000,
    });
    const organic = ledger.createCategory({
      name_en: 'Organic Produce',
      name_fa: 'ارگانیک',
      name_tr: 'Organik',
      parent_id: dupGrocery.id,
      flow_type: 'EXPENSE',
      monthly_budget: 500,
    });

    // Cycle protection: cannot set dupGrocery's parent to its child `organic`
    expect(() => ledger.updateCategory(dupGrocery.id, { parent_id: organic.id })).toThrow();

    // Link a transaction, an entity default, and a subscription to dupGrocery
    const market = ledger.createEntity({
      name: 'Migros',
      entity_type: 'MERCHANT',
      default_category_id: dupGrocery.id,
    });
    ledger.createTransaction({
      tx_date: '2026-12-05',
      tx_type: 'EXPENSE',
      source_wallet_id: checking.id,
      entity_id: market.id,
      category_id: dupGrocery.id,
      original_amount: 450,
      original_currency: 'TRY',
      base_amount: 450,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
    });
    ledger.createRecurring({
      name: 'Weekly Box',
      wallet_id: checking.id,
      amount: 300,
      currency: 'TRY',
      billing_cycle: 'MONTHLY',
      next_renewal_date: '2027-01-01',
      auto_log: 1,
      category_id: dupGrocery.id,
      entity_id: market.id,
    });

    // Duplicate detector finds Groceries <-> Grocery
    const clusters = ledger.detectDuplicateCategories();
    expect(
      clusters.some(
        (cl) =>
          cl.categories.some((c) => c.id === groceries.id) &&
          cl.categories.some((c) => c.id === dupGrocery.id)
      )
    ).toBe(true);

    // Merge dupGrocery into groceries
    const mergeRes = ledger.mergeCategories([dupGrocery.id], groceries.id, { sumBudgets: true });
    expect(mergeRes.mergedCount).toBe(1);
    expect(mergeRes.reassignedTransactions).toBe(1);
    expect(mergeRes.reassignedEntities).toBe(1);
    expect(mergeRes.reassignedSubscriptions).toBe(1);
    expect(mergeRes.reparentedChildren).toBe(1);
    expect(mergeRes.target.monthly_budget).toBe(2000);

    // Verify child was reparented to groceries and stats updated
    const stats = ledger.listCategoriesWithStats();
    const updatedGroceries = stats.find((c) => c.id === groceries.id)!;
    const updatedOrganic = stats.find((c) => c.id === organic.id)!;
    expect(updatedGroceries.tx_count).toBe(1);
    expect(updatedGroceries.child_count).toBe(1);
    expect(updatedOrganic.parent_id).toBe(groceries.id);
    expect(stats.some((c) => c.id === dupGrocery.id)).toBe(false);

    // Safe delete with reassignment moves transactions cleanly
    const dining = ledger.listCategories().find((c) => c.name_en === 'Dining & Cafe')!;
    ledger.deleteCategory(groceries.id, dining.id);
    const txsAfterDelete = ledger.listTransactions({ categoryId: dining.id });
    expect(txsAfterDelete.length).toBe(1);
  });

  it('queries multi-dimensional reports (date, price range, subcategories, breakdowns) and exports XLSX, CSV, HTML, JSON, PDF', async () => {
    const ledger = createTestLedger();
    const checking = ledger.listWallets().find((w) => w.name === 'Main Checking')!;
    const usdSafe = ledger.listWallets().find((w) => w.name === 'USD Safe')!;
    const groceries = ledger.listCategories().find((c) => c.name_en === 'Groceries')!;
    const snacks = ledger.createCategory({
      name_en: 'Snacks',
      name_fa: 'تنقلات',
      name_tr: 'Atıştırmalık',
      parent_id: groceries.id,
      flow_type: 'EXPENSE',
    });
    const salary = ledger.listCategories().find((c) => c.name_en === 'Salary')!;
    const bim = ledger.createEntity({ name: 'BIM', entity_type: 'MERCHANT' });

    ledger.createTransaction({
      tx_date: '2026-10-10',
      tx_type: 'INCOME',
      source_wallet_id: checking.id,
      category_id: salary.id,
      original_amount: 50000,
      original_currency: 'TRY',
      base_amount: 50000,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
      notes: 'October salary',
    });
    ledger.createTransaction({
      tx_date: '2026-10-15',
      tx_type: 'EXPENSE',
      source_wallet_id: checking.id,
      entity_id: bim.id,
      category_id: groceries.id,
      original_amount: 1200,
      original_currency: 'TRY',
      base_amount: 1200,
      fx_rate_used: 1,
      fx_source: 'MANUAL',
      notes: 'Weekly groceries',
    });
    ledger.createTransaction({
      tx_date: '2026-11-02',
      tx_type: 'EXPENSE',
      source_wallet_id: usdSafe.id,
      entity_id: bim.id,
      category_id: snacks.id,
      original_amount: 20,
      original_currency: 'USD',
      base_amount: 690,
      fx_rate_used: 34.5,
      fx_source: 'MANUAL',
      notes: 'USD snacks',
    });

    // 1. Price range filter in base currency (500..2000 TRY)
    const priceFiltered = ledger.queryReport({ minAmount: 500, maxAmount: 2000, amountMode: 'BASE' });
    expect(priceFiltered.summary.total_count).toBe(2);
    expect(priceFiltered.summary.total_expense_base).toBe(1890);

    // 2. Price range filter in original currency (10..50)
    const origPriceFiltered = ledger.queryReport({
      minAmount: 10,
      maxAmount: 50,
      amountMode: 'ORIGINAL',
    });
    expect(origPriceFiltered.summary.total_count).toBe(1);
    expect(origPriceFiltered.rows[0].original_currency).toBe('USD');

    // 3. Date range + Parent category with includeSubcategories
    const catReport = ledger.queryReport({
      startDate: '2026-10-01',
      endDate: '2026-11-30',
      categoryIds: [groceries.id],
      includeSubcategories: true,
    });
    expect(catReport.summary.total_count).toBe(2);
    expect(catReport.byMonth.length).toBe(2);
    expect(catReport.byCurrency.length).toBe(2);

    // 4. Multi-format exports via ReportService
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jibam-report-test-'));
    let pdfHtmlReceived = '';
    try {
      const reportSvc = new ReportService(ledger, async (html, opts) => {
        pdfHtmlReceived = html;
        fs.writeFileSync(opts.destPath, '%PDF-1.4 mock', 'utf-8');
      });

      const xlsxPath = path.join(tmpDir, 'report.xlsx');
      const csvPath = path.join(tmpDir, 'report.csv');
      const htmlPath = path.join(tmpDir, 'report.html');
      const jsonPath = path.join(tmpDir, 'report.json');
      const pdfPath = path.join(tmpDir, 'report.pdf');

      const baseOpts = {
        title: 'Q4 Audit',
        filter: { startDate: '2026-10-01', endDate: '2026-11-30' },
      };

      const xlsxRes = await reportSvc.exportToFile(xlsxPath, { ...baseOpts, format: 'xlsx' });
      expect(xlsxRes.rowCount).toBe(3);
      const wb = XLSX.readFile(xlsxPath);
      expect(wb.SheetNames).toContain('Summary');
      expect(wb.SheetNames).toContain('Transactions');
      expect(wb.SheetNames).toContain('By Category');

      await reportSvc.exportToFile(csvPath, { ...baseOpts, format: 'csv' });
      const csvRaw = fs.readFileSync(csvPath, 'utf-8');
      expect(csvRaw.startsWith('\uFEFF')).toBe(true);
      expect(csvRaw).toContain('October salary');

      await reportSvc.exportToFile(htmlPath, { ...baseOpts, format: 'html' });
      const htmlRaw = fs.readFileSync(htmlPath, 'utf-8');
      expect(htmlRaw).toContain('Q4 Audit');
      expect(htmlRaw).toContain('Weekly groceries');

      await reportSvc.exportToFile(jsonPath, { ...baseOpts, format: 'json' });
      const parsedJson = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
      expect(parsedJson.summary.total_count).toBe(3);
      expect(parsedJson.byCategory.length).toBeGreaterThanOrEqual(3);

      await reportSvc.exportToFile(pdfPath, {
        ...baseOpts,
        format: 'pdf',
        orientation: 'landscape',
      });
      expect(fs.existsSync(pdfPath)).toBe(true);
      expect(pdfHtmlReceived).toContain('size: A4 landscape');
    } finally {
      ledger.db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
