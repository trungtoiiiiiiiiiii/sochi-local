const assert = require('node:assert');
const { parseVietnameseQuickInput } = require('./nlpParser');

async function run() {
  // 1. Unit tests for Vietnamese NLP quick input
  const nlpCases = [
    { input: 'ăn trưa bún bò 55k', type: 'expense', amount: 55000, cat: 'cat_food', wallet: 'wallet_bank' },
    { input: 'cafe highlands 65k momo', type: 'expense', amount: 65000, cat: 'cat_coffee', wallet: 'wallet_ewallet' },
    { input: 'nhận lương 22.5tr', type: 'income', amount: 22500000, cat: 'cat_salary', wallet: 'wallet_bank' },
    { input: 'đổ xăng 70k tiền mặt', type: 'expense', amount: 70000, cat: 'cat_transport', wallet: 'wallet_cash' },
    { input: 'mua áo khoác 1tr2', type: 'expense', amount: 1200000, cat: 'cat_shopping', wallet: 'wallet_bank' },
    { input: '+500k freelance thiết kế', type: 'income', amount: 500000, cat: 'cat_freelance', wallet: 'wallet_bank' }
  ];

  for (const tc of nlpCases) {
    const res = parseVietnameseQuickInput(tc.input);
    assert.ok(res, `Failed to parse: ${tc.input}`);
    assert.strictEqual(res.type, tc.type, `type mismatch for ${tc.input}`);
    assert.strictEqual(res.amount, tc.amount, `amount mismatch for ${tc.input}`);
    assert.strictEqual(res.category_id, tc.cat, `category mismatch for ${tc.input}: got ${res.category_id}`);
    assert.strictEqual(res.wallet_id, tc.wallet, `wallet mismatch for ${tc.input}`);
    console.log(`PASS NLP: "${tc.input}" -> ${res.type} ${res.amount} (${res.category_id}, ${res.wallet_id})`);
  }

  // 2. End-to-end API tests against live local server
  const base = 'http://localhost:3456';
  const post = (p, body) =>
    fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(
      async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(`${p} -> ${r.status}: ${d.error}`);
        return d;
      }
    );

  // Baseline expense before tests
  const beforeStats = await (await fetch(base + '/api/stats')).json();
  const baseExpense = beforeStats.total_expense;

  // Quick-parse & save
  const qp = await post('/api/quick-parse', { text: 'cơm trưa 45k', save: true });
  assert.strictEqual(qp.transaction.amount, 45000);

  // Internal wallet transfer (must NOT increase monthly expense!)
  const tr = await post('/api/transfers', {
    from_wallet_id: 'wallet_bank',
    to_wallet_id: 'wallet_cash',
    amount: 500000,
    note: 'Test rut tien mat'
  });
  const afterTransferStats = await (await fetch(base + '/api/stats')).json();
  assert.strictEqual(afterTransferStats.total_expense, baseExpense + 45000, 'Transfer must not inflate monthly expense!');
  assert.strictEqual(afterTransferStats.monthly_trend.length, 6, 'Expected 6-month trend');
  assert.ok(Array.isArray(afterTransferStats.insights) && afterTransferStats.insights.length > 0, 'Expected insights');

  // Savings goal create + contribute
  const goal = await post('/api/goals', { name: 'Test Du lich', target_amount: 5000000, current_amount: 1000000 });
  const contrib = await post(`/api/goals/${goal.goal.id}/contribute`, { amount: 500000 });
  assert.strictEqual(contrib.goal.current_amount, 1500000);

  // Recurring bill create + log
  const rec = await post('/api/recurring', {
    name: 'Test Netflix',
    type: 'expense',
    amount: 260000,
    category_id: 'cat_entertainment',
    wallet_id: 'wallet_card',
    day_of_month: 10
  });
  const recLogged = await post(`/api/recurring/${rec.item.id}/log`, {});
  assert.strictEqual(recLogged.transaction.amount, 260000);

  // Debt create + settle
  const debt = await post('/api/debts', { person_name: 'Test Minh', direction: 'lend', amount: 300000, note: 'Chia bill' });
  const settled = await post(`/api/debts/${debt.debt.id}/settle`, { record_transaction: true });
  assert.strictEqual(settled.debt.status, 'settled');
  assert.strictEqual(settled.transaction.type, 'income');

  // Cleanup all temporary test records
  await fetch(`${base}/api/transactions/${qp.transaction.id}`, { method: 'DELETE' });
  await fetch(`${base}/api/transactions/${recLogged.transaction.id}`, { method: 'DELETE' });
  await fetch(`${base}/api/transactions/${settled.transaction.id}`, { method: 'DELETE' });
  await fetch(`${base}/api/transfers/${tr.transfer.id}`, { method: 'DELETE' });
  await fetch(`${base}/api/goals/${goal.goal.id}`, { method: 'DELETE' });
  await fetch(`${base}/api/recurring/${rec.item.id}`, { method: 'DELETE' });
  await fetch(`${base}/api/debts/${debt.debt.id}`, { method: 'DELETE' });

  // 3. System features: Custom Category, Custom Wallet, Auto-Rules, Demo Data, Auto-Backup, PIN
  const cCat = await post('/api/categories', { name: 'Thú cưng Test', type: 'expense', color: '#ec4899' });
  assert.ok(cCat.category.id.startsWith('cat_custom_'));

  const cWal = await post('/api/wallets', { name: 'Techcombank Test', initial_balance: 1000000, color: '#2563eb' });
  assert.ok(cWal.wallet.id.startsWith('wallet_custom_'));

  const rule = await post('/api/rules', {
    keyword: 'CHU NHA MINH',
    category_id: 'cat_home',
    wallet_id: cWal.wallet.id,
    rename_note: 'Tiền thuê nhà hàng tháng'
  });
  const parsedWithRule = await post('/api/quick-parse', { text: 'CHU NHA MINH 4.5tr', save: false });
  assert.strictEqual(parsedWithRule.parsed.category_id, 'cat_home');
  assert.strictEqual(parsedWithRule.parsed.wallet_id, cWal.wallet.id);
  assert.strictEqual(parsedWithRule.parsed.note, 'Tiền thuê nhà hàng tháng');

  // Demo load & clean
  const demoLoaded = await post('/api/demo/load', {});
  assert.ok(demoLoaded.count >= 15);
  const bootDemo = await (await fetch(base + '/api/bootstrap')).json();
  assert.strictEqual(bootDemo.has_demo_data, true);
  assert.ok(bootDemo.backups.length >= 1, 'Expected automatic rolling backup');
  await post('/api/demo/clear', {});
  const bootClean = await (await fetch(base + '/api/bootstrap')).json();
  assert.strictEqual(bootClean.has_demo_data, false);

  // PIN set, verify pass/fail, then disable
  await fetch(base + '/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin_enabled: 'true', pin_code: '2468' })
  });
  const pinOk = await post('/api/pin/verify', { pin: '2468' });
  assert.strictEqual(pinOk.ok, true);
  const pinBad = await fetch(base + '/api/pin/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '0000' })
  });
  assert.strictEqual(pinBad.status, 401);
  await fetch(base + '/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin_enabled: 'false' })
  });

  // Clean custom test artifacts
  await fetch(`${base}/api/rules/${rule.rule.id}`, { method: 'DELETE' });
  await fetch(`${base}/api/categories/${cCat.category.id}`, { method: 'DELETE' });
  await fetch(`${base}/api/wallets/${cWal.wallet.id}`, { method: 'DELETE' });

  console.log('ALL FULL-SYSTEM E2E TESTS PASSED & CLEANED UP!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
