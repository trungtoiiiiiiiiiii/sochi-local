const express = require('express');
const os = require('os');
const path = require('path');
const QRCode = require('qrcode');
const db = require('./db');
const gmailScanner = require('./gmailScanner');
const notifier = require('./notifier');
const { parseVietnameseQuickInput } = require('./nlpParser');

const PORT = parseInt(process.env.PORT, 10) || 3456;
const HOST = '0.0.0.0';

const app = express();
app.use(express.json({ limit: '5mb' }));

// Discover best LAN IPv4 address for phone connection over Wi-Fi
function getLanAddresses() {
  const nets = os.networkInterfaces();
  const candidates = [];

  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      let score = 10;
      const lower = name.toLowerCase();
      if (/wi-fi|wifi|wlan|wireless/i.test(lower)) score += 30;
      else if (/ethernet|eth|en0/i.test(lower)) score += 20;
      if (/vethernet|wsl|hyper-v|virtual|vmware|vbox|docker|loopback|tailscale|zerotier/i.test(lower)) {
        score -= 40;
      }
      if (addr.address.startsWith('192.168.')) score += 15;
      else if (addr.address.startsWith('10.')) score += 10;
      else if (addr.address.startsWith('172.')) score += 5;

      candidates.push({ name, address: addr.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

function getPrimaryLanUrl() {
  const addrs = getLanAddresses();
  if (addrs.length > 0) {
    return `http://${addrs[0].address}:${PORT}`;
  }
  return `http://localhost:${PORT}`;
}

// Serve static frontend files
app.use(express.static(path.join(__dirname, '..', 'public')));

// --- SSE Real-time Stream ---
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, time: db.formatLocalDateTime() })}\n\n`);
  notifier.addSseClient(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
  });
});

// --- Bootstrap & Network Info ---
app.get('/api/bootstrap', async (req, res) => {
  try {
    const month = req.query.month || undefined;
    const lanList = getLanAddresses().map((a) => ({
      name: a.name,
      address: a.address,
      url: `http://${a.address}:${PORT}`
    }));
    const primaryUrl = getPrimaryLanUrl();
    const qrDataUrl = await QRCode.toDataURL(primaryUrl, {
      width: 240,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' }
    });

    const hasDemoData = Boolean(
      db.db.prepare("SELECT 1 FROM transactions WHERE source = 'demo' LIMIT 1").get()
    );

    res.json({
      categories: db.getCategories(),
      wallets: db.getWallets(),
      quick_templates: db.getQuickTemplates(),
      settings: db.getPublicSettings(),
      stats: db.getDashboardStats(month),
      pending: db.getPendingTransactions('pending'),
      goals: db.getSavingsGoals(),
      recurring: db.getRecurringItems(),
      debts: db.getDebts(),
      reimbursements: db.getReimbursements(),
      transfers: db.getWalletTransfers(30),
      auto_rules: db.getAutoRules(),
      backups: db.listAutoBackups(),
      has_demo_data: hasDemoData,
      network: {
        port: PORT,
        localhost_url: `http://localhost:${PORT}`,
        primary_lan_url: primaryUrl,
        lan_addresses: lanList,
        qr_data_url: qrDataUrl
      },
      gmail_scanning: gmailScanner.isScanning()
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Dashboard Stats ---
app.get('/api/stats', (req, res) => {
  try {
    res.json(db.getDashboardStats(req.query.month));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Transactions CRUD ---
app.get('/api/transactions', (req, res) => {
  try {
    const items = db.getTransactions({
      month: req.query.month,
      from_date: req.query.from_date,
      to_date: req.query.to_date,
      type: req.query.type,
      category_id: req.query.category_id,
      wallet_id: req.query.wallet_id,
      source: req.query.source,
      search: req.query.search,
      limit: req.query.limit
    });
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/transactions', (req, res) => {
  try {
    const tx = db.createTransaction(req.body);
    notifier.broadcast('data_changed', { reason: 'transaction_created', transaction: tx });
    res.status(201).json({ transaction: tx });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/transactions/:id', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const tx = db.updateTransaction(id, req.body);
    if (!tx) return res.status(404).json({ error: 'Không tìm thấy giao dịch' });
    notifier.broadcast('data_changed', { reason: 'transaction_updated', transaction: tx });
    res.json({ transaction: tx });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/transactions/:id', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const ok = db.deleteTransaction(id);
    if (!ok) return res.status(404).json({ error: 'Không tìm thấy giao dịch' });
    notifier.broadcast('data_changed', { reason: 'transaction_deleted', id });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/transactions/:id/classify', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const result = db.classifyTransaction(id, req.body || {});
    if (!result) return res.status(404).json({ error: 'Không tìm thấy giao dịch' });
    notifier.broadcast('data_changed', { reason: 'transaction_classified', transaction: result.transaction });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/transactions/:id/convert-to-transfer', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const result = db.convertTransactionToTransfer(id, req.body?.to_wallet_id, req.body?.note);
    if (!result) return res.status(404).json({ error: 'Không tìm thấy giao dịch' });
    notifier.broadcast('data_changed', { reason: 'transaction_converted_transfer', transfer: result.transfer });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- CSV Export ---
app.get('/api/transactions/export/csv', (req, res) => {
  try {
    const items = db.getTransactions({
      month: req.query.month,
      limit: 5000
    });
    const escapeCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const header = ['ID', 'Thời gian', 'Loại', 'Số tiền (VND)', 'Danh mục', 'Ví', 'Ghi chú', 'Nguồn', 'Ngân hàng'];
    const rows = items.map((t) => [
      t.id,
      t.occurred_at,
      t.type === 'income' ? 'Thu nhập' : 'Chi tiêu',
      t.amount,
      t.category_name || t.category_id,
      t.wallet_name || t.wallet_id,
      t.note,
      t.source,
      t.bank_name
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\r\n');
    const filename = `sochi-${req.query.month || 'all'}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Categories & Budgets ---
app.put('/api/categories/:id/budget', (req, res) => {
  try {
    const ok = db.updateCategoryBudget(req.params.id, req.body.budget_limit);
    if (!ok) return res.status(404).json({ error: 'Không tìm thấy danh mục' });
    notifier.broadcast('data_changed', { reason: 'budget_updated' });
    res.json({ ok: true, categories: db.getCategories() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Quick Templates ---
app.post('/api/templates', (req, res) => {
  try {
    const tpl = db.createQuickTemplate(req.body);
    notifier.broadcast('data_changed', { reason: 'template_created' });
    res.status(201).json({ template: tpl, quick_templates: db.getQuickTemplates() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/templates/:id', (req, res) => {
  try {
    db.deleteQuickTemplate(parseInt(req.params.id, 10));
    notifier.broadcast('data_changed', { reason: 'template_deleted' });
    res.json({ ok: true, quick_templates: db.getQuickTemplates() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Smart Vietnamese Natural-Language Quick Parse ---
app.post('/api/quick-parse', (req, res) => {
  try {
    const rawText = req.body?.text || '';
    const parsed = parseVietnameseQuickInput(rawText);
    if (!parsed) {
      return res.status(400).json({ error: 'Chưa nhận diện được số tiền (ví dụ: "ăn trưa 45k", "cafe 35k", "nhận lương 20tr")' });
    }
    const rule = db.applyAutoRules(rawText);
    if (rule) {
      parsed.category_id = rule.category_id || parsed.category_id;
      if (rule.wallet_id) parsed.wallet_id = rule.wallet_id;
      if (rule.rename_note) parsed.note = rule.rename_note;
    }
    if (req.body?.save) {
      const tx = db.createTransaction({
        ...parsed,
        source: 'quick'
      });
      notifier.broadcast('data_changed', { reason: 'quick_nlp_created', transaction: tx });
      return res.status(201).json({ parsed, transaction: tx });
    }
    res.json({ parsed });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Wallet Initial Balance & Internal Transfers ---
app.put('/api/wallets/:id/initial-balance', (req, res) => {
  try {
    const ok = db.updateWalletInitialBalance(req.params.id, req.body?.initial_balance);
    if (!ok) return res.status(404).json({ error: 'Không tìm thấy ví' });
    notifier.broadcast('data_changed', { reason: 'wallet_updated' });
    res.json({ ok: true, wallets: db.getWallets() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/transfers', (req, res) => {
  res.json({ items: db.getWalletTransfers(50) });
});

app.post('/api/transfers', (req, res) => {
  try {
    const tr = db.createWalletTransfer(req.body || {});
    notifier.broadcast('data_changed', { reason: 'transfer_created', transfer: tr });
    res.status(201).json({ transfer: tr });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/transfers/:id', (req, res) => {
  try {
    db.deleteWalletTransfer(parseInt(req.params.id, 10));
    notifier.broadcast('data_changed', { reason: 'transfer_deleted' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Savings Goals (Hũ tiết kiệm) ---
app.get('/api/goals', (req, res) => {
  res.json({ items: db.getSavingsGoals() });
});

app.post('/api/goals', (req, res) => {
  try {
    const goal = db.createSavingsGoal(req.body || {});
    notifier.broadcast('data_changed', { reason: 'goal_created' });
    res.status(201).json({ goal });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/goals/:id/contribute', (req, res) => {
  try {
    const goal = db.contributeSavingsGoal(parseInt(req.params.id, 10), req.body?.amount);
    if (!goal) return res.status(404).json({ error: 'Không tìm thấy hũ tiết kiệm' });
    notifier.broadcast('data_changed', { reason: 'goal_contributed' });
    res.json({ goal });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/goals/:id', (req, res) => {
  try {
    db.deleteSavingsGoal(parseInt(req.params.id, 10));
    notifier.broadcast('data_changed', { reason: 'goal_deleted' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Recurring Bills & Subscriptions ---
app.get('/api/recurring', (req, res) => {
  res.json({ items: db.getRecurringItems() });
});

app.post('/api/recurring', (req, res) => {
  try {
    const item = db.createRecurringItem(req.body || {});
    notifier.broadcast('data_changed', { reason: 'recurring_created' });
    res.status(201).json({ item });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/recurring/:id/log', (req, res) => {
  try {
    const result = db.logRecurringItem(parseInt(req.params.id, 10), req.body?.month);
    if (!result) return res.status(404).json({ error: 'Không tìm thấy khoản định kỳ' });
    notifier.broadcast('data_changed', { reason: 'recurring_logged', transaction: result.transaction });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/recurring/:id', (req, res) => {
  try {
    db.deleteRecurringItem(parseInt(req.params.id, 10));
    notifier.broadcast('data_changed', { reason: 'recurring_deleted' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Debts & Loans (Sổ Vay / Cho vay) ---
app.get('/api/debts', (req, res) => {
  res.json({ items: db.getDebts() });
});

app.post('/api/debts', (req, res) => {
  try {
    const debt = db.createDebt(req.body || {});
    notifier.broadcast('data_changed', { reason: 'debt_created' });
    res.status(201).json({ debt });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/debts/:id/pay', (req, res) => {
  try {
    const result = db.payDebt(
      parseInt(req.params.id, 10),
      req.body?.amount ? Number(req.body.amount) : null,
      req.body?.record_transaction !== false,
      req.body?.wallet_id || 'wallet_bank'
    );
    if (!result) return res.status(404).json({ error: 'Không tìm thấy khoản vay/nợ' });
    notifier.broadcast('data_changed', { reason: 'debt_paid' });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/debts/:id/settle', (req, res) => {
  try {
    const result = db.settleDebt(
      parseInt(req.params.id, 10),
      req.body?.record_transaction !== false,
      req.body?.wallet_id || 'wallet_bank'
    );
    if (!result) return res.status(404).json({ error: 'Không tìm thấy khoản vay/nợ' });
    notifier.broadcast('data_changed', { reason: 'debt_settled' });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/debts/:id', (req, res) => {
  try {
    db.deleteDebt(parseInt(req.params.id, 10));
    notifier.broadcast('data_changed', { reason: 'debt_deleted' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Reimbursements / Split Group Expenses (Ứng trước / Chia tiền nhóm) ---
app.get('/api/reimbursements', (req, res) => {
  res.json({ items: db.getReimbursements() });
});

app.post('/api/reimbursements', (req, res) => {
  try {
    const item = db.createReimbursement(req.body || {});
    notifier.broadcast('data_changed', { reason: 'reimbursement_created' });
    res.status(201).json({ item });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/reimbursements/members/:memberId/toggle', (req, res) => {
  try {
    const status = req.body?.status === 'pending' ? 'pending' : 'paid';
    const item = db.toggleReimbursementMember(
      parseInt(req.params.memberId, 10),
      status,
      req.body?.paid_wallet_id || null
    );
    if (!item) return res.status(404).json({ error: 'Không tìm thấy thành viên' });
    notifier.broadcast('data_changed', { reason: 'reimbursement_member_updated' });
    res.json({ item });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/reimbursements/:id/mark-all-paid', (req, res) => {
  try {
    const item = db.markAllReimbursementMembersPaid(
      parseInt(req.params.id, 10),
      req.body?.paid_wallet_id || null
    );
    if (!item) return res.status(404).json({ error: 'Không tìm thấy khoản ứng trước' });
    notifier.broadcast('data_changed', { reason: 'reimbursement_all_paid' });
    res.json({ item });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/reimbursements/:id', (req, res) => {
  try {
    db.deleteReimbursement(parseInt(req.params.id, 10));
    notifier.broadcast('data_changed', { reason: 'reimbursement_deleted' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Pending Gmail Inbox ---
app.get('/api/pending', (req, res) => {
  try {
    const status = req.query.status || 'pending';
    res.json({ items: db.getPendingTransactions(status) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/pending/:id/approve', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const body = req.body || {};
    const result = db.approvePendingTransaction(id, body);
    if (!result) return res.status(404).json({ error: 'Không tìm thấy mục chờ duyệt' });
    const kw = String(body.remember_keyword || '').trim();
    if (kw.length >= 2 && body.category_id) {
      const exists = db.getAutoRules().some((r) => r.keyword.toLowerCase() === kw.toLowerCase());
      if (!exists) {
        db.createAutoRule({
          keyword: kw,
          category_id: body.category_id,
          rename_note: String(body.note || '').trim().slice(0, 100)
        });
      }
    }
    notifier.broadcast('data_changed', { reason: 'pending_approved', transaction: result.transaction });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/pending/:id/dismiss', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const ok = db.dismissPendingTransaction(id);
    if (!ok) return res.status(404).json({ error: 'Không tìm thấy mục chờ duyệt' });
    notifier.broadcast('data_changed', { reason: 'pending_dismissed', id });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Gmail Scanner Controls ---
app.post('/api/gmail/test', async (req, res) => {
  try {
    const result = await gmailScanner.testGmailConnection(req.body.gmail_email, req.body.gmail_app_password);
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/gmail/scan', async (req, res) => {
  try {
    const result = await gmailScanner.scanGmailNow({ manual: true });
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/gmail/simulate', async (req, res) => {
  try {
    const preset = req.body?.preset !== undefined ? parseInt(req.body.preset, 10) : null;
    const result = await gmailScanner.simulateBankTransfer(Number.isNaN(preset) ? null : preset);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// --- Telegram Test ---
app.post('/api/telegram/test', async (req, res) => {
  try {
    const result = await notifier.testTelegram(req.body.telegram_bot_token, req.body.telegram_chat_id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// --- Settings ---
app.get('/api/settings', (req, res) => {
  res.json({ settings: db.getPublicSettings() });
});

app.put('/api/settings', (req, res) => {
  try {
    db.updateSettings(req.body || {});
    gmailScanner.restartPolling();
    const updated = db.getPublicSettings();
    notifier.broadcast('data_changed', { reason: 'settings_updated' });
    res.json({ ok: true, settings: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Backup & Restore ---
app.get('/api/backup/export', (req, res) => {
  const payload = db.exportBackup();
  const stamp = db.formatLocalDateTime().slice(0, 10);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="sochi-backup-${stamp}.json"`);
  res.send(JSON.stringify(payload, null, 2));
});

app.post('/api/backup/import', (req, res) => {
  try {
    const result = db.importBackup(req.body);
    notifier.broadcast('data_changed', { reason: 'backup_imported' });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/backup/auto-now', (req, res) => {
  const result = db.runAutoBackup();
  res.json({ ...result, backups: db.listAutoBackups() });
});

// --- Custom Categories & Wallets ---
app.post('/api/categories', (req, res) => {
  try {
    const cat = db.createCategory(req.body || {});
    notifier.broadcast('data_changed', { reason: 'category_created' });
    res.status(201).json({ category: cat, categories: db.getCategories() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/categories/:id', (req, res) => {
  try {
    db.deleteCategory(req.params.id);
    notifier.broadcast('data_changed', { reason: 'category_deleted' });
    res.json({ ok: true, categories: db.getCategories() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/wallets', (req, res) => {
  try {
    const wallet = db.createWallet(req.body || {});
    notifier.broadcast('data_changed', { reason: 'wallet_created' });
    res.status(201).json({ wallet, wallets: db.getWallets() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/wallets/:id', (req, res) => {
  try {
    db.deleteWallet(req.params.id);
    notifier.broadcast('data_changed', { reason: 'wallet_deleted' });
    res.json({ ok: true, wallets: db.getWallets() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Custom Auto-Rules Engine ---
app.get('/api/rules', (req, res) => {
  res.json({ items: db.getAutoRules() });
});

app.post('/api/rules', (req, res) => {
  try {
    const rule = db.createAutoRule(req.body || {});
    notifier.broadcast('data_changed', { reason: 'rule_created' });
    res.status(201).json({ rule, items: db.getAutoRules() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/rules/:id', (req, res) => {
  try {
    db.deleteAutoRule(parseInt(req.params.id, 10));
    notifier.broadcast('data_changed', { reason: 'rule_deleted' });
    res.json({ ok: true, items: db.getAutoRules() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- PIN Verification ---
app.post('/api/pin/verify', (req, res) => {
  const ok = db.verifyPin(req.body?.pin || '');
  if (!ok) return res.status(401).json({ ok: false, error: 'Mã PIN không chính xác' });
  res.json({ ok: true });
});

// --- 1-Click Demo Data Mode ---
app.post('/api/demo/load', (req, res) => {
  try {
    const result = db.loadDemoData();
    notifier.broadcast('data_changed', { reason: 'demo_loaded' });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/demo/clear', (req, res) => {
  try {
    db.clearDemoData();
    notifier.broadcast('data_changed', { reason: 'demo_cleared' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

const server = app.listen(PORT, HOST, () => {
  const primaryLan = getPrimaryLanUrl();
  console.log('\n======================================================');
  console.log('  SổChi Local — Web App Quản Lý Chi Tiêu Cá Nhân');
  console.log('======================================================');
  console.log(`  PC (Máy tính):    http://localhost:${PORT}`);
  console.log(`  Điện thoại (LAN): ${primaryLan}`);
  console.log(`  Dữ liệu SQLite:   ${db.DB_PATH}`);
  console.log('======================================================\n');

  gmailScanner.restartPolling();
  db.runAutoBackup();
  setInterval(() => db.runAutoBackup(), 12 * 60 * 60 * 1000);
});

process.on('uncaughtException', (err) => {
  console.error('[SoChi Warning] Uncaught exception:', err?.message || err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[SoChi Warning] Unhandled rejection:', reason?.message || reason);
});

process.on('SIGINT', () => {
  gmailScanner.stopPolling();
  server.close(() => process.exit(0));
});
