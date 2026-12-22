const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'sochi.db');
const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('expense', 'income')),
      icon TEXT NOT NULL,
      color TEXT NOT NULL,
      budget_limit INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS wallets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      icon TEXT NOT NULL,
      color TEXT NOT NULL,
      initial_balance INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK(type IN ('expense', 'income')),
      amount INTEGER NOT NULL CHECK(amount > 0),
      category_id TEXT NOT NULL,
      wallet_id TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      occurred_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      bank_name TEXT NOT NULL DEFAULT '',
      gmail_message_id TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_tx_occurred_at ON transactions(occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tx_type ON transactions(type);
    CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);

    CREATE TABLE IF NOT EXISTS pending_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_id TEXT UNIQUE NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      sender TEXT NOT NULL DEFAULT '',
      bank_name TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL CHECK(type IN ('expense', 'income')),
      amount INTEGER NOT NULL CHECK(amount > 0),
      suggested_category_id TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      raw_snippet TEXT NOT NULL DEFAULT '',
      occurred_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'dismissed')),
      transaction_id INTEGER DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_pending_status ON pending_transactions(status, occurred_at DESC);

    CREATE TABLE IF NOT EXISTS quick_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount > 0),
      type TEXT NOT NULL DEFAULT 'expense' CHECK(type IN ('expense', 'income')),
      category_id TEXT NOT NULL,
      wallet_id TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wallet_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_wallet_id TEXT NOT NULL,
      to_wallet_id TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount > 0),
      note TEXT NOT NULL DEFAULT '',
      occurred_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS savings_goals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      target_amount INTEGER NOT NULL CHECK(target_amount > 0),
      current_amount INTEGER NOT NULL DEFAULT 0,
      deadline TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#059669',
      icon TEXT NOT NULL DEFAULT 'sparkles',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS recurring_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'expense' CHECK(type IN ('expense', 'income')),
      amount INTEGER NOT NULL CHECK(amount > 0),
      category_id TEXT NOT NULL,
      wallet_id TEXT NOT NULL,
      day_of_month INTEGER NOT NULL DEFAULT 1 CHECK(day_of_month >= 1 AND day_of_month <= 31),
      last_logged_month TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS debts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      person_name TEXT NOT NULL,
      direction TEXT NOT NULL CHECK(direction IN ('lend', 'borrow')),
      amount INTEGER NOT NULL CHECK(amount > 0),
      note TEXT NOT NULL DEFAULT '',
      due_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'settled')),
      settled_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS auto_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword TEXT NOT NULL,
      category_id TEXT NOT NULL,
      wallet_id TEXT DEFAULT NULL,
      rename_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS reimbursements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      total_paid INTEGER NOT NULL CHECK(total_paid > 0),
      my_share INTEGER NOT NULL DEFAULT 0 CHECK(my_share >= 0),
      wallet_id TEXT NOT NULL DEFAULT 'wallet_bank',
      category_id TEXT NOT NULL DEFAULT 'cat_other_expense',
      source_transaction_id INTEGER DEFAULT NULL,
      occurred_at TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS reimbursement_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reimbursement_id INTEGER NOT NULL REFERENCES reimbursements(id) ON DELETE CASCADE,
      person_name TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount > 0),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'paid')),
      paid_at TEXT DEFAULT NULL,
      paid_wallet_id TEXT DEFAULT NULL
    );
  `);

  seedDefaults();
  ensureDebtColumnsAndExtraCategories();
  cleanupBankParserArtifacts();
}

function ensureDebtColumnsAndExtraCategories() {
  try {
    const cols = db.prepare('PRAGMA table_info(debts)').all().map((c) => c.name);
    if (!cols.includes('paid_amount')) {
      db.exec('ALTER TABLE debts ADD COLUMN paid_amount INTEGER NOT NULL DEFAULT 0;');
    }
    if (!cols.includes('category_id')) {
      db.exec('ALTER TABLE debts ADD COLUMN category_id TEXT DEFAULT NULL;');
    }
    const insertExtra = db.prepare(
      'INSERT OR IGNORE INTO categories (id, name, type, icon, color, budget_limit, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insertExtra.run('cat_vpbank_card', 'Trả thẻ tín dụng VPBank', 'expense', 'card', '#16a34a', 0, 11);
    insertExtra.run('cat_spaylater', 'Trả góp SPayLater', 'expense', 'bag', '#ee4d2d', 0, 12);
  } catch {}
}

function cleanupBankParserArtifacts() {
  try {
    db.exec(`
      UPDATE transactions
      SET note = TRIM(REPLACE(REPLACE(note, ' Tên ngân hàng hưởng', ''), ' Ngân hàng hưởng', ''))
      WHERE note LIKE '%Tên ngân hàng hưởng%' OR note LIKE '%Ngân hàng hưởng%';
      UPDATE pending_transactions
      SET note = TRIM(REPLACE(REPLACE(note, ' Tên ngân hàng hưởng', ''), ' Ngân hàng hưởng', ''))
      WHERE note LIKE '%Tên ngân hàng hưởng%' OR note LIKE '%Ngân hàng hưởng%';
    `);
  } catch {}
}

function seedDefaults() {
  const catCount = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c;
  if (catCount === 0) {
    const defaultCategories = [
      // Expense categories
      { id: 'cat_food', name: 'Ăn uống', type: 'expense', icon: 'utensils', color: '#f97316', budget_limit: 4000000, sort_order: 1 },
      { id: 'cat_coffee', name: 'Cà phê & Trà', type: 'expense', icon: 'coffee', color: '#a16207', budget_limit: 1000000, sort_order: 2 },
      { id: 'cat_transport', name: 'Di chuyển', type: 'expense', icon: 'car', color: '#3b82f6', budget_limit: 1500000, sort_order: 3 },
      { id: 'cat_shopping', name: 'Mua sắm', type: 'expense', icon: 'bag', color: '#ec4899', budget_limit: 2500000, sort_order: 4 },
      { id: 'cat_bills', name: 'Hóa đơn', type: 'expense', icon: 'bolt', color: '#eab308', budget_limit: 2000000, sort_order: 5 },
      { id: 'cat_home', name: 'Nhà cửa', type: 'expense', icon: 'home', color: '#6366f1', budget_limit: 0, sort_order: 6 },
      { id: 'cat_health', name: 'Sức khỏe', type: 'expense', icon: 'heart', color: '#ef4444', budget_limit: 1000000, sort_order: 7 },
      { id: 'cat_entertainment', name: 'Giải trí', type: 'expense', icon: 'film', color: '#8b5cf6', budget_limit: 1000000, sort_order: 8 },
      { id: 'cat_transfer', name: 'Chuyển khoản', type: 'expense', icon: 'send', color: '#0ea5e9', budget_limit: 0, sort_order: 9 },
      { id: 'cat_education', name: 'Học tập', type: 'expense', icon: 'book', color: '#14b8a6', budget_limit: 0, sort_order: 10 },
      { id: 'cat_other_expense', name: 'Chi khác', type: 'expense', icon: 'dots', color: '#64748b', budget_limit: 0, sort_order: 11 },
      // Income categories
      { id: 'cat_salary', name: 'Lương & Thưởng', type: 'income', icon: 'briefcase', color: '#10b981', budget_limit: 0, sort_order: 20 },
      { id: 'cat_freelance', name: 'Thu nhập phụ', type: 'income', icon: 'sparkles', color: '#06b6d4', budget_limit: 0, sort_order: 21 },
      { id: 'cat_invest', name: 'Đầu tư / Lãi', type: 'income', icon: 'chart', color: '#22c55e', budget_limit: 0, sort_order: 22 },
      { id: 'cat_other_income', name: 'Nhận tiền khác', type: 'income', icon: 'wallet', color: '#84cc16', budget_limit: 0, sort_order: 23 }
    ];
    const insertCat = db.prepare(
      'INSERT INTO categories (id, name, type, icon, color, budget_limit, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const c of defaultCategories) {
      insertCat.run(c.id, c.name, c.type, c.icon, c.color, c.budget_limit, c.sort_order);
    }
  }

  const walletCount = db.prepare('SELECT COUNT(*) AS c FROM wallets').get().c;
  if (walletCount === 0) {
    const defaultWallets = [
      { id: 'wallet_bank', name: 'Ngân hàng', icon: 'bank', color: '#2563eb', initial_balance: 0, sort_order: 1 },
      { id: 'wallet_cash', name: 'Tiền mặt', icon: 'cash', color: '#16a34a', initial_balance: 0, sort_order: 2 },
      { id: 'wallet_ewallet', name: 'Ví điện tử', icon: 'phone', color: '#db2777', initial_balance: 0, sort_order: 3 },
      { id: 'wallet_card', name: 'Thẻ tín dụng', icon: 'card', color: '#7c3aed', initial_balance: 0, sort_order: 4 }
    ];
    const insertWallet = db.prepare(
      'INSERT INTO wallets (id, name, icon, color, initial_balance, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const w of defaultWallets) {
      insertWallet.run(w.id, w.name, w.icon, w.color, w.initial_balance, w.sort_order);
    }
  }

  const tplCount = db.prepare('SELECT COUNT(*) AS c FROM quick_templates').get().c;
  if (tplCount === 0) {
    const defaultTemplates = [
      { label: 'Cà phê sáng', amount: 35000, type: 'expense', category_id: 'cat_coffee', wallet_id: 'wallet_bank', sort_order: 1 },
      { label: 'Ăn sáng', amount: 35000, type: 'expense', category_id: 'cat_food', wallet_id: 'wallet_cash', sort_order: 2 },
      { label: 'Ăn trưa', amount: 50000, type: 'expense', category_id: 'cat_food', wallet_id: 'wallet_bank', sort_order: 3 },
      { label: 'Đổ xăng', amount: 70000, type: 'expense', category_id: 'cat_transport', wallet_id: 'wallet_cash', sort_order: 4 },
      { label: 'Gửi xe', amount: 5000, type: 'expense', category_id: 'cat_transport', wallet_id: 'wallet_cash', sort_order: 5 },
      { label: 'Trà sữa', amount: 55000, type: 'expense', category_id: 'cat_coffee', wallet_id: 'wallet_ewallet', sort_order: 6 }
    ];
    const insertTpl = db.prepare(
      'INSERT INTO quick_templates (label, amount, type, category_id, wallet_id, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const t of defaultTemplates) {
      insertTpl.run(t.label, t.amount, t.type, t.category_id, t.wallet_id, t.sort_order);
    }
  }

  const defaultSettings = {
    monthly_budget: '0',
    gmail_enabled: 'false',
    gmail_email: '',
    gmail_app_password: '',
    gmail_poll_minutes: '2',
    gmail_lookback_days: '3',
    gmail_auto_approve: 'false',
    telegram_enabled: 'false',
    telegram_bot_token: '',
    telegram_chat_id: '',
    sound_enabled: 'true',
    pin_enabled: 'false',
    pin_hash: '',
    setup_dismissed: 'false',
    last_auto_backup: '',
    last_gmail_sync: '',
    last_gmail_status: 'Chưa cấu hình'
  };

  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v);
  }
}

function getAllSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const obj = {};
  for (const r of rows) {
    obj[r.key] = r.value;
  }
  return obj;
}

function getPublicSettings() {
  const s = getAllSettings();
  return {
    ...s,
    gmail_app_password_set: Boolean(s.gmail_app_password && s.gmail_app_password.trim().length > 0),
    gmail_app_password: '',
    telegram_bot_token_set: Boolean(s.telegram_bot_token && s.telegram_bot_token.trim().length > 0),
    telegram_bot_token: '',
    pin_set: Boolean(s.pin_hash && s.pin_hash.length > 0),
    pin_hash: ''
  };
}

function hashPin(pin) {
  return crypto.createHash('sha256').update(`sochi-pin:${String(pin)}`).digest('hex');
}

function verifyPin(pin) {
  const s = getAllSettings();
  if (s.pin_enabled !== 'true' || !s.pin_hash) return true;
  return hashPin(pin) === s.pin_hash;
}

function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    String(key),
    String(value ?? '')
  );
}

function updateSettings(updates) {
  const allowedKeys = new Set([
    'monthly_budget',
    'gmail_enabled',
    'gmail_email',
    'gmail_app_password',
    'gmail_poll_minutes',
    'gmail_lookback_days',
    'gmail_auto_approve',
    'telegram_enabled',
    'telegram_bot_token',
    'telegram_chat_id',
    'sound_enabled',
    'pin_enabled',
    'setup_dismissed',
    'last_auto_backup',
    'last_gmail_sync',
    'last_gmail_status'
  ]);
  for (const [key, value] of Object.entries(updates)) {
    if (key === 'pin_code') {
      const cleaned = String(value || '').trim();
      if (cleaned && cleaned !== '__KEEP__') {
        if (!/^\d{4,6}$/.test(cleaned)) {
          throw new Error('Mã PIN phải gồm 4 đến 6 chữ số');
        }
        setSetting('pin_hash', hashPin(cleaned));
      }
      continue;
    }
    if (!allowedKeys.has(key)) continue;
    // Keep existing secret if blank sentinel is sent
    if ((key === 'gmail_app_password' || key === 'telegram_bot_token') && value === '__KEEP__') {
      continue;
    }
    setSetting(key, value);
  }
}

function getCategories() {
  return db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, name ASC').all();
}

function getWallets() {
  return db.prepare('SELECT * FROM wallets ORDER BY sort_order ASC, name ASC').all();
}

function getQuickTemplates() {
  return db.prepare('SELECT * FROM quick_templates ORDER BY sort_order ASC, id ASC').all();
}

function formatLocalDateTime(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}

function getTransactions(filters = {}) {
  const where = [];
  const params = [];

  if (filters.month) {
    where.push("substr(t.occurred_at, 1, 7) = ?");
    params.push(filters.month);
  }
  if (filters.from_date) {
    where.push("substr(t.occurred_at, 1, 10) >= ?");
    params.push(filters.from_date);
  }
  if (filters.to_date) {
    where.push("substr(t.occurred_at, 1, 10) <= ?");
    params.push(filters.to_date);
  }
  if (filters.type && (filters.type === 'expense' || filters.type === 'income')) {
    where.push('t.type = ?');
    params.push(filters.type);
  }
  if (filters.category_id) {
    where.push('t.category_id = ?');
    params.push(filters.category_id);
  }
  if (filters.wallet_id) {
    where.push('t.wallet_id = ?');
    params.push(filters.wallet_id);
  }
  if (filters.source) {
    where.push('t.source = ?');
    params.push(filters.source);
  }
  if (filters.search) {
    where.push('(LOWER(t.note) LIKE ? OR LOWER(t.bank_name) LIKE ? OR LOWER(c.name) LIKE ?)');
    const q = `%${filters.search.toLowerCase()}%`;
    params.push(q, q, q);
  }

  const limit = Math.min(Math.max(parseInt(filters.limit, 10) || 200, 1), 1000);
  const sql = `
    SELECT t.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
           w.name AS wallet_name, w.icon AS wallet_icon, w.color AS wallet_color
    FROM transactions t
    LEFT JOIN categories c ON t.category_id = c.id
    LEFT JOIN wallets w ON t.wallet_id = w.id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY t.occurred_at DESC, t.id DESC
    LIMIT ?
  `;
  params.push(limit);
  return db.prepare(sql).all(...params);
}

function createTransaction(data) {
  const type = data.type === 'income' ? 'income' : 'expense';
  const amount = Math.round(Number(data.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Số tiền phải lớn hơn 0');
  }
  const categoryId = data.category_id || (type === 'income' ? 'cat_other_income' : 'cat_other_expense');
  const walletId = data.wallet_id || 'wallet_bank';
  const note = String(data.note || '').trim().slice(0, 300);
  const occurredAt = data.occurred_at ? String(data.occurred_at).replace('T', ' ').slice(0, 19) : formatLocalDateTime();
  const source = data.source || 'manual';
  const bankName = String(data.bank_name || '').trim().slice(0, 80);
  const gmailMessageId = data.gmail_message_id || null;

  const stmt = db.prepare(`
    INSERT INTO transactions (type, amount, category_id, wallet_id, note, occurred_at, source, bank_name, gmail_message_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(type, amount, categoryId, walletId, note, occurredAt, source, bankName, gmailMessageId);
  return getTransactionById(Number(info.lastInsertRowid));
}

function getTransactionById(id) {
  return db.prepare(`
    SELECT t.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
           w.name AS wallet_name, w.icon AS wallet_icon, w.color AS wallet_color
    FROM transactions t
    LEFT JOIN categories c ON t.category_id = c.id
    LEFT JOIN wallets w ON t.wallet_id = w.id
    WHERE t.id = ?
  `).get(id);
}

function updateTransaction(id, data) {
  const existing = getTransactionById(id);
  if (!existing) return null;

  const type = data.type === 'income' ? 'income' : data.type === 'expense' ? 'expense' : existing.type;
  const amount = data.amount !== undefined ? Math.round(Number(data.amount)) : existing.amount;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Số tiền phải lớn hơn 0');
  }
  const categoryId = data.category_id || existing.category_id;
  const walletId = data.wallet_id || existing.wallet_id;
  const note = data.note !== undefined ? String(data.note).trim().slice(0, 300) : existing.note;
  const occurredAt = data.occurred_at ? String(data.occurred_at).replace('T', ' ').slice(0, 19) : existing.occurred_at;

  db.prepare(`
    UPDATE transactions
    SET type = ?, amount = ?, category_id = ?, wallet_id = ?, note = ?, occurred_at = ?
    WHERE id = ?
  `).run(type, amount, categoryId, walletId, note, occurredAt, id);

  return getTransactionById(id);
}

function deleteTransaction(id) {
  const res = db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
  return res.changes > 0;
}

function classifyTransaction(id, data = {}) {
  const existing = getTransactionById(id);
  if (!existing) return null;

  const updated = updateTransaction(id, {
    note: data.note !== undefined ? data.note : existing.note,
    category_id: data.category_id || existing.category_id
  });

  let savedRule = null;
  const kw = String(data.remember_keyword || '').trim();
  if (kw.length >= 2 && data.category_id) {
    const existingRules = getAutoRules();
    const dup = existingRules.find((r) => r.keyword.toLowerCase() === kw.toLowerCase());
    if (!dup) {
      savedRule = createAutoRule({
        keyword: kw,
        category_id: data.category_id,
        rename_note: String(data.note || '').trim().slice(0, 100)
      });
    }
  }
  return { transaction: updated, rule: savedRule };
}

function convertTransactionToTransfer(id, toWalletId = 'wallet_card', customNote = '') {
  const existing = getTransactionById(id);
  if (!existing) return null;

  const fromId = existing.wallet_id || 'wallet_bank';
  let targetId = toWalletId || (fromId === 'wallet_card' ? 'wallet_bank' : 'wallet_card');
  if (targetId === fromId) {
    targetId = fromId === 'wallet_bank' ? 'wallet_cash' : 'wallet_bank';
  }

  const note = String(customNote || existing.note || 'Chuyển tiền nội bộ / Trả thẻ').trim().slice(0, 200);
  const transfer = createWalletTransfer({
    from_wallet_id: fromId,
    to_wallet_id: targetId,
    amount: existing.amount,
    note,
    occurred_at: existing.occurred_at
  });
  deleteTransaction(id);
  return { transfer, deleted_transaction_id: id };
}

function getDashboardStats(monthStr) {
  const now = new Date();
  const currentMonth = monthStr || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [yearNum, monthNum] = currentMonth.split('-').map(Number);
  const daysInMonth = new Date(yearNum, monthNum, 0).getDate();
  const isCurrentMonth = now.getFullYear() === yearNum && now.getMonth() + 1 === monthNum;
  const daysElapsed = isCurrentMonth ? Math.max(now.getDate(), 1) : daysInMonth;

  const totals = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS total_expense,
      COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS total_income,
      COUNT(*) AS tx_count
    FROM transactions
    WHERE substr(occurred_at, 1, 7) = ?
  `).get(currentMonth);

  // Previous month comparison
  const prevDate = new Date(yearNum, monthNum - 2, 1);
  const prevMonth = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
  const prevTotals = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS total_expense,
      COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS total_income
    FROM transactions
    WHERE substr(occurred_at, 1, 7) = ?
  `).get(prevMonth);

  // Today's spending
  const todayStr = formatLocalDateTime(now).slice(0, 10);
  const todayTotal = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS amount
    FROM transactions
    WHERE type = 'expense' AND substr(occurred_at, 1, 10) = ?
  `).get(todayStr).amount;

  // By category (expense)
  const byCategory = db.prepare(`
    SELECT c.id, c.name, c.icon, c.color, c.budget_limit,
           COALESCE(SUM(t.amount), 0) AS total,
           COUNT(t.id) AS count
    FROM categories c
    LEFT JOIN transactions t
      ON t.category_id = c.id
      AND t.type = 'expense'
      AND substr(t.occurred_at, 1, 7) = ?
    WHERE c.type = 'expense'
    GROUP BY c.id
    ORDER BY total DESC, c.sort_order ASC
  `).all(currentMonth);

  // Daily trend
  const dailyRows = db.prepare(`
    SELECT substr(occurred_at, 1, 10) AS day,
           COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS expense,
           COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS income
    FROM transactions
    WHERE substr(occurred_at, 1, 7) = ?
    GROUP BY substr(occurred_at, 1, 10)
    ORDER BY day ASC
  `).all(currentMonth);

  const dailyMap = new Map(dailyRows.map((r) => [r.day, r]));
  const dailySeries = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dayStr = `${currentMonth}-${String(d).padStart(2, '0')}`;
    const found = dailyMap.get(dayStr);
    dailySeries.push({
      day: dayStr,
      dayNum: d,
      expense: found ? found.expense : 0,
      income: found ? found.income : 0
    });
  }

  // Wallet balances (all-time net including internal wallet transfers & upfront advances/reimbursements)
  const walletBalances = db.prepare(`
    SELECT w.id, w.name, w.icon, w.color, w.initial_balance,
           w.initial_balance
           + COALESCE((SELECT SUM(amount) FROM transactions WHERE wallet_id = w.id AND type = 'income'), 0)
           - COALESCE((SELECT SUM(amount) FROM transactions WHERE wallet_id = w.id AND type = 'expense'), 0)
           + COALESCE((SELECT SUM(amount) FROM wallet_transfers WHERE to_wallet_id = w.id), 0)
           - COALESCE((SELECT SUM(amount) FROM wallet_transfers WHERE from_wallet_id = w.id), 0)
           - COALESCE((SELECT SUM(rm.amount) FROM reimbursement_members rm JOIN reimbursements r ON r.id = rm.reimbursement_id WHERE r.wallet_id = w.id), 0)
           + COALESCE((SELECT SUM(rm.amount) FROM reimbursement_members rm WHERE rm.status = 'paid' AND rm.paid_wallet_id = w.id), 0) AS balance,
           COALESCE((SELECT SUM(amount) FROM transactions WHERE wallet_id = w.id AND type = 'expense' AND substr(occurred_at, 1, 7) = ?), 0) AS month_expense
    FROM wallets w
    ORDER BY w.sort_order ASC
  `).all(currentMonth);

  // 6-Month Cashflow Trend (last 6 months ending at currentMonth)
  const monthlyTrend = [];
  for (let i = 5; i >= 0; i--) {
    const dt = new Date(yearNum, monthNum - 1 - i, 1);
    const mKey = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const row = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS expense,
        COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS income
      FROM transactions
      WHERE substr(occurred_at, 1, 7) = ?
    `).get(mKey);
    monthlyTrend.push({
      month: mKey,
      label: `T${dt.getMonth() + 1}`,
      expense: row.expense,
      income: row.income
    });
  }

  const settings = getAllSettings();
  const monthlyBudget = Number(settings.monthly_budget) || 0;
  const avgDailyExpense = Math.round(totals.total_expense / daysElapsed);
  const projectedExpense = isCurrentMonth ? Math.round(avgDailyExpense * daysInMonth) : totals.total_expense;
  const daysRemaining = isCurrentMonth ? Math.max(daysInMonth - now.getDate() + 1, 1) : 1;
  const budgetRemaining = Math.max(monthlyBudget - totals.total_expense, 0);
  const safeDailyAllowance = monthlyBudget > 0 ? Math.round(budgetRemaining / daysRemaining) : 0;
  const savingsRate =
    totals.total_income > 0
      ? Math.round(((totals.total_income - totals.total_expense) / totals.total_income) * 100)
      : null;

  // Count no-spend days up to elapsed days
  let noSpendDays = 0;
  for (let d = 0; d < daysElapsed && d < dailySeries.length; d++) {
    if (dailySeries[d].expense === 0) noSpendDays++;
  }

  // Upcoming recurring bills not yet logged for currentMonth
  const recurringAll = getRecurringItems();
  const dueRecurring = recurringAll.filter(
    (r) => r.active && r.last_logged_month !== currentMonth
  );

  // Open debts summary (using remaining unpaid balance)
  const openDebts = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN direction = 'lend' THEN MAX(amount - COALESCE(paid_amount, 0), 0) ELSE 0 END), 0) AS total_lend,
      COALESCE(SUM(CASE WHEN direction = 'borrow' THEN MAX(amount - COALESCE(paid_amount, 0), 0) ELSE 0 END), 0) AS total_borrow,
      COUNT(*) AS open_count
    FROM debts
    WHERE status = 'open'
  `).get();

  // Smart Financial Insights (synthesized rules like Monarch / YNAB / MISA)
  const insights = [];
  const fmtVnd = (n) => new Intl.NumberFormat('vi-VN').format(Math.round(n || 0)) + ' ₫';

  if (monthlyBudget > 0 && isCurrentMonth) {
    const budgetPct = Math.round((totals.total_expense / monthlyBudget) * 100);
    if (budgetPct >= 100) {
      insights.push({
        tone: 'danger',
        title: 'Đã vượt ngân sách tháng',
        text: `Chi tiêu đã chạm ${budgetPct}% hạn mức (${fmtVnd(totals.total_expense)} / ${fmtVnd(monthlyBudget)}). Hãy ưu tiên các khoản thiết yếu.`
      });
    } else if (budgetPct >= 80) {
      insights.push({
        tone: 'warn',
        title: `Sắp chạm ngân sách (${budgetPct}%)`,
        text: `Còn ${daysRemaining} ngày cuối tháng, mức chi an toàn mỗi ngày là ${fmtVnd(safeDailyAllowance)}.`
      });
    } else {
      insights.push({
        tone: 'good',
        title: `Hạn mức an toàn hôm nay: ${fmtVnd(safeDailyAllowance)}`,
        text: `Bạn đã dùng ${budgetPct}% ngân sách tháng và có ${noSpendDays} ngày không chi tiêu.`
      });
    }
  }

  const topCat = byCategory.find((c) => c.total > 0);
  if (topCat && totals.total_expense > 0) {
    const share = Math.round((topCat.total / totals.total_expense) * 100);
    insights.push({
      tone: share >= 45 ? 'warn' : 'info',
      title: `Chi nhiều nhất: ${topCat.name} (${share}%)`,
      text: `${fmtVnd(topCat.total)} qua ${topCat.count} giao dịch trong tháng ${monthNum}.`
    });
  }

  if (savingsRate !== null) {
    insights.push({
      tone: savingsRate >= 20 ? 'good' : savingsRate >= 0 ? 'info' : 'danger',
      title: `Tỷ lệ tiết kiệm: ${savingsRate}%`,
      text:
        savingsRate >= 20
          ? 'Rất tốt! Bạn đang giữ lại trên 20% thu nhập (đạt chuẩn quy tắc 50/30/20).'
          : savingsRate >= 0
          ? 'Đang dương dòng tiền. Mục tiêu lý tưởng theo quy tắc 50/30/20 là tiết kiệm từ 20% trở lên.'
          : 'Chi tiêu đang lớn hơn thu nhập tháng này, cần cân đối lại.'
    });
  }

  if (dueRecurring.length > 0) {
    const dueSum = dueRecurring.filter((r) => r.type === 'expense').reduce((a, b) => a + b.amount, 0);
    insights.push({
      tone: 'info',
      title: `${dueRecurring.length} khoản định kỳ chưa ghi tháng này`,
      text: dueSum > 0 ? `Tổng các hóa đơn cố định chờ ghi: ${fmtVnd(dueSum)}. Vào Kế hoạch để ghi 1 chạm.` : 'Vào mục Kế hoạch → Định kỳ để ghi nhanh.'
    });
  }

  // Pending reimbursements (upfront advances waiting for colleagues/friends to pay back)
  const pendingReimb = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS pending_amount, COUNT(*) AS pending_people
    FROM reimbursement_members
    WHERE status = 'pending'
  `).get();

  if (pendingReimb.pending_people > 0) {
    insights.unshift({
      tone: 'warn',
      title: `Đang ứng trước: ${fmtVnd(pendingReimb.pending_amount)}`,
      text: `Còn ${pendingReimb.pending_people} người chưa chuyển lại. Vào Kế hoạch → Ứng trước để đánh dấu đã nhận.`
    });
  }

  if (openDebts.open_count > 0) {
    insights.push({
      tone: 'info',
      title: `Sổ Vay/Nợ: ${openDebts.open_count} khoản đang mở`,
      text: `Cho vay: ${fmtVnd(openDebts.total_lend)} · Đang nợ: ${fmtVnd(openDebts.total_borrow)}.`
    });
  }

  const pendingCount = db.prepare("SELECT COUNT(*) AS c FROM pending_transactions WHERE status = 'pending'").get().c;

  // All expense items in currentMonth for "Tiền chi vào việc gì?" breakdown & inline tagging
  const monthExpenses = db.prepare(`
    SELECT t.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
           w.name AS wallet_name
    FROM transactions t
    LEFT JOIN categories c ON t.category_id = c.id
    LEFT JOIN wallets w ON t.wallet_id = w.id
    WHERE t.type = 'expense' AND substr(t.occurred_at, 1, 7) = ?
    ORDER BY t.occurred_at DESC, t.id DESC
    LIMIT 300
  `).all(currentMonth);

  const isUnclassifiedExpense = (t) => {
    const n = String(t.note || '').trim().toLowerCase();
    const isGenericNote =
      !n ||
      n === 'biên lai chuyển tiền qua tài khoản' ||
      n === 'giao dịch ngân hàng' ||
      /thanh toan qr$/i.test(n) ||
      /chuyen tien/i.test(n);
    return t.category_id === 'cat_transfer' || (t.category_id === 'cat_other_expense' && isGenericNote);
  };

  const unclassifiedExpenses = monthExpenses.filter(isUnclassifiedExpense);
  const unclassifiedAmount = unclassifiedExpenses.reduce((a, b) => a + b.amount, 0);

  return {
    month: currentMonth,
    prev_month: prevMonth,
    days_in_month: daysInMonth,
    days_elapsed: daysElapsed,
    days_remaining: daysRemaining,
    total_expense: totals.total_expense,
    total_income: totals.total_income,
    net_balance: totals.total_income - totals.total_expense,
    tx_count: totals.tx_count,
    prev_expense: prevTotals.total_expense,
    prev_income: prevTotals.total_income,
    today_expense: todayTotal,
    avg_daily_expense: avgDailyExpense,
    projected_expense: projectedExpense,
    monthly_budget: monthlyBudget,
    safe_daily_allowance: safeDailyAllowance,
    savings_rate: savingsRate,
    no_spend_days: noSpendDays,
    pending_count: pendingCount,
    by_category: byCategory,
    daily_series: dailySeries,
    monthly_trend: monthlyTrend,
    wallets: walletBalances,
    month_expenses: monthExpenses,
    unclassified_expenses: unclassifiedExpenses,
    unclassified_count: unclassifiedExpenses.length,
    unclassified_amount: unclassifiedAmount,
    upcoming_bills_count: dueRecurring.length,
    open_debts: openDebts,
    pending_reimbursements: pendingReimb,
    insights: insights.slice(0, 4)
  };
}

// Pending Gmail transactions
function findPendingByMessageId(messageId) {
  return db.prepare('SELECT * FROM pending_transactions WHERE message_id = ?').get(messageId);
}

function createPendingTransaction(data) {
  const existing = findPendingByMessageId(data.message_id);
  if (existing) return null;

  const stmt = db.prepare(`
    INSERT INTO pending_transactions (
      message_id, subject, sender, bank_name, type, amount,
      suggested_category_id, note, raw_snippet, occurred_at, status, transaction_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    data.message_id,
    String(data.subject || '').slice(0, 250),
    String(data.sender || '').slice(0, 150),
    String(data.bank_name || 'Ngân hàng').slice(0, 80),
    data.type === 'income' ? 'income' : 'expense',
    Math.round(Number(data.amount)),
    data.suggested_category_id || (data.type === 'income' ? 'cat_other_income' : 'cat_transfer'),
    String(data.note || '').slice(0, 300),
    String(data.raw_snippet || '').slice(0, 500),
    data.occurred_at || formatLocalDateTime(),
    data.status || 'pending',
    data.transaction_id || null
  );
  return db.prepare('SELECT * FROM pending_transactions WHERE id = ?').get(Number(info.lastInsertRowid));
}

function getPendingTransactions(status = 'pending') {
  const where = status === 'all' ? '' : 'WHERE p.status = ?';
  const sql = `
    SELECT p.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color
    FROM pending_transactions p
    LEFT JOIN categories c ON p.suggested_category_id = c.id
    ${where}
    ORDER BY p.occurred_at DESC, p.id DESC
    LIMIT 100
  `;
  return status === 'all' ? db.prepare(sql).all() : db.prepare(sql).all(status);
}

function approvePendingTransaction(id, overrides = {}) {
  const pending = db.prepare('SELECT * FROM pending_transactions WHERE id = ?').get(id);
  if (!pending) return null;
  if (pending.status === 'approved' && pending.transaction_id) {
    return { pending, transaction: getTransactionById(pending.transaction_id) };
  }

  const tx = createTransaction({
    type: overrides.type || pending.type,
    amount: overrides.amount || pending.amount,
    category_id: overrides.category_id || pending.suggested_category_id,
    wallet_id: overrides.wallet_id || 'wallet_bank',
    note: overrides.note !== undefined ? overrides.note : pending.note,
    occurred_at: overrides.occurred_at || pending.occurred_at,
    source: 'gmail',
    bank_name: pending.bank_name,
    gmail_message_id: pending.message_id
  });

  db.prepare("UPDATE pending_transactions SET status = 'approved', transaction_id = ? WHERE id = ?").run(tx.id, id);
  return {
    pending: db.prepare('SELECT * FROM pending_transactions WHERE id = ?').get(id),
    transaction: tx
  };
}

function dismissPendingTransaction(id) {
  const res = db.prepare("UPDATE pending_transactions SET status = 'dismissed' WHERE id = ?").run(id);
  return res.changes > 0;
}

function updateCategoryBudget(id, budgetLimit) {
  const val = Math.max(0, Math.round(Number(budgetLimit) || 0));
  const res = db.prepare('UPDATE categories SET budget_limit = ? WHERE id = ?').run(val, id);
  return res.changes > 0;
}

function createQuickTemplate(data) {
  const amount = Math.round(Number(data.amount));
  if (!data.label || !Number.isFinite(amount) || amount <= 0) {
    throw new Error('Tên mẫu và số tiền hợp lệ là bắt buộc');
  }
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM quick_templates').get().m;
  const info = db.prepare(
    'INSERT INTO quick_templates (label, amount, type, category_id, wallet_id, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    String(data.label).trim().slice(0, 40),
    amount,
    data.type === 'income' ? 'income' : 'expense',
    data.category_id || 'cat_food',
    data.wallet_id || 'wallet_bank',
    maxOrder + 1
  );
  return db.prepare('SELECT * FROM quick_templates WHERE id = ?').get(Number(info.lastInsertRowid));
}

function deleteQuickTemplate(id) {
  const res = db.prepare('DELETE FROM quick_templates WHERE id = ?').run(id);
  return res.changes > 0;
}

// --- Wallet Initial Balance & Transfers (Internal, does not inflate Expense/Income) ---
function updateWalletInitialBalance(id, initialBalance) {
  const val = Math.round(Number(initialBalance) || 0);
  const res = db.prepare('UPDATE wallets SET initial_balance = ? WHERE id = ?').run(val, id);
  return res.changes > 0;
}

function getWalletTransfers(limit = 50) {
  return db.prepare(`
    SELECT wt.*, wf.name AS from_wallet_name, wt2.name AS to_wallet_name
    FROM wallet_transfers wt
    LEFT JOIN wallets wf ON wt.from_wallet_id = wf.id
    LEFT JOIN wallets wt2 ON wt.to_wallet_id = wt2.id
    ORDER BY wt.occurred_at DESC, wt.id DESC
    LIMIT ?
  `).all(limit);
}

function createWalletTransfer(data) {
  const amount = Math.round(Number(data.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Số tiền chuyển phải lớn hơn 0');
  }
  const fromId = data.from_wallet_id;
  const toId = data.to_wallet_id;
  if (!fromId || !toId || fromId === toId) {
    throw new Error('Vui lòng chọn 2 ví khác nhau để chuyển tiền');
  }
  const note = String(data.note || '').trim().slice(0, 200);
  const occurredAt = data.occurred_at ? String(data.occurred_at).replace('T', ' ').slice(0, 19) : formatLocalDateTime();
  const info = db.prepare(
    'INSERT INTO wallet_transfers (from_wallet_id, to_wallet_id, amount, note, occurred_at) VALUES (?, ?, ?, ?, ?)'
  ).run(fromId, toId, amount, note, occurredAt);
  return db.prepare('SELECT * FROM wallet_transfers WHERE id = ?').get(Number(info.lastInsertRowid));
}

function deleteWalletTransfer(id) {
  const res = db.prepare('DELETE FROM wallet_transfers WHERE id = ?').run(id);
  return res.changes > 0;
}

// --- Savings Goals (Hũ tiết kiệm) ---
function getSavingsGoals() {
  return db.prepare('SELECT * FROM savings_goals ORDER BY id DESC').all();
}

function createSavingsGoal(data) {
  const name = String(data.name || '').trim().slice(0, 80);
  const target = Math.round(Number(data.target_amount));
  const current = Math.max(0, Math.round(Number(data.current_amount) || 0));
  if (!name || !Number.isFinite(target) || target <= 0) {
    throw new Error('Tên mục tiêu và số tiền mục tiêu hợp lệ là bắt buộc');
  }
  const info = db.prepare(
    'INSERT INTO savings_goals (name, target_amount, current_amount, deadline, color, icon) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    name,
    target,
    current,
    String(data.deadline || '').slice(0, 20),
    String(data.color || '#059669').slice(0, 20),
    String(data.icon || 'sparkles').slice(0, 30)
  );
  return db.prepare('SELECT * FROM savings_goals WHERE id = ?').get(Number(info.lastInsertRowid));
}

function contributeSavingsGoal(id, addAmount) {
  const delta = Math.round(Number(addAmount));
  if (!Number.isFinite(delta) || delta === 0) {
    throw new Error('Số tiền nạp không hợp lệ');
  }
  const goal = db.prepare('SELECT * FROM savings_goals WHERE id = ?').get(id);
  if (!goal) return null;
  const next = Math.max(0, goal.current_amount + delta);
  db.prepare('UPDATE savings_goals SET current_amount = ? WHERE id = ?').run(next, id);
  return db.prepare('SELECT * FROM savings_goals WHERE id = ?').get(id);
}

function deleteSavingsGoal(id) {
  const res = db.prepare('DELETE FROM savings_goals WHERE id = ?').run(id);
  return res.changes > 0;
}

// --- Recurring Bills & Subscriptions (Chi / Thu định kỳ) ---
function getRecurringItems() {
  return db.prepare(`
    SELECT r.*, c.name AS category_name, c.color AS category_color, c.icon AS category_icon,
           w.name AS wallet_name
    FROM recurring_items r
    LEFT JOIN categories c ON r.category_id = c.id
    LEFT JOIN wallets w ON r.wallet_id = w.id
    ORDER BY r.day_of_month ASC, r.id ASC
  `).all();
}

function createRecurringItem(data) {
  const name = String(data.name || '').trim().slice(0, 80);
  const amount = Math.round(Number(data.amount));
  const day = Math.min(Math.max(parseInt(data.day_of_month, 10) || 1, 1), 31);
  if (!name || !Number.isFinite(amount) || amount <= 0) {
    throw new Error('Tên khoản định kỳ và số tiền hợp lệ là bắt buộc');
  }
  const type = data.type === 'income' ? 'income' : 'expense';
  const info = db.prepare(`
    INSERT INTO recurring_items (name, type, amount, category_id, wallet_id, day_of_month)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    name,
    type,
    amount,
    data.category_id || (type === 'income' ? 'cat_salary' : 'cat_bills'),
    data.wallet_id || 'wallet_bank',
    day
  );
  return db.prepare('SELECT * FROM recurring_items WHERE id = ?').get(Number(info.lastInsertRowid));
}

function logRecurringItem(id, monthStr) {
  const item = db.prepare('SELECT * FROM recurring_items WHERE id = ?').get(id);
  if (!item) return null;
  const now = new Date();
  const targetMonth = monthStr || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const tx = createTransaction({
    type: item.type,
    amount: item.amount,
    category_id: item.category_id,
    wallet_id: item.wallet_id,
    note: `${item.name} (Định kỳ ${targetMonth})`,
    source: 'quick'
  });
  db.prepare('UPDATE recurring_items SET last_logged_month = ? WHERE id = ?').run(targetMonth, id);
  return { item: db.prepare('SELECT * FROM recurring_items WHERE id = ?').get(id), transaction: tx };
}

function deleteRecurringItem(id) {
  const res = db.prepare('DELETE FROM recurring_items WHERE id = ?').run(id);
  return res.changes > 0;
}

// --- Debts & Loans (Sổ Vay / Cho vay & Khoản đang nợ: Thẻ tín dụng, SPayLater...) ---
function getDebts() {
  return db
    .prepare(
      `SELECT d.*, MAX(d.amount - COALESCE(d.paid_amount, 0), 0) AS remaining_amount
       FROM debts d
       ORDER BY CASE WHEN d.status = 'open' THEN 0 ELSE 1 END,
                CASE WHEN d.due_date != '' THEN 0 ELSE 1 END,
                d.due_date ASC,
                d.id DESC`
    )
    .all();
}

function inferDebtCategory(personName, note, explicitCat) {
  if (explicitCat) return String(explicitCat);
  const s = `${personName || ''} ${note || ''}`.toLowerCase();
  if (/vpbank|vp\s*bank|thẻ tín dụng|the tin dung|credit/.test(s)) return 'cat_vpbank_card';
  if (/spaylater|spay|shopee\s*later|slater|shopee\s*paylater|trả góp shopee/.test(s)) return 'cat_spaylater';
  return 'cat_transfer';
}

function createDebt(data) {
  const person = String(data.person_name || '').trim().slice(0, 80);
  const amount = Math.round(Number(data.amount));
  const direction = data.direction === 'borrow' ? 'borrow' : 'lend';
  if (!person || !Number.isFinite(amount) || amount <= 0) {
    throw new Error('Tên khoản nợ/người và số tiền hợp lệ là bắt buộc');
  }
  const note = String(data.note || '').trim().slice(0, 200);
  const categoryId = direction === 'borrow' ? inferDebtCategory(person, note, data.category_id) : 'cat_other_income';
  const info = db.prepare(
    'INSERT INTO debts (person_name, direction, amount, paid_amount, category_id, note, due_date) VALUES (?, ?, ?, 0, ?, ?, ?)'
  ).run(
    person,
    direction,
    amount,
    categoryId,
    note,
    String(data.due_date || '').slice(0, 20)
  );
  return getDebts().find((d) => d.id === Number(info.lastInsertRowid));
}

function payDebt(id, payAmount, recordTransaction = true, walletId = 'wallet_bank') {
  const debt = db.prepare('SELECT * FROM debts WHERE id = ?').get(id);
  if (!debt) return null;
  if (debt.status === 'settled') return { debt: getDebts().find((d) => d.id === id), transaction: null };

  const currentPaid = Number(debt.paid_amount) || 0;
  const remaining = Math.max(debt.amount - currentPaid, 0);
  const pay = payAmount ? Math.min(Math.round(Number(payAmount)), remaining) : remaining;
  if (!Number.isFinite(pay) || pay <= 0) {
    throw new Error('Số tiền thanh toán phải lớn hơn 0');
  }

  let tx = null;
  if (recordTransaction) {
    const isLend = debt.direction === 'lend';
    const catId = isLend ? 'cat_other_income' : inferDebtCategory(debt.person_name, debt.note, debt.category_id);
    tx = createTransaction({
      type: isLend ? 'income' : 'expense',
      amount: pay,
      category_id: catId,
      wallet_id: walletId || 'wallet_bank',
      note: isLend
        ? `Thu nợ từ ${debt.person_name}${debt.note ? ' (' + debt.note + ')' : ''}`
        : `Thanh toán ${debt.person_name}${debt.note ? ' (' + debt.note + ')' : ''}`,
      source: 'manual'
    });
  }

  const nextPaid = currentPaid + pay;
  const isDone = nextPaid >= debt.amount;
  if (isDone) {
    db.prepare("UPDATE debts SET paid_amount = ?, status = 'settled', settled_at = ? WHERE id = ?").run(
      debt.amount,
      formatLocalDateTime(),
      id
    );
  } else {
    db.prepare('UPDATE debts SET paid_amount = ? WHERE id = ?').run(nextPaid, id);
  }

  return { debt: getDebts().find((d) => d.id === id), transaction: tx };
}

function settleDebt(id, recordTransaction = true, walletId = 'wallet_bank') {
  return payDebt(id, null, recordTransaction, walletId);
}

function deleteDebt(id) {
  const res = db.prepare('DELETE FROM debts WHERE id = ?').run(id);
  return res.changes > 0;
}

function exportBackup() {
  return {
    app: 'sochi-local',
    version: 2,
    exported_at: new Date().toISOString(),
    categories: getCategories(),
    wallets: getWallets(),
    quick_templates: getQuickTemplates(),
    transactions: db.prepare('SELECT * FROM transactions ORDER BY id ASC').all(),
    wallet_transfers: db.prepare('SELECT * FROM wallet_transfers ORDER BY id ASC').all(),
    savings_goals: getSavingsGoals(),
    recurring_items: db.prepare('SELECT * FROM recurring_items ORDER BY id ASC').all(),
    debts: getDebts(),
    reimbursements: getReimbursements()
  };
}

function importBackup(payload) {
  if (!payload || !Array.isArray(payload.transactions)) {
    throw new Error('File sao lưu không đúng định dạng');
  }
  let imported = 0;
  const insertTx = db.prepare(`
    INSERT INTO transactions (type, amount, category_id, wallet_id, note, occurred_at, source, bank_name, gmail_message_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const checkDup = db.prepare(
    'SELECT id FROM transactions WHERE occurred_at = ? AND amount = ? AND note = ? AND type = ? LIMIT 1'
  );

  for (const t of payload.transactions) {
    if (!t.amount || !t.occurred_at) continue;
    const dup = checkDup.get(t.occurred_at, Math.round(Number(t.amount)), t.note || '', t.type || 'expense');
    if (dup) continue;
    insertTx.run(
      t.type === 'income' ? 'income' : 'expense',
      Math.round(Number(t.amount)),
      t.category_id || 'cat_other_expense',
      t.wallet_id || 'wallet_bank',
      String(t.note || ''),
      String(t.occurred_at),
      t.source || 'manual',
      String(t.bank_name || ''),
      t.gmail_message_id || null
    );
    imported++;
  }
  return { imported };
}

// --- Custom Categories & Wallets ---
function createCategory(data) {
  const name = String(data.name || '').trim().slice(0, 40);
  if (!name) throw new Error('Tên danh mục không được để trống');
  const type = data.type === 'income' ? 'income' : 'expense';
  const id = `cat_custom_${Date.now().toString(36)}`;
  const icon = String(data.icon || 'sparkles').slice(0, 24);
  const color = String(data.color || '#059669').slice(0, 20);
  const budget = Math.max(0, Math.round(Number(data.budget_limit) || 0));
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 10) AS m FROM categories').get().m;
  db.prepare(
    'INSERT INTO categories (id, name, type, icon, color, budget_limit, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, name, type, icon, color, budget, maxOrder + 1);
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
}

function deleteCategory(id) {
  if (!String(id).startsWith('cat_custom_')) {
    throw new Error('Không thể xóa danh mục mặc định của hệ thống');
  }
  const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!cat) return false;
  const fallback = cat.type === 'income' ? 'cat_other_income' : 'cat_other_expense';
  db.prepare('UPDATE transactions SET category_id = ? WHERE category_id = ?').run(fallback, id);
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  return true;
}

function createWallet(data) {
  const name = String(data.name || '').trim().slice(0, 40);
  if (!name) throw new Error('Tên ví/tài khoản không được để trống');
  const id = `wallet_custom_${Date.now().toString(36)}`;
  const icon = String(data.icon || 'bank').slice(0, 24);
  const color = String(data.color || '#2563eb').slice(0, 20);
  const initBal = Math.round(Number(data.initial_balance) || 0);
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 4) AS m FROM wallets').get().m;
  db.prepare(
    'INSERT INTO wallets (id, name, icon, color, initial_balance, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, name, icon, color, initBal, maxOrder + 1);
  return db.prepare('SELECT * FROM wallets WHERE id = ?').get(id);
}

function deleteWallet(id) {
  if (!String(id).startsWith('wallet_custom_')) {
    throw new Error('Không thể xóa ví mặc định của hệ thống');
  }
  db.prepare("UPDATE transactions SET wallet_id = 'wallet_bank' WHERE wallet_id = ?").run(id);
  db.prepare('DELETE FROM wallets WHERE id = ?').run(id);
  return true;
}

// --- Custom Auto-Rules Engine (for Gmail & NLP Quick Input) ---
function getAutoRules() {
  return db.prepare(`
    SELECT r.*, c.name AS category_name, c.color AS category_color, w.name AS wallet_name
    FROM auto_rules r
    LEFT JOIN categories c ON r.category_id = c.id
    LEFT JOIN wallets w ON r.wallet_id = w.id
    ORDER BY r.id DESC
  `).all();
}

function createAutoRule(data) {
  const keyword = String(data.keyword || '').trim().slice(0, 80);
  if (!keyword || !data.category_id) {
    throw new Error('Từ khóa và danh mục đích là bắt buộc');
  }
  const info = db.prepare(
    'INSERT INTO auto_rules (keyword, category_id, wallet_id, rename_note) VALUES (?, ?, ?, ?)'
  ).run(
    keyword,
    String(data.category_id),
    data.wallet_id ? String(data.wallet_id) : null,
    String(data.rename_note || '').trim().slice(0, 120)
  );
  return db.prepare('SELECT * FROM auto_rules WHERE id = ?').get(Number(info.lastInsertRowid));
}

function deleteAutoRule(id) {
  const res = db.prepare('DELETE FROM auto_rules WHERE id = ?').run(id);
  return res.changes > 0;
}

function normalizeForMatch(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function applyAutoRules(text) {
  const normText = normalizeForMatch(text);
  if (!normText) return null;
  const rules = db.prepare('SELECT * FROM auto_rules ORDER BY id DESC').all();
  for (const r of rules) {
    const kw = normalizeForMatch(r.keyword);
    if (kw && normText.includes(kw)) {
      return {
        rule_id: r.id,
        category_id: r.category_id,
        wallet_id: r.wallet_id || null,
        rename_note: r.rename_note || ''
      };
    }
  }
  return null;
}

// --- Rolling Daily Auto-Backup (keeps last 14 snapshots) ---
function runAutoBackup() {
  try {
    const today = formatLocalDateTime().slice(0, 10);
    const filename = `sochi-auto-${today}.json`;
    const filePath = path.join(BACKUP_DIR, filename);
    const payload = exportBackup();
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
    setSetting('last_auto_backup', formatLocalDateTime());

    // Prune older snapshots beyond 14
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.startsWith('sochi-auto-') && f.endsWith('.json'))
      .sort()
      .reverse();
    for (const old of files.slice(14)) {
      try {
        fs.unlinkSync(path.join(BACKUP_DIR, old));
      } catch {}
    }
    return { ok: true, filename };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function listAutoBackups() {
  try {
    return fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .reverse()
      .slice(0, 14)
      .map((f) => {
        const st = fs.statSync(path.join(BACKUP_DIR, f));
        return { filename: f, size_kb: Math.max(1, Math.round(st.size / 1024)) };
      });
  } catch {
    return [];
  }
}

// --- 1-Click Realistic Demo Data (tagged source='demo' for clean removal) ---
function loadDemoData() {
  clearDemoData();
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const makeDate = (monthsAgo, day, hh = 12, mm = 15) => {
    const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, 1);
    const maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    const clamped = Math.min(day, monthsAgo === 0 ? Math.max(1, now.getDate()) : maxDay);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(clamped)} ${pad(hh)}:${pad(mm)}:00`;
  };

  const samples = [
    // Current month
    { m: 0, d: 1, type: 'income', amt: 24500000, cat: 'cat_salary', w: 'wallet_bank', note: 'Lương tháng này [Mẫu]' },
    { m: 0, d: 1, type: 'expense', amt: 4500000, cat: 'cat_home', w: 'wallet_bank', note: 'Tiền thuê nhà [Mẫu]' },
    { m: 0, d: 2, type: 'expense', amt: 620000, cat: 'cat_bills', w: 'wallet_ewallet', note: 'Hóa đơn điện & Internet [Mẫu]' },
    { m: 0, d: 2, type: 'expense', amt: 45000, cat: 'cat_coffee', w: 'wallet_bank', note: 'Highlands Coffee sáng [Mẫu]' },
    { m: 0, d: 2, type: 'expense', amt: 55000, cat: 'cat_food', w: 'wallet_cash', note: 'Cơm trưa văn phòng [Mẫu]' },
    { m: 0, d: 3, type: 'expense', amt: 320000, cat: 'cat_shopping', w: 'wallet_ewallet', note: 'Mua đồ siêu thị WinMart [Mẫu]' },
    { m: 0, d: 3, type: 'expense', amt: 75000, cat: 'cat_transport', w: 'wallet_cash', note: 'Đổ xăng Petrolimex [Mẫu]' },
    { m: 0, d: 4, type: 'expense', amt: 185000, cat: 'cat_food', w: 'wallet_bank', note: 'Ăn tối lẩu với bạn [Mẫu]' },
    { m: 0, d: 4, type: 'expense', amt: 35000, cat: 'cat_coffee', w: 'wallet_ewallet', note: 'Cà phê sữa đá [Mẫu]' },
    // 1 month ago
    { m: 1, d: 1, type: 'income', amt: 23000000, cat: 'cat_salary', w: 'wallet_bank', note: 'Lương tháng trước [Mẫu]' },
    { m: 1, d: 3, type: 'expense', amt: 4500000, cat: 'cat_home', w: 'wallet_bank', note: 'Tiền thuê nhà [Mẫu]' },
    { m: 1, d: 8, type: 'expense', amt: 2850000, cat: 'cat_food', w: 'wallet_bank', note: 'Tổng ăn uống tuần 1-2 [Mẫu]' },
    { m: 1, d: 14, type: 'expense', amt: 1450000, cat: 'cat_shopping', w: 'wallet_card', note: 'Shopee mua đồ gia dụng [Mẫu]' },
    { m: 1, d: 20, type: 'expense', amt: 950000, cat: 'cat_entertainment', w: 'wallet_bank', note: 'Xem phim CGV & đi chơi [Mẫu]' },
    { m: 1, d: 25, type: 'expense', amt: 880000, cat: 'cat_bills', w: 'wallet_ewallet', note: 'Điện nước & 4G [Mẫu]' },
    // 2 months ago
    { m: 2, d: 1, type: 'income', amt: 22500000, cat: 'cat_salary', w: 'wallet_bank', note: 'Lương [Mẫu]' },
    { m: 2, d: 10, type: 'income', amt: 2500000, cat: 'cat_freelance', w: 'wallet_bank', note: 'Dự án freelance nhỏ [Mẫu]' },
    { m: 2, d: 4, type: 'expense', amt: 4500000, cat: 'cat_home', w: 'wallet_bank', note: 'Tiền thuê nhà [Mẫu]' },
    { m: 2, d: 15, type: 'expense', amt: 3200000, cat: 'cat_food', w: 'wallet_cash', note: 'Ăn uống trong tháng [Mẫu]' },
    { m: 2, d: 22, type: 'expense', amt: 1800000, cat: 'cat_transport', w: 'wallet_bank', note: 'Đi lại & vé xe [Mẫu]' }
  ];

  for (const s of samples) {
    createTransaction({
      type: s.type,
      amount: s.amt,
      category_id: s.cat,
      wallet_id: s.w,
      note: s.note,
      occurred_at: makeDate(s.m, s.d, 10 + (s.d % 9), 15),
      source: 'demo'
    });
  }

  // Sample Goal, Recurring, Debt (marked with [Mẫu])
  createSavingsGoal({ name: 'Quỹ dự phòng 6 tháng [Mẫu]', target_amount: 30000000, current_amount: 12500000, color: '#059669' });
  createSavingsGoal({ name: 'Du lịch Đà Lạt [Mẫu]', target_amount: 6000000, current_amount: 3800000, color: '#4f46e5' });
  createRecurringItem({ name: 'Tiền thuê nhà [Mẫu]', type: 'expense', amount: 4500000, category_id: 'cat_home', wallet_id: 'wallet_bank', day_of_month: 1 });
  createRecurringItem({ name: 'Internet FPT [Mẫu]', type: 'expense', amount: 240000, category_id: 'cat_bills', wallet_id: 'wallet_ewallet', day_of_month: 10 });
  createDebt({ person_name: 'Minh Anh [Mẫu]', direction: 'lend', amount: 350000, note: 'Chia bill ăn tối' });

  return { count: samples.length };
}

function clearDemoData() {
  db.prepare("DELETE FROM transactions WHERE source = 'demo' OR note LIKE '%[Mẫu]%'").run();
  db.prepare("DELETE FROM savings_goals WHERE name LIKE '%[Mẫu]%'").run();
  db.prepare("DELETE FROM recurring_items WHERE name LIKE '%[Mẫu]%'").run();
  db.prepare("DELETE FROM debts WHERE person_name LIKE '%[Mẫu]%'").run();
  return { ok: true };
}

// --- Reimbursements / Split Group Expenses (Ứng trước / Chia tiền nhóm) ---
function getReimbursements() {
  const rows = db.prepare(`
    SELECT r.*, c.name AS category_name, c.color AS category_color, w.name AS wallet_name
    FROM reimbursements r
    LEFT JOIN categories c ON r.category_id = c.id
    LEFT JOIN wallets w ON r.wallet_id = w.id
    ORDER BY r.occurred_at DESC, r.id DESC
  `).all();

  const memberStmt = db.prepare(`
    SELECT m.*, w.name AS paid_wallet_name
    FROM reimbursement_members m
    LEFT JOIN wallets w ON m.paid_wallet_id = w.id
    WHERE m.reimbursement_id = ?
    ORDER BY CASE WHEN m.status = 'pending' THEN 0 ELSE 1 END, m.id ASC
  `);

  return rows.map((r) => {
    const members = memberStmt.all(r.id);
    const totalOwed = members.reduce((a, m) => a + m.amount, 0);
    const collectedAmount = members.filter((m) => m.status === 'paid').reduce((a, m) => a + m.amount, 0);
    const pendingAmount = totalOwed - collectedAmount;
    const pendingCount = members.filter((m) => m.status === 'pending').length;
    return {
      ...r,
      members,
      total_owed: totalOwed,
      collected_amount: collectedAmount,
      pending_amount: pendingAmount,
      pending_count: pendingCount
    };
  });
}

function createReimbursement(data) {
  const title = String(data.title || '').trim().slice(0, 120);
  const totalPaid = Math.round(Number(data.total_paid));
  const myShare = Math.max(0, Math.round(Number(data.my_share) || 0));
  const walletId = data.wallet_id || 'wallet_bank';
  const categoryId = data.category_id || 'cat_other_expense';
  const occurredAt = data.occurred_at ? String(data.occurred_at).replace('T', ' ').slice(0, 19) : formatLocalDateTime();
  const note = String(data.note || '').trim().slice(0, 250);
  const membersInput = Array.isArray(data.members) ? data.members : [];

  if (!title) throw new Error('Vui lòng nhập tên khoản ứng trước (vd: Mua quà đồng nghiệp)');
  if (!Number.isFinite(totalPaid) || totalPaid <= 0) throw new Error('Tổng số tiền ứng phải lớn hơn 0');
  if (myShare > totalPaid) throw new Error('Phần của bạn không thể lớn hơn tổng số tiền đã trả');

  const validMembers = membersInput
    .map((m) => ({
      person_name: String(m.person_name || '').trim().slice(0, 60),
      amount: Math.round(Number(m.amount) || 0)
    }))
    .filter((m) => m.person_name && m.amount > 0);

  if (validMembers.length === 0) {
    throw new Error('Cần ít nhất 1 người cần chuyển tiền lại');
  }

  let linkedTxId = data.source_transaction_id ? parseInt(data.source_transaction_id, 10) : null;

  if (linkedTxId) {
    const existing = getTransactionById(linkedTxId);
    if (existing) {
      if (myShare > 0) {
        const cleanNote = existing.note && existing.note.includes('Chia tiền')
          ? existing.note
          : `${title} (Phần của tôi · Chia tiền)`;
        updateTransaction(linkedTxId, {
          amount: myShare,
          category_id: categoryId,
          wallet_id: walletId,
          note: cleanNote
        });
      } else {
        deleteTransaction(linkedTxId);
        linkedTxId = null;
      }
    } else {
      linkedTxId = null;
    }
  } else if (myShare > 0) {
    const created = createTransaction({
      type: 'expense',
      amount: myShare,
      category_id: categoryId,
      wallet_id: walletId,
      note: `${title} (Phần của tôi · Chia tiền)`,
      occurred_at: occurredAt,
      source: 'manual'
    });
    linkedTxId = created.id;
  }

  const info = db.prepare(`
    INSERT INTO reimbursements (title, total_paid, my_share, wallet_id, category_id, source_transaction_id, occurred_at, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(title, totalPaid, myShare, walletId, categoryId, linkedTxId, occurredAt, note);

  const reimbId = Number(info.lastInsertRowid);
  const insertMember = db.prepare(
    'INSERT INTO reimbursement_members (reimbursement_id, person_name, amount, status) VALUES (?, ?, ?, ?)'
  );
  for (const m of validMembers) {
    insertMember.run(reimbId, m.person_name, m.amount, 'pending');
  }

  return getReimbursements().find((r) => r.id === reimbId);
}

function toggleReimbursementMember(memberId, nextStatus = 'paid', paidWalletId = null) {
  const member = db.prepare('SELECT * FROM reimbursement_members WHERE id = ?').get(memberId);
  if (!member) return null;
  const parent = db.prepare('SELECT * FROM reimbursements WHERE id = ?').get(member.reimbursement_id);
  const walletToUse = paidWalletId || parent?.wallet_id || 'wallet_bank';

  if (nextStatus === 'paid') {
    db.prepare("UPDATE reimbursement_members SET status = 'paid', paid_at = ?, paid_wallet_id = ? WHERE id = ?").run(
      formatLocalDateTime(),
      walletToUse,
      memberId
    );
  } else {
    db.prepare("UPDATE reimbursement_members SET status = 'pending', paid_at = NULL, paid_wallet_id = NULL WHERE id = ?").run(
      memberId
    );
  }
  return getReimbursements().find((r) => r.id === member.reimbursement_id);
}

function markAllReimbursementMembersPaid(reimbursementId, paidWalletId = null) {
  const parent = db.prepare('SELECT * FROM reimbursements WHERE id = ?').get(reimbursementId);
  if (!parent) return null;
  const walletToUse = paidWalletId || parent.wallet_id || 'wallet_bank';
  db.prepare(
    "UPDATE reimbursement_members SET status = 'paid', paid_at = COALESCE(paid_at, ?), paid_wallet_id = COALESCE(paid_wallet_id, ?) WHERE reimbursement_id = ? AND status = 'pending'"
  ).run(formatLocalDateTime(), walletToUse, reimbursementId);
  return getReimbursements().find((r) => r.id === reimbursementId);
}

function deleteReimbursement(id) {
  const res = db.prepare('DELETE FROM reimbursements WHERE id = ?').run(id);
  return res.changes > 0;
}

initSchema();

module.exports = {
  db,
  DB_PATH,
  BACKUP_DIR,
  formatLocalDateTime,
  getAllSettings,
  getPublicSettings,
  setSetting,
  updateSettings,
  verifyPin,
  getCategories,
  createCategory,
  deleteCategory,
  getWallets,
  createWallet,
  deleteWallet,
  getQuickTemplates,
  getTransactions,
  getTransactionById,
  createTransaction,
  updateTransaction,
  deleteTransaction,
  classifyTransaction,
  convertTransactionToTransfer,
  getDashboardStats,
  findPendingByMessageId,
  createPendingTransaction,
  getPendingTransactions,
  approvePendingTransaction,
  dismissPendingTransaction,
  updateCategoryBudget,
  createQuickTemplate,
  deleteQuickTemplate,
  updateWalletInitialBalance,
  getWalletTransfers,
  createWalletTransfer,
  deleteWalletTransfer,
  getSavingsGoals,
  createSavingsGoal,
  contributeSavingsGoal,
  deleteSavingsGoal,
  getRecurringItems,
  createRecurringItem,
  logRecurringItem,
  deleteRecurringItem,
  getDebts,
  createDebt,
  payDebt,
  settleDebt,
  deleteDebt,
  getReimbursements,
  createReimbursement,
  toggleReimbursementMember,
  markAllReimbursementMembersPaid,
  deleteReimbursement,
  getAutoRules,
  createAutoRule,
  deleteAutoRule,
  applyAutoRules,
  runAutoBackup,
  listAutoBackups,
  loadDemoData,
  clearDemoData,
  exportBackup,
  importBackup
};
