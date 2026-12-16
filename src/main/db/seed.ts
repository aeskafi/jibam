import Database from 'better-sqlite3';

export function seedDefaults(db: Database.Database): void {
  const settingsCount = db.prepare('SELECT COUNT(*) as c FROM settings').get() as { c: number };
  if (settingsCount.c === 0) {
    db.prepare(`
      INSERT INTO settings (id, base_currency, ui_language, calendar_system, smtp_config_json, backup_schedule)
      VALUES (1, 'TRY', 'en', 'GREGORIAN', '{}', 'NONE')
    `).run();
  }

  const catCount = db.prepare('SELECT COUNT(*) as c FROM categories').get() as { c: number };
  if (catCount.c === 0) {
    const insertCat = db.prepare(`
      INSERT INTO categories (name_en, name_fa, name_tr, parent_id, flow_type)
      VALUES (?, ?, ?, NULL, ?)
    `);
    const categories: Array<[string, string, string, 'EXPENSE' | 'INCOME']> = [
      ['Groceries', 'خواربار و سوپرمارکت', 'Market & Gıda', 'EXPENSE'],
      ['Dining & Cafe', 'رستوران و کافه', 'Yeme & İçme', 'EXPENSE'],
      ['Housing & Rent', 'مسکن و اجاره', 'Kira & Konut', 'EXPENSE'],
      ['Utilities & Bills', 'قبوض و اینترنت', 'Faturalar', 'EXPENSE'],
      ['Transportation', 'حمل و نقل', 'Ulaşım', 'EXPENSE'],
      ['Health & Pharmacy', 'بهداشت و درمان', 'Sağlık & Eczane', 'EXPENSE'],
      ['Shopping & Clothing', 'خرید و پوشاک', 'Alışveriş & Giyim', 'EXPENSE'],
      ['Subscriptions & Tech', 'اشتراک‌ها و فناوری', 'Abonelikler', 'EXPENSE'],
      ['Travel & Leisure', 'سفر و تفریح', 'Seyahat & Eğlence', 'EXPENSE'],
      ['Education', 'آموزش', 'Eğitim', 'EXPENSE'],
      ['Fees & Taxes', 'کارمزد و مالیات', 'Vergi & Komisyon', 'EXPENSE'],
      ['Other Expense', 'سایر هزینه‌ها', 'Diğer Giderler', 'EXPENSE'],
      ['Salary', 'حقوق و دستمزد', 'Maaş', 'INCOME'],
      ['Freelance & Consulting', 'پروژه و فریلنس', 'Serbest Çalışma', 'INCOME'],
      ['Investment & Interest', 'سود و سرمایه‌گذاری', 'Yatırım & Faiz', 'INCOME'],
      ['Gift & Refund', 'هدیه و بازگشت وجه', 'Hediye & İade', 'INCOME'],
      ['Other Income', 'سایر درآمدها', 'Diğer Gelirler', 'INCOME'],
    ];

    const tx = db.transaction(() => {
      for (const [en, fa, tr, flow] of categories) {
        insertCat.run(en, fa, tr, flow);
      }
    });
    tx();
  }

  const walletCount = db.prepare('SELECT COUNT(*) as c FROM wallets').get() as { c: number };
  if (walletCount.c === 0) {
    const insertWallet = db.prepare(`
      INSERT INTO wallets (name, type, base_currency, initial_balance, is_archived)
      VALUES (?, ?, ?, ?, 0)
    `);
    const tx = db.transaction(() => {
      insertWallet.run('Main Checking', 'CHECKING', 'TRY', 0);
      insertWallet.run('Cash Wallet', 'PHYSICAL_CASH', 'TRY', 0);
      insertWallet.run('USD Safe', 'MULTI_CURRENCY_SAFE', 'USD', 0);
      insertWallet.run('Credit Card', 'CREDIT_CARD', 'TRY', 0);
    });
    tx();
  }

  const fxCount = db.prepare('SELECT COUNT(*) as c FROM fx_rates_cache').get() as { c: number };
  if (fxCount.c === 0) {
    const insertFx = db.prepare(`
      INSERT OR IGNORE INTO fx_rates_cache (from_currency, to_currency, rate, fetched_at)
      VALUES (?, ?, ?, datetime('now'))
    `);
    // Baseline offline fallback rates so the app works immediately even on first offline launch
    const defaults: Array<[string, string, number]> = [
      ['USD', 'TRY', 34.5],
      ['EUR', 'TRY', 36.8],
      ['GBP', 'TRY', 43.9],
      ['TRY', 'USD', 0.029],
      ['EUR', 'USD', 1.066],
      ['USD', 'IRT', 70000],
      ['IRT', 'USD', 0.00001428],
      ['IRT', 'TRY', 0.000492],
      ['TRY', 'IRT', 2030],
    ];
    const tx = db.transaction(() => {
      for (const [from, to, rate] of defaults) {
        insertFx.run(from, to, rate);
      }
    });
    tx();
  }
}
