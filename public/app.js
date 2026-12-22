(() => {
  const ICONS = window.SOCHI_ICONS || {};

  const state = {
    view: window.innerWidth < 900 ? 'quick' : 'dashboard',
    month: getCurrentMonthStr(),
    categories: [],
    wallets: [],
    templates: [],
    settings: {},
    stats: null,
    pending: [],
    goals: [],
    recurring: [],
    debts: [],
    reimbursements: [],
    reimbDraftMembers: [{ person_name: '', amount: '' }],
    transfers: [],
    auto_rules: [],
    backups: [],
    has_demo_data: false,
    chartMode: 'daily',
    historyMode: 'items',
    historyPeriod: 'this_month',
    purposeFilter: 'all',
    purposeSort: 'amount',
    unclassifiedOpen: false,
    unclassifiedIdx: 0,
    expandedHistoryCats: new Set(),
    selectedCalendarDay: null,
    planTab: 'budgets',
    inboxFilter: 'pending',
    network: null,
    transactions: [],
    quick: {
      type: 'expense',
      amountStr: '0',
      categoryId: 'cat_food',
      walletId: 'wallet_bank',
      fromWalletId: 'wallet_bank',
      toWalletId: 'wallet_cash'
    },
    sse: null
  };

  // --- Helpers ---
  function $(id) {
    return document.getElementById(id);
  }

  function getIcon(name) {
    return ICONS[name] || ICONS.dots || '';
  }

  function hydrateIcons(root = document) {
    root.querySelectorAll('.icon-slot[data-icon]').forEach((el) => {
      el.innerHTML = getIcon(el.dataset.icon);
    });
  }

  function formatVnd(n) {
    return new Intl.NumberFormat('vi-VN').format(Math.round(Number(n) || 0)) + ' ₫';
  }

  function formatShortVnd(n) {
    const v = Math.abs(Number(n) || 0);
    if (v >= 1000000) return (v / 1000000).toFixed(v % 1000000 === 0 ? 0 : 1) + 'tr';
    if (v >= 1000) return Math.round(v / 1000) + 'k';
    return String(v);
  }

  function getCurrentMonthStr(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  function formatMonthLabel(monthStr) {
    const [y, m] = monthStr.split('-').map(Number);
    return `Tháng ${m} / ${y}`;
  }

  function shiftMonth(monthStr, delta) {
    const [y, m] = monthStr.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return getCurrentMonthStr(d);
  }

  function toDatetimeLocalValue(str) {
    if (!str) {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
    return str.replace(' ', 'T').slice(0, 16);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function cleanBankText(str) {
    return String(str || '')
      .replace(/\s+Tên ngân hàng hưởng\b/gi, '')
      .replace(/\s+Ngân hàng hưởng\b/gi, '')
      .replace(/\s+Số tài khoản hưởng\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseTransferMeta(note) {
    const cleaned = cleanBankText(note);
    if (!cleaned) {
      return { recipient: '', memo: '', cleanTitle: '', isGeneric: true };
    }
    const lower = cleaned.toLowerCase();
    if (
      lower === 'biên lai chuyển tiền qua tài khoản' ||
      lower === 'giao dịch ngân hàng' ||
      lower === 'chuyển khoản'
    ) {
      return { recipient: '', memo: cleaned, cleanTitle: '', isGeneric: true };
    }
    const parts = cleaned.split(/\s+—\s+/);
    if (parts.length >= 2) {
      const recipient = parts[0].trim();
      const memo = parts.slice(1).join(' — ').trim();
      const genericMemo = /^(thanh toan qr|chuyen tien|ck|chuyen khoan)/i.test(memo) || /chuyen tien/i.test(memo);
      return {
        recipient,
        memo,
        cleanTitle: genericMemo ? '' : memo,
        isGeneric: genericMemo
      };
    }
    const genericSingle = /chuyen tien|thanh toan qr|bien lai chuyen tien/i.test(lower);
    return {
      recipient: '',
      memo: cleaned,
      cleanTitle: cleaned,
      isGeneric: genericSingle
    };
  }

  function toast(message, type = 'info') {
    const stack = $('toast-stack');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(-6px)';
      el.style.transition = 'all 0.2s';
      setTimeout(() => el.remove(), 220);
    }, 3200);
  }

  function playChime() {
    if (state.settings.sound_enabled === 'false') return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const now = ctx.currentTime;
      [660, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.12);
        gain.gain.setValueAtTime(0.001, now + idx * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.12 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.12);
        osc.stop(now + idx * 0.12 + 0.26);
      });
    } catch {}
  }

  async function api(url, options = {}) {
    const opts = {
      headers: { 'Content-Type': 'application/json' },
      ...options
    };
    if (opts.body && typeof opts.body !== 'string') {
      opts.body = JSON.stringify(opts.body);
    }
    const resp = await fetch(url, opts);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || data.message || `Lỗi máy chủ (${resp.status})`);
    }
    return data;
  }

  // --- Theme & Color Palette ---
  function initTheme() {
    const saved = localStorage.getItem('sochi_theme') || 'light';
    document.documentElement.setAttribute('data-theme', saved);
    const savedPalette = localStorage.getItem('sochi_palette') || 'emerald';
    applyPalette(savedPalette, false);
  }

  function applyPalette(palette, save = true) {
    const valid = ['emerald', 'indigo', 'ocean', 'sunset', 'gold'];
    const chosen = valid.includes(palette) ? palette : 'emerald';
    document.documentElement.setAttribute('data-palette', chosen);
    if (save) localStorage.setItem('sochi_palette', chosen);

    document.querySelectorAll('[data-palette]').forEach((el) => {
      if (el.tagName === 'HTML') return;
      el.classList.toggle('active', el.dataset.palette === chosen);
    });
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('sochi_theme', next);
  }

  function initPrivacy() {
    const on = localStorage.getItem('sochi_privacy') === 'on';
    applyPrivacy(on, false);
  }

  function applyPrivacy(on, save = true) {
    document.documentElement.setAttribute('data-privacy', on ? 'on' : 'off');
    if (save) localStorage.setItem('sochi_privacy', on ? 'on' : 'off');
    ['privacy-toggle-btn', 'mobile-privacy-btn'].forEach((id) => {
      const btn = $(id);
      if (btn) btn.classList.toggle('privacy-active', on);
    });
  }

  function togglePrivacy() {
    const cur = document.documentElement.getAttribute('data-privacy') === 'on';
    applyPrivacy(!cur, true);
    toast(!cur ? 'Đã bật chế độ ẩn số tiền' : 'Đã hiện lại số tiền', 'info');
  }

  function checkPinLock() {
    const overlay = $('pin-lock-overlay');
    if (!overlay) return;
    const enabled = state.settings.pin_enabled === 'true' && state.settings.pin_set;
    const unlocked = sessionStorage.getItem('sochi_pin_unlocked') === '1';
    if (enabled && !unlocked) {
      overlay.classList.remove('hidden');
      setTimeout(() => $('pin-unlock-input')?.focus(), 80);
    } else {
      overlay.classList.add('hidden');
    }
  }

  // --- Navigation ---
  function switchView(viewName) {
    state.view = viewName;
    document.querySelectorAll('.view').forEach((sec) => sec.classList.add('hidden'));
    const target = $(`view-${viewName}`);
    if (target) target.classList.remove('hidden');

    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === viewName);
    });

    if (viewName === 'quick') {
      $('quick-datetime').value = toDatetimeLocalValue();
      renderQuickView();
    } else if (viewName === 'dashboard') {
      loadDashboard();
    } else if (viewName === 'transactions') {
      loadTransactions();
    } else if (viewName === 'inbox') {
      loadInbox();
    } else if (viewName === 'budgets') {
      renderBudgetsView();
    } else if (viewName === 'settings') {
      renderSettingsView();
    }
  }

  // --- Bootstrap & Data Loading ---
  async function loadBootstrap() {
    try {
      const data = await api(`/api/bootstrap?month=${encodeURIComponent(state.month)}`);
      state.categories = data.categories || [];
      state.wallets = data.wallets || [];
      state.templates = data.quick_templates || [];
      state.settings = data.settings || {};
      state.stats = data.stats;
      state.pending = data.pending || [];
      state.goals = data.goals || [];
      state.recurring = data.recurring || [];
      state.debts = data.debts || [];
      state.reimbursements = data.reimbursements || [];
      state.transfers = data.transfers || [];
      state.auto_rules = data.auto_rules || [];
      state.backups = data.backups || [];
      state.has_demo_data = Boolean(data.has_demo_data);
      state.network = data.network;

      checkPinLock();
      updatePendingBadges(state.pending.length);
      updateSyncStatusUI(data.gmail_scanning);
      populateFilterSelects();
      renderQuickView();
      renderDashboard();
      if (state.view === 'transactions') loadTransactions();
      if (state.view === 'inbox') loadInbox();
      if (state.view === 'budgets') renderBudgetsView();
      if (state.view === 'settings') renderSettingsView();
    } catch (err) {
      toast('Không tải được dữ liệu: ' + err.message, 'error');
    }
  }

  async function loadDashboard() {
    try {
      const [stats, txResp] = await Promise.all([
        api(`/api/stats?month=${encodeURIComponent(state.month)}`),
        api(`/api/transactions?month=${encodeURIComponent(state.month)}&limit=8`)
      ]);
      state.stats = stats;
      state.recentTransactions = txResp.items || [];
      updatePendingBadges(stats.pending_count || 0);
      renderDashboard();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function updatePendingBadges(count) {
    const sb = $('sidebar-pending-badge');
    const mb = $('mobile-pending-badge');
    const tc = $('tab-pending-count');
    [sb, mb].forEach((el) => {
      if (!el) return;
      el.textContent = String(count);
      el.classList.toggle('hidden', count <= 0);
    });
    if (tc) tc.textContent = String(count);
  }

  function updateSyncStatusUI(syncing = false, customMsg = null, isError = false) {
    const dot = $('sidebar-sync-dot');
    const text = $('sidebar-sync-text');
    const inboxDot = $('inbox-sync-dot');
    const inboxTitle = $('inbox-sync-title');
    const inboxDetail = $('inbox-sync-detail');

    const enabled = state.settings.gmail_enabled === 'true';
    const statusText = customMsg || state.settings.last_gmail_status || (enabled ? 'Gmail đang bật' : 'Gmail chưa bật');
    const lastSync = state.settings.last_gmail_sync ? `Lần cuối: ${state.settings.last_gmail_sync}` : '';

    let dotClass = '';
    if (syncing) dotClass = 'syncing';
    else if (isError) dotClass = 'error';
    else if (enabled && state.settings.gmail_email) dotClass = 'ok';

    if (dot) dot.className = `status-dot ${dotClass}`;
    if (text) text.textContent = syncing ? 'Đang quét Gmail...' : statusText;
    if (inboxDot) inboxDot.className = `status-dot large ${dotClass}`;
    if (inboxTitle) {
      inboxTitle.textContent = enabled && state.settings.gmail_email
        ? `Đang theo dõi: ${state.settings.gmail_email}`
        : 'Chưa bật quét Gmail tự động';
    }
    if (inboxDetail) {
      inboxDetail.textContent = enabled && state.settings.gmail_email
        ? `${statusText}${lastSync ? ' · ' + lastSync : ''} · Quét mỗi ${state.settings.gmail_poll_minutes || 2} phút`
        : 'Vào Cài đặt để kết nối Gmail bằng App Password trong 1 phút, hoặc bấm "Giả lập email ngân hàng" để thử ngay!';
    }
  }

  // --- Quick Entry View ---
  function renderQuickView() {
    // Segmented buttons
    document.querySelectorAll('#quick-type-toggle .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.type === state.quick.type);
    });

    const isTransfer = state.quick.type === 'transfer';
    const signEl = $('quick-amount-sign');
    signEl.textContent = isTransfer ? '⇄' : state.quick.type === 'income' ? '+' : '-';
    signEl.classList.toggle('income', state.quick.type === 'income');

    const amountBox = $('quick-amount-box');
    if (amountBox) amountBox.setAttribute('data-mode', state.quick.type);

    const submitBtn = $('quick-submit-btn');
    submitBtn.textContent = isTransfer
      ? 'Chuyển giữa 2 ví'
      : state.quick.type === 'income'
      ? 'Lưu thu nhập'
      : 'Lưu chi tiêu';
    submitBtn.classList.toggle('income-mode', state.quick.type === 'income');
    submitBtn.classList.toggle('transfer-mode', isTransfer);

    // Toggle transfer vs regular entry controls
    $('quick-transfer-box').classList.toggle('hidden', !isTransfer);
    $('quick-wallet-pills').classList.toggle('hidden', isTransfer);
    $('quick-templates-strip').classList.toggle('hidden', isTransfer);
    $('quick-category-grid').classList.toggle('hidden', isTransfer);

    if (isTransfer) {
      const wOpts = state.wallets.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('');
      const fromSel = $('quick-from-wallet');
      const toSel = $('quick-to-wallet');
      fromSel.innerHTML = wOpts;
      toSel.innerHTML = wOpts;
      fromSel.value = state.quick.fromWalletId;
      toSel.value = state.quick.toWalletId;
      const badge = $('quick-selected-cat-badge');
      badge.textContent = 'Chuyển ví nội bộ';
      badge.style.background = 'var(--info-soft)';
      badge.style.color = 'var(--info)';
      updateQuickAmountDisplay();
      return;
    }

    // Ensure valid category for current type
    const filteredCats = state.categories.filter((c) => c.type === state.quick.type);
    if (!filteredCats.some((c) => c.id === state.quick.categoryId) && filteredCats.length > 0) {
      state.quick.categoryId = filteredCats[0].id;
    }

    const activeCat = filteredCats.find((c) => c.id === state.quick.categoryId);
    if (activeCat) {
      const badge = $('quick-selected-cat-badge');
      badge.textContent = activeCat.name;
      badge.style.background = activeCat.color + '24';
      badge.style.color = activeCat.color;
    }

    // Wallets pills
    $('quick-wallet-pills').innerHTML = state.wallets
      .map(
        (w) => `
        <button type="button" class="wallet-pill ${w.id === state.quick.walletId ? 'active' : ''}" data-wallet="${esc(w.id)}">
          ${esc(w.name)}
        </button>`
      )
      .join('');

    // Templates strip with category color dot
    const catColorMap = new Map(state.categories.map((c) => [c.id, c.color]));
    $('quick-templates-list').innerHTML = state.templates
      .map(
        (t) => `
        <button type="button" class="tpl-chip" data-tpl-id="${t.id}">
          <span class="tpl-chip-dot" style="background:${esc(catColorMap.get(t.category_id) || 'var(--primary)')}"></span>
          <span>${esc(t.label)}</span>
          <span class="tpl-chip-amt">${formatShortVnd(t.amount)}</span>
        </button>`
      )
      .join('');

    // Category grid with per-category pastel color tint
    $('quick-category-grid').innerHTML = filteredCats
      .map(
        (c) => `
        <button
          type="button"
          class="cat-tile ${c.id === state.quick.categoryId ? 'active' : ''}"
          data-cat="${esc(c.id)}"
          style="--tile-color:${esc(c.color)};--tile-bg:${esc(c.color)}1a;--tile-shadow:${esc(c.color)}55"
        >
          <div class="cat-tile-icon" style="background:linear-gradient(135deg,${esc(c.color)},${esc(c.color)}cc)">${getIcon(c.icon)}</div>
          <span>${esc(c.name)}</span>
        </button>`
      )
      .join('');

    updateQuickAmountDisplay();
  }

  function updateQuickAmountDisplay() {
    const num = parseInt(state.quick.amountStr, 10) || 0;
    $('quick-amount-input').value = new Intl.NumberFormat('vi-VN').format(num);
  }

  function handleNumpadKey(key) {
    let s = state.quick.amountStr;
    if (key === 'clear') {
      s = '0';
    } else if (key === 'backspace') {
      s = s.length <= 1 ? '0' : s.slice(0, -1);
    } else if (key === '000') {
      if (s !== '0' && s.length <= 9) s = s + '000';
    } else if (/^\d$/.test(key)) {
      if (s === '0') s = key;
      else if (s.length < 11) s = s + key;
    }
    state.quick.amountStr = s;
    updateQuickAmountDisplay();
  }

  function addQuickChipAmount(delta) {
    const cur = parseInt(state.quick.amountStr, 10) || 0;
    state.quick.amountStr = String(cur + delta);
    updateQuickAmountDisplay();
  }

  async function submitQuickTransaction() {
    const amount = parseInt(state.quick.amountStr, 10) || 0;
    if (amount <= 0) {
      toast('Vui lòng nhập số tiền lớn hơn 0', 'error');
      return;
    }
    const btn = $('quick-submit-btn');
    btn.disabled = true;
    try {
      const dtVal = $('quick-datetime').value;
      const occurredAt = dtVal ? dtVal.replace('T', ' ') + ':00' : undefined;

      if (state.quick.type === 'transfer') {
        const fromId = $('quick-from-wallet').value;
        const toId = $('quick-to-wallet').value;
        await api('/api/transfers', {
          method: 'POST',
          body: {
            from_wallet_id: fromId,
            to_wallet_id: toId,
            amount,
            note: $('quick-note-input').value.trim(),
            occurred_at: occurredAt
          }
        });
        state.quick.amountStr = '0';
        $('quick-note-input').value = '';
        updateQuickAmountDisplay();
        toast(`⇄ Đã chuyển ${formatVnd(amount)} giữa 2 ví`, 'success');
        loadBootstrap();
        return;
      }

      await api('/api/transactions', {
        method: 'POST',
        body: {
          type: state.quick.type,
          amount,
          category_id: state.quick.categoryId,
          wallet_id: state.quick.walletId,
          note: $('quick-note-input').value.trim(),
          occurred_at: occurredAt,
          source: 'manual'
        }
      });
      state.quick.amountStr = '0';
      $('quick-note-input').value = '';
      $('quick-datetime').value = toDatetimeLocalValue();
      updateQuickAmountDisplay();
      toast(`Đã lưu ${state.quick.type === 'income' ? '+' : '-'}${formatVnd(amount)}`, 'success');
      loadDashboard();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function logFromTemplate(tplId) {
    const tpl = state.templates.find((t) => t.id === tplId);
    if (!tpl) return;
    try {
      await api('/api/transactions', {
        method: 'POST',
        body: {
          type: tpl.type,
          amount: tpl.amount,
          category_id: tpl.category_id,
          wallet_id: tpl.wallet_id,
          note: tpl.label,
          source: 'quick'
        }
      });
      toast(`⚡ Ghi nhanh: ${tpl.label} (${formatVnd(tpl.amount)})`, 'success');
      loadDashboard();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // --- Dashboard View ---
  function renderDashboard() {
    const s = state.stats;
    if (!s) return;

    $('current-month-label').textContent = formatMonthLabel(state.month);
    $('kpi-expense').textContent = formatVnd(s.total_expense);
    $('kpi-income').textContent = formatVnd(s.total_income);
    const kpiNetEl = $('kpi-net');
    kpiNetEl.textContent = (s.net_balance >= 0 ? '+' : '') + formatVnd(s.net_balance);
    kpiNetEl.classList.toggle('is-neg', s.net_balance < 0);
    kpiNetEl.classList.toggle('is-pos', s.net_balance >= 0);
    $('kpi-avg-day').textContent = formatVnd(s.avg_daily_expense);
    $('kpi-projected').textContent = `Dự báo cả tháng: ${formatVnd(s.projected_expense)}`;
    $('kpi-income-compare').textContent = `${s.tx_count} giao dịch trong tháng`;

    let expCompare = `Hôm nay: ${formatVnd(s.today_expense)}`;
    if (s.prev_expense > 0) {
      const diffPct = Math.round(((s.total_expense - s.prev_expense) / s.prev_expense) * 100);
      expCompare += ` · ${diffPct >= 0 ? '+' : ''}${diffPct}% so với tháng trước`;
    }
    $('kpi-expense-compare').textContent = expCompare;

    // Pending callout
    const callout = $('dash-pending-callout');
    if (s.pending_count > 0) {
      callout.classList.remove('hidden');
      $('dash-pending-title').textContent = `Có ${s.pending_count} giao dịch ngân hàng mới từ Gmail đang chờ duyệt`;
    } else {
      callout.classList.add('hidden');
    }

    // Welcome / Demo Banner
    renderWelcomeAndDemo(s);

    // Smart Insights Strip
    renderInsights(s.insights || []);

    // Monthly budget card
    const budget = s.monthly_budget || 0;
    const budgetCard = $('dash-budget-card');
    if (budget > 0) {
      budgetCard.classList.remove('hidden');
      const pct = Math.round((s.total_expense / budget) * 100);
      const remain = budget - s.total_expense;
      $('dash-budget-desc').textContent =
        remain >= 0
          ? `Đã chi ${formatVnd(s.total_expense)} / ${formatVnd(budget)} · Còn lại ${formatVnd(remain)}`
          : `Đã vượt ngân sách ${formatVnd(Math.abs(remain))} (${formatVnd(s.total_expense)} / ${formatVnd(budget)})`;
      const pctEl = $('dash-budget-pct');
      pctEl.textContent = `${pct}%`;
      pctEl.className = `budget-pct-badge ${pct >= 100 ? 'over' : pct >= 80 ? 'warn' : ''}`;
      const fill = $('dash-budget-fill');
      fill.style.width = `${Math.min(pct, 100)}%`;
      fill.className = `progress-fill ${pct >= 100 ? 'over' : pct >= 80 ? 'warn' : ''}`;
    } else {
      budgetCard.classList.add('hidden');
    }

    renderUnclassifiedCard(s);
    renderDashboardMainChart(s);
    renderCategoryDonut(s.by_category || [], s.total_expense);
    renderPurposeBreakdown(s);
    renderDashboardWallets(s.wallets || []);
    renderDashboardDebts();
    renderDashboardRecent(state.recentTransactions || []);
  }

  function renderDashboardDebts() {
    const listEl = $('dash-my-debts-list');
    const pillEl = $('dash-debts-total-pill');
    const subEl = $('dash-debts-subtitle');
    if (!listEl || !pillEl) return;

    const myDebts = (state.debts || []).filter((d) => d.status === 'open' && d.direction === 'borrow');
    const totalOwed = myDebts.reduce((a, d) => a + (d.remaining_amount ?? Math.max(d.amount - (d.paid_amount || 0), 0)), 0);
    const othersOweMe = (state.debts || [])
      .filter((d) => d.status === 'open' && d.direction === 'lend')
      .reduce((a, d) => a + (d.remaining_amount ?? Math.max(d.amount - (d.paid_amount || 0), 0)), 0);

    pillEl.textContent = totalOwed > 0 ? `Tổng đang nợ: ${formatVnd(totalOwed)}` : 'Không có khoản nợ nào ✓';
    pillEl.classList.toggle('zero', totalOwed <= 0);
    if (subEl) {
      subEl.textContent =
        othersOweMe > 0
          ? `${myDebts.length} khoản bạn cần trả · Ngoài ra người khác đang nợ bạn ${formatVnd(othersOweMe)}`
          : 'Theo dõi dư nợ Thẻ tín dụng VPBank, Shopee SPayLater & các khoản vay cần trả';
    }

    if (!myDebts.length) {
      listEl.innerHTML =
        '<div class="muted" style="grid-column:1/-1;padding:6px 2px">Chưa ghi khoản nợ nào. Bấm <b>+ Nợ Thẻ VPBank</b> hoặc <b>+ Nợ SPayLater</b> ở góc phải để thêm dư nợ cần theo dõi!</div>';
      return;
    }

    listEl.innerHTML = myDebts
      .map((d) => {
        const paid = Number(d.paid_amount) || 0;
        const rem = d.remaining_amount ?? Math.max(d.amount - paid, 0);
        const pct = d.amount > 0 ? Math.min(Math.round((paid / d.amount) * 100), 100) : 0;
        const cls =
          d.category_id === 'cat_vpbank_card' || /vpbank/i.test(d.person_name)
            ? 'vpbank'
            : d.category_id === 'cat_spaylater' || /spay|shopee|slater/i.test(d.person_name)
            ? 'spaylater'
            : '';
        return `
          <div class="dash-debt-item ${cls}">
            <div class="dash-debt-top">
              <div>
                <div style="font-weight:800;font-size:0.93rem">${esc(d.person_name)}</div>
                <div class="muted">${esc(d.note || 'Khoản cần thanh toán')}${d.due_date ? ' · Hạn: <b>' + esc(d.due_date) + '</b>' : ''}</div>
              </div>
              <div class="dash-debt-amt">${formatVnd(rem)}</div>
            </div>
            ${
              paid > 0
                ? `<div class="muted" style="font-size:0.75rem">Đã trả ${formatVnd(paid)} / ${formatVnd(d.amount)} (${pct}%)</div>
                   <div class="progress-track" style="height:6px"><div class="progress-fill" style="width:${pct}%"></div></div>`
                : ''
            }
            <div class="dash-debt-actions">
              <button type="button" class="btn btn-outline btn-sm" data-pay-debt="${d.id}" data-rem="${rem}">Trả 1 phần</button>
              <button type="button" class="btn btn-primary btn-sm" data-settle-debt="${d.id}">Trả hết ✓</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderUnclassifiedCard(s) {
    const card = $('dash-unclassified-card');
    if (!card) return;
    const list = s.unclassified_expenses || [];
    if (!list.length) {
      card.classList.add('hidden');
      state.unclassifiedOpen = false;
      state.unclassifiedIdx = 0;
      return;
    }
    card.classList.remove('hidden');
    if (state.unclassifiedIdx >= list.length) state.unclassifiedIdx = 0;

    const badge = $('dash-unclassified-badge');
    if (badge) badge.textContent = String(list.length);
    $('dash-unclassified-title').textContent = `${list.length} khoản chuyển khoản (${formatVnd(s.unclassified_amount)}) chưa rõ chi vào việc gì`;
    $('dash-unclassified-sub').textContent = 'Phân loại từng khoản trong 3 giây (hoặc đổi sang Trả thẻ / Chuyển ví) để sổ chi chính xác';

    const toggleBtn = $('dash-unclassified-toggle-btn');
    const prevBtn = $('dash-uc-prev-btn');
    const nextBtn = $('dash-uc-next-btn');
    const stepEl = $('dash-uc-step');
    const listWrap = $('dash-unclassified-list');

    if (toggleBtn) {
      toggleBtn.textContent = state.unclassifiedOpen ? 'Thu gọn' : `Phân loại nhanh (${list.length})`;
      toggleBtn.className = state.unclassifiedOpen ? 'btn btn-outline btn-sm' : 'btn btn-primary btn-sm';
    }
    if (prevBtn) prevBtn.classList.toggle('hidden', !state.unclassifiedOpen || list.length <= 1);
    if (nextBtn) nextBtn.classList.toggle('hidden', !state.unclassifiedOpen || list.length <= 1);
    if (stepEl) {
      stepEl.classList.toggle('hidden', !state.unclassifiedOpen);
      stepEl.textContent = `${state.unclassifiedIdx + 1} / ${list.length}`;
    }
    if (!listWrap) return;
    listWrap.classList.toggle('hidden', !state.unclassifiedOpen);
    if (!state.unclassifiedOpen) {
      listWrap.innerHTML = '';
      return;
    }

    const t = list[state.unclassifiedIdx];
    const expCats = state.categories.filter((c) => c.type === 'expense' && c.id !== 'cat_transfer');
    const quickCatIds = ['cat_food', 'cat_coffee', 'cat_transport', 'cat_shopping', 'cat_bills', 'cat_home', 'cat_health', 'cat_entertainment'];
    const quickCats = quickCatIds
      .map((id) => state.categories.find((c) => c.id === id))
      .filter(Boolean);

    const meta = parseTransferMeta(t.note);
    const dateStr = (t.occurred_at || '').slice(5, 16);
    const bankLabel = t.bank_name ? `${t.bank_name} · ` : '';
    const sourceLine = meta.recipient
      ? `Chuyển tới <b>${esc(meta.recipient)}</b>${meta.memo ? ` · ${esc(meta.memo)}` : ''}`
      : esc(cleanBankText(t.note) || 'Chuyển khoản ngân hàng');
    const defaultInput = meta.cleanTitle && !meta.isGeneric ? meta.cleanTitle : '';
    const catOpts = [
      ...expCats,
      ...state.categories.filter((c) => c.id === 'cat_transfer')
    ]
      .map((c) => `<option value="${esc(c.id)}" ${c.id === 'cat_food' ? 'selected' : ''}>${esc(c.name)}</option>`)
      .join('');
    const chipsHtml = quickCats
      .map((c) => `<button type="button" class="uc-cat-chip" data-uc-pick-cat="${esc(c.id)}"><span class="uc-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</button>`)
      .join('');

    listWrap.innerHTML = `
      <div class="uc-item" data-uc-tx="${t.id}" data-uc-recipient="${esc(meta.recipient)}">
        <div class="uc-item-head">
          <div class="uc-item-meta">
            <div class="uc-item-bank">${sourceLine}</div>
            <div class="uc-item-date">${esc(bankLabel)}${esc(dateStr)} · ${esc(t.wallet_name || 'Ngân hàng')}</div>
          </div>
          <div class="uc-item-amount">-${formatVnd(t.amount)}</div>
        </div>
        <div class="uc-chips-row">${chipsHtml}</div>
        <div class="uc-item-controls">
          <input
            type="text"
            class="input-field uc-purpose-input"
            value="${esc(defaultInput)}"
            placeholder="Chi vào việc gì? (vd: Ăn trưa, Tiền nhà, Trả thẻ...)"
            maxlength="200"
          />
          <select class="input-field uc-cat-select">${catOpts}</select>
          <button type="button" class="btn btn-primary btn-sm uc-save-btn">Lưu mục đích</button>
          <button type="button" class="btn btn-outline btn-sm uc-transfer-btn" title="Không tính vào chi tiêu tháng (vd: Trả thẻ tín dụng hoặc tự chuyển giữa các ví)">Trả thẻ / Chuyển ví</button>
        </div>
        ${
          meta.recipient
            ? `<label class="uc-remember-row"><input type="checkbox" class="uc-remember-chk" /> <span>Nhớ người nhận <b>${esc(meta.recipient)}</b> để tự phân loại lần sau</span></label>`
            : ''
        }
      </div>
    `;
  }

  function renderPurposeBreakdown(s) {
    const listEl = $('dash-purpose-list');
    const filtersEl = $('dash-purpose-filters');
    if (!listEl || !filtersEl) return;

    const allExpenses = s.month_expenses || [];
    const totalExpense = s.total_expense || 0;

    document.querySelectorAll('#dash-purpose-sort [data-purpose-sort]').forEach((b) => {
      b.classList.toggle('active', b.dataset.purposeSort === state.purposeSort);
    });

    if (!allExpenses.length) {
      filtersEl.innerHTML = '';
      listEl.innerHTML = '<div class="empty-state">Chưa có khoản chi tiêu nào trong tháng này.</div>';
      return;
    }

    const activeCats = (s.by_category || []).filter((c) => c.total > 0);
    const unclassifiedCount = s.unclassified_count || 0;

    // Reset filter if selected category no longer has items
    if (
      state.purposeFilter !== 'all' &&
      state.purposeFilter !== 'unclassified' &&
      !activeCats.some((c) => c.id === state.purposeFilter)
    ) {
      state.purposeFilter = 'all';
    }

    const filterPills = [
      `<button type="button" class="purpose-pill ${state.purposeFilter === 'all' ? 'active' : ''}" data-purpose-filter="all">Tất cả (${allExpenses.length})</button>`
    ];
    if (unclassifiedCount > 0) {
      filterPills.push(
        `<button type="button" class="purpose-pill warn ${state.purposeFilter === 'unclassified' ? 'active' : ''}" data-purpose-filter="unclassified">Chưa rõ mục đích (${unclassifiedCount})</button>`
      );
    }
    for (const c of activeCats) {
      filterPills.push(
        `<button type="button" class="purpose-pill ${state.purposeFilter === c.id ? 'active' : ''}" data-purpose-filter="${esc(c.id)}"><span class="uc-dot" style="background:${esc(c.color)}"></span>${esc(c.name)} (${c.count})</button>`
      );
    }
    filtersEl.innerHTML = filterPills.join('');

    const unclassifiedIds = new Set((s.unclassified_expenses || []).map((x) => x.id));
    let filtered = allExpenses.filter((t) => {
      if (state.purposeFilter === 'all') return true;
      if (state.purposeFilter === 'unclassified') return unclassifiedIds.has(t.id);
      return t.category_id === state.purposeFilter;
    });

    if (state.purposeSort === 'amount') {
      filtered = [...filtered].sort((a, b) => b.amount - a.amount);
    } else {
      filtered = [...filtered].sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)));
    }

    const filteredTotal = filtered.reduce((a, b) => a + b.amount, 0);
    const subEl = $('dash-purpose-subtitle');
    if (subEl) {
      subEl.textContent = `${filtered.length} khoản chi · Tổng ${formatVnd(filteredTotal)} (${totalExpense > 0 ? Math.round((filteredTotal / totalExpense) * 100) : 0}% tổng chi tháng)`;
    }

    listEl.innerHTML = filtered
      .map((t) => {
        const isUnclassified = unclassifiedIds.has(t.id);
        const meta = parseTransferMeta(t.note);
        const pct = totalExpense > 0 ? Math.max(Math.round((t.amount / totalExpense) * 100), 1) : 0;
        const dStr = (t.occurred_at || '').slice(5, 16);
        const displayTitle = isUnclassified
          ? meta.recipient
            ? `Chuyển cho ${meta.recipient}`
            : cleanBankText(t.note) || 'Chuyển khoản chưa ghi mục đích'
          : cleanBankText(t.note) || t.category_name || 'Khoản chi';
        const subBank =
          isUnclassified && meta.memo && meta.memo !== displayTitle
            ? meta.memo
            : t.bank_name
            ? `Qua ${t.bank_name}`
            : '';

        return `
          <div class="purpose-row ${isUnclassified ? 'is-unclassified' : ''}" data-edit-tx="${t.id}">
            <div class="purpose-row-main">
              <div class="purpose-row-top">
                <span class="purpose-title">${esc(displayTitle)}</span>
                ${isUnclassified ? '<span class="purpose-warn-badge">Chưa rõ mục đích</span>' : ''}
              </div>
              <div class="purpose-row-sub">
                <span class="purpose-cat-badge"><span class="uc-dot" style="background:${esc(t.category_color || '#64748b')}"></span>${esc(t.category_name || '')}</span>
                <span>${esc(dStr)}</span>
                <span>·</span>
                <span>${esc(t.wallet_name || '')}</span>
                ${subBank ? `<span>·</span><span class="purpose-bank-raw">${esc(subBank)}</span>` : ''}
              </div>
            </div>
            <div class="purpose-row-right">
              <div class="purpose-amt">-${formatVnd(t.amount)}</div>
              <div class="purpose-pct">${pct}% tổng chi</div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderWelcomeAndDemo(s) {
    const demoBanner = $('dash-demo-banner');
    if (demoBanner) {
      demoBanner.classList.toggle('hidden', !state.has_demo_data);
    }
    const welcome = $('dash-welcome-card');
    if (!welcome) return;
    const dismissed = state.settings.setup_dismissed === 'true';
    const hasTx = (s.tx_count || 0) > 0 || state.has_demo_data;
    if (dismissed || hasTx) {
      welcome.classList.add('hidden');
      return;
    }
    welcome.classList.remove('hidden');
    const steps = [
      { done: (s.tx_count || 0) > 0, label: '1. Ghi giao dịch đầu tiên', nav: 'quick' },
      { done: (s.monthly_budget || 0) > 0, label: '2. Đặt ngân sách tháng', nav: 'budgets' },
      { done: state.settings.gmail_enabled === 'true', label: '3. Kết nối Gmail ngân hàng', nav: 'settings' },
      { done: false, label: '4. Quét QR mở trên Điện thoại', qr: true }
    ];
    $('dash-welcome-steps').innerHTML = steps
      .map(
        (st) => `
        <button type="button" class="welcome-step ${st.done ? 'done' : ''}" ${st.qr ? 'data-open-qr="1"' : `data-step-nav="${st.nav}"`}>
          <span class="welcome-step-dot">${st.done ? '✓' : '→'}</span>
          <span>${esc(st.label)}</span>
        </button>
      `
      )
      .join('');
  }

  function renderInsights(insights) {
    const grid = $('dash-insights-grid');
    if (!grid) return;
    if (!insights || insights.length === 0) {
      grid.classList.add('hidden');
      return;
    }
    grid.classList.remove('hidden');
    grid.innerHTML = insights
      .map(
        (ins) => `
        <div class="insight-card ${esc(ins.tone || 'info')}">
          <div class="insight-title">${esc(ins.title)}</div>
          <div class="insight-text">${esc(ins.text)}</div>
        </div>
      `
      )
      .join('');
  }

  function renderDashboardMainChart(s) {
    document.querySelectorAll('#dash-chart-tabs .chart-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.chartMode === state.chartMode);
    });
    const detailBox = $('calendar-day-detail');
    if (detailBox && state.chartMode !== 'calendar') {
      detailBox.classList.add('hidden');
    }

    if (state.chartMode === 'calendar') {
      renderCalendarHeatmap(s.daily_series || [], s.month);
    } else if (state.chartMode === 'trend6m') {
      renderSixMonthTrend(s.monthly_trend || []);
    } else {
      renderDailyChart(s.daily_series || []);
    }
  }

  function renderCalendarHeatmap(series, monthStr) {
    const container = $('daily-chart-container');
    const [y, m] = monthStr.split('-').map(Number);
    const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7; // Monday = 0
    const maxExp = Math.max(...series.map((d) => d.expense), 1);
    const noSpend = state.stats?.no_spend_days || 0;
    $('daily-chart-peak').textContent = `Ngày không chi tiêu: ${noSpend} ngày · Chạm ngày để xem chi tiết`;

    const headers = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
      .map((d) => `<div>${d}</div>`)
      .join('');

    let cells = '';
    for (let i = 0; i < firstDow; i++) {
      cells += '<div class="cal-cell empty"></div>';
    }
    for (const d of series) {
      let lvl = '';
      if (d.expense > 0) {
        const ratio = d.expense / maxExp;
        lvl = ratio >= 0.75 ? 'lvl-4' : ratio >= 0.45 ? 'lvl-3' : ratio >= 0.2 ? 'lvl-2' : 'lvl-1';
      }
      const isSelected = state.selectedCalendarDay === d.day;
      cells += `
        <button type="button" class="cal-cell ${lvl} ${isSelected ? 'selected' : ''}" data-cal-day="${esc(d.day)}">
          <span class="cal-day-num">${d.dayNum}</span>
          ${d.expense > 0 ? `<span class="cal-day-amt">-${formatShortVnd(d.expense)}</span>` : d.income > 0 ? `<span class="cal-day-inc">+${formatShortVnd(d.income)}</span>` : '<span class="muted" style="font-size:0.65rem">·</span>'}
        </button>
      `;
    }

    container.innerHTML = `
      <div class="calendar-weekdays">${headers}</div>
      <div class="calendar-grid">${cells}</div>
    `;

    container.querySelectorAll('.cal-cell[data-cal-day]').forEach((cell) => {
      cell.addEventListener('click', () => openCalendarDayDetail(cell.dataset.calDay));
    });
  }

  async function openCalendarDayDetail(dayStr) {
    state.selectedCalendarDay = dayStr;
    document.querySelectorAll('.cal-cell[data-cal-day]').forEach((c) => {
      c.classList.toggle('selected', c.dataset.calDay === dayStr);
    });
    const detail = $('calendar-day-detail');
    detail.classList.remove('hidden');
    detail.innerHTML = '<div class="muted">Đang tải giao dịch...</div>';
    try {
      const resp = await api(`/api/transactions?month=${encodeURIComponent(dayStr.slice(0, 7))}&limit=300`);
      const dayItems = (resp.items || []).filter((t) => (t.occurred_at || '').startsWith(dayStr));
      if (!dayItems.length) {
        detail.innerHTML = `<div class="muted">Ngày <b>${esc(dayStr)}</b>: Không có giao dịch nào (Ngày không chi tiêu!).</div>`;
        return;
      }
      // Keep them clickable for edit modal
      state.transactions = dayItems;
      detail.innerHTML = `
        <div class="card-head-row" style="margin-bottom:8px">
          <strong style="font-size:0.88rem">Giao dịch ngày ${esc(dayStr)} (${dayItems.length})</strong>
          <button type="button" class="btn-link" id="close-cal-detail">Đóng</button>
        </div>
        <div class="tx-list">${dayItems.map(renderTxRowHtml).join('')}</div>
      `;
      const closeBtn = $('close-cal-detail');
      if (closeBtn) closeBtn.addEventListener('click', () => detail.classList.add('hidden'));
    } catch (err) {
      detail.innerHTML = `<div class="muted">${esc(err.message)}</div>`;
    }
  }

  function renderSixMonthTrend(trend) {
    const container = $('daily-chart-container');
    $('daily-chart-peak').textContent = 'Xanh: Thu nhập · Đỏ san hô: Chi tiêu';
    const maxVal = Math.max(...trend.flatMap((t) => [t.income, t.expense]), 1000000);
    const w = 560;
    const h = 216;
    const padL = 48;
    const padR = 14;
    const padT = 18;
    const padB = 30;
    const chartW = w - padL - padR;
    const chartH = h - padT - padB;
    const groupW = chartW / Math.max(trend.length, 1);
    const barW = Math.min(24, groupW * 0.34);

    const grid = [0, 0.5, 1]
      .map((r) => {
        const y = padT + chartH * (1 - r);
        return `
          <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 3" />
          <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="10" fill="var(--text-muted)">${formatShortVnd(maxVal * r)}</text>
        `;
      })
      .join('');

    const groups = trend
      .map((item, i) => {
        const cx = padL + i * groupW + groupW / 2;
        const incH = item.income > 0 ? Math.max(4, (item.income / maxVal) * chartH) : 2;
        const expH = item.expense > 0 ? Math.max(4, (item.expense / maxVal) * chartH) : 2;
        const incX = cx - barW - 2;
        const expX = cx + 2;
        return `
          <rect class="chart-bar" data-day="Thu ${esc(item.month)}" data-val="${item.income}"
            x="${incX.toFixed(1)}" y="${(padT + chartH - incH).toFixed(1)}" width="${barW.toFixed(1)}" height="${incH.toFixed(1)}"
            rx="3" fill="var(--income)" opacity="${item.income > 0 ? '0.88' : '0.25'}" />
          <rect class="chart-bar" data-day="Chi ${esc(item.month)}" data-val="${item.expense}"
            x="${expX.toFixed(1)}" y="${(padT + chartH - expH).toFixed(1)}" width="${barW.toFixed(1)}" height="${expH.toFixed(1)}"
            rx="3" fill="var(--expense)" opacity="${item.expense > 0 ? '0.88' : '0.25'}" />
          <text x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text-muted)">${esc(item.label)}</text>
        `;
      })
      .join('');

    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block">
        ${grid}
        ${groups}
      </svg>
      <div class="chart-tooltip hidden" id="daily-chart-tooltip"></div>
    `;

    const tooltip = $('daily-chart-tooltip');
    container.querySelectorAll('.chart-bar').forEach((bar) => {
      bar.addEventListener('mouseenter', (e) => {
        const rect = container.getBoundingClientRect();
        const bRect = e.target.getBoundingClientRect();
        tooltip.textContent = `${bar.dataset.day}: ${formatVnd(bar.dataset.val)}`;
        tooltip.style.left = `${bRect.left - rect.left + bRect.width / 2}px`;
        tooltip.style.top = `${bRect.top - rect.top}px`;
        tooltip.classList.remove('hidden');
      });
      bar.addEventListener('mouseleave', () => tooltip.classList.add('hidden'));
    });
  }

  function renderDailyChart(series) {
    const container = $('daily-chart-container');
    const maxVal = Math.max(...series.map((d) => d.expense), 100000);
    const peak = series.reduce((best, cur) => (cur.expense > best.expense ? cur : best), { expense: 0, dayNum: 0 });
    $('daily-chart-peak').textContent = peak.expense > 0 ? `Cao nhất: ngày ${peak.dayNum} (${formatShortVnd(peak.expense)})` : 'Chưa có chi tiêu';

    const w = 560;
    const h = 210;
    const padL = 44;
    const padR = 10;
    const padT = 16;
    const padB = 28;
    const chartW = w - padL - padR;
    const chartH = h - padT - padB;
    const barGap = 4;
    const barW = Math.max(4, chartW / Math.max(series.length, 1) - barGap);

    const gridLines = [0, 0.5, 1]
      .map((ratio) => {
        const y = padT + chartH * (1 - ratio);
        const val = Math.round(maxVal * ratio);
        return `
          <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 3" />
          <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="10" fill="var(--text-muted)">${formatShortVnd(val)}</text>
        `;
      })
      .join('');

    const bars = series
      .map((d, i) => {
        const x = padL + i * (chartW / series.length) + barGap / 2;
        const barH = d.expense > 0 ? Math.max(4, (d.expense / maxVal) * chartH) : 2;
        const y = padT + chartH - barH;
        const showLabel = d.dayNum === 1 || d.dayNum % 5 === 0 || d.dayNum === series.length;
        const isPeak = peak.expense > 0 && d.dayNum === peak.dayNum;
        const fillCol = d.expense > 0 ? (isPeak ? 'var(--expense)' : 'var(--primary)') : 'var(--border)';
        return `
          <rect
            class="chart-bar"
            data-day="${esc(d.day)}"
            data-val="${d.expense}"
            x="${x.toFixed(1)}"
            y="${y.toFixed(1)}"
            width="${barW.toFixed(1)}"
            height="${barH.toFixed(1)}"
            rx="3"
            fill="${fillCol}"
            opacity="${d.expense > 0 ? (isPeak ? '0.92' : '0.82') : '0.45'}"
          />
          ${showLabel ? `<text x="${(x + barW / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${d.dayNum}</text>` : ''}
        `;
      })
      .join('');

    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block">
        ${gridLines}
        ${bars}
      </svg>
      <div class="chart-tooltip hidden" id="daily-chart-tooltip"></div>
    `;

    const tooltip = $('daily-chart-tooltip');
    container.querySelectorAll('.chart-bar').forEach((bar) => {
      bar.addEventListener('mouseenter', (e) => {
        const rect = container.getBoundingClientRect();
        const bRect = e.target.getBoundingClientRect();
        tooltip.textContent = `${bar.dataset.day}: ${formatVnd(bar.dataset.val)}`;
        tooltip.style.left = `${bRect.left - rect.left + bRect.width / 2}px`;
        tooltip.style.top = `${bRect.top - rect.top}px`;
        tooltip.classList.remove('hidden');
      });
      bar.addEventListener('mouseleave', () => tooltip.classList.add('hidden'));
    });
  }

  function renderCategoryDonut(categories, totalExpense) {
    const wrap = $('category-donut-container');
    const legend = $('category-legend-container');
    const active = categories.filter((c) => c.total > 0);

    if (active.length === 0 || totalExpense <= 0) {
      wrap.innerHTML = `
        <svg viewBox="0 0 140 140" width="160" height="160">
          <circle cx="70" cy="70" r="52" fill="none" stroke="var(--border)" stroke-width="18" />
        </svg>
        <div class="donut-center"><strong>0 ₫</strong><span>Chưa có chi</span></div>
      `;
      legend.innerHTML = '<div class="muted">Hãy ghi giao dịch đầu tiên để xem phân bổ chi tiêu.</div>';
      return;
    }

    const r = 52;
    const circ = 2 * Math.PI * r;
    let offset = 0;
    const slices = active
      .map((c) => {
        const frac = c.total / totalExpense;
        const len = frac * circ;
        const el = `<circle cx="70" cy="70" r="${r}" fill="none" stroke="${esc(c.color)}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 70 70)" />`;
        offset += len;
        return el;
      })
      .join('');

    wrap.innerHTML = `
      <svg viewBox="0 0 140 140" width="166" height="166">${slices}</svg>
      <div class="donut-center">
        <strong>${formatShortVnd(totalExpense)}</strong>
        <span>${active.length} danh mục</span>
      </div>
    `;

    legend.innerHTML = active
      .map((c) => {
        const pct = Math.round((c.total / totalExpense) * 100);
        const isSelected = state.purposeFilter === c.id;
        return `
          <button type="button" class="legend-row-wrap legend-clickable ${isSelected ? 'selected' : ''}" data-filter-purpose-cat="${esc(c.id)}" title="Bấm để xem các khoản thuộc ${esc(c.name)}">
            <div class="legend-item">
              <div class="legend-left">
                <span class="legend-dot" style="background:${esc(c.color)}"></span>
                <span class="legend-name">${esc(c.name)} (${pct}%)</span>
              </div>
              <span class="legend-val">${formatVnd(c.total)}</span>
            </div>
            <div class="legend-bar-track">
              <div class="legend-bar-fill" style="width:${Math.max(pct, 2)}%;background:${esc(c.color)}"></div>
            </div>
          </button>
        `;
      })
      .join('');
  }

  function renderDashboardWallets(wallets) {
    $('dash-wallets-list').innerHTML = wallets
      .map(
        (w) => `
        <div class="wallet-row">
          <div class="wallet-left">
            <div class="cat-bubble" style="background:${esc(w.color)}">${getIcon(w.icon)}</div>
            <div>
              <div style="font-weight:700;font-size:0.9rem">${esc(w.name)}</div>
              <div class="muted">Chi tháng này: ${formatVnd(w.month_expense)}</div>
            </div>
          </div>
          <div class="wallet-right">
            <div style="font-weight:800;font-variant-numeric:tabular-nums;color:${w.balance >= 0 ? 'var(--text)' : 'var(--danger)'}">
              ${formatVnd(w.balance)}
            </div>
            <button type="button" class="wallet-edit-btn" data-edit-wallet="${esc(w.id)}" data-init-bal="${w.initial_balance || 0}">
              Số dư đầu: ${formatShortVnd(w.initial_balance || 0)}
            </button>
          </div>
        </div>
      `
      )
      .join('');
  }

  function renderTxRowHtml(t) {
    const timePart = (t.occurred_at || '').slice(11, 16);
    const datePart = (t.occurred_at || '').slice(0, 10);
    const sourceTag =
      t.source === 'gmail'
        ? `<span class="tag-pill gmail">Gmail · ${esc(t.bank_name || 'Bank')}</span>`
        : t.source === 'quick'
        ? '<span class="tag-pill">Ghi nhanh</span>'
        : '';

    return `
      <div class="tx-row" data-edit-tx="${t.id}">
        <div class="cat-bubble" style="background:${esc(t.category_color || '#64748b')}">
          ${getIcon(t.category_icon || 'dots')}
        </div>
        <div class="tx-info">
          <div class="tx-title">${esc(cleanBankText(t.note) || t.category_name || 'Giao dịch')}</div>
          <div class="tx-sub">
            <span>${esc(t.category_name || '')}</span>
            <span>·</span>
            <span>${esc(t.wallet_name || '')}</span>
            <span>·</span>
            <span>${datePart} ${timePart}</span>
            ${sourceTag}
          </div>
        </div>
        <div class="tx-amount ${t.type}">
          ${t.type === 'income' ? '+' : '-'}${formatVnd(t.amount)}
        </div>
      </div>
    `;
  }

  function renderDashboardRecent(items) {
    const list = $('dash-recent-list');
    if (!items.length) {
      list.innerHTML = '<div class="empty-state">Chưa có giao dịch nào trong tháng này.</div>';
      return;
    }
    list.innerHTML = items.map(renderTxRowHtml).join('');
  }

  // --- Transactions Ledger ---
  function populateFilterSelects() {
    const fm = $('filter-month');
    const curVal = fm.value || state.month;
    const months = [];
    for (let i = 0; i < 12; i++) {
      const m = shiftMonth(getCurrentMonthStr(), -i);
      months.push(`<option value="${m}">${formatMonthLabel(m)}</option>`);
    }
    fm.innerHTML = `<option value="">Tất cả thời gian</option>` + months.join('');
    fm.value = curVal;

    const fc = $('filter-category');
    const curCat = fc.value;
    fc.innerHTML =
      `<option value="">Tất cả danh mục</option>` +
      state.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    fc.value = curCat;
  }

  async function loadTransactions() {
    const params = new URLSearchParams();
    const month = $('filter-month').value;
    const fromDate = $('filter-from-date')?.value || '';
    const toDate = $('filter-to-date')?.value || '';
    const type = $('filter-type').value;
    const cat = $('filter-category').value;
    const source = $('filter-source').value;
    const search = $('filter-search').value.trim();

    if (fromDate || toDate) {
      if (fromDate) params.set('from_date', fromDate);
      if (toDate) params.set('to_date', toDate);
    } else if (month) {
      params.set('month', month);
    }
    if (type) params.set('type', type);
    if (cat) params.set('category_id', cat);
    if (source) params.set('source', source);
    if (search) params.set('search', search);
    params.set('limit', '500');

    try {
      const data = await api(`/api/transactions?${params.toString()}`);
      state.transactions = data.items || [];
      renderTransactionsLedger();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function applyHistoryPeriodPreset(period) {
    state.historyPeriod = period;
    document.querySelectorAll('#history-period-presets [data-period]').forEach((b) => {
      b.classList.toggle('active', b.dataset.period === period);
    });
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    if (period === 'today') {
      const t = fmt(now);
      $('filter-from-date').value = t;
      $('filter-to-date').value = t;
      $('filter-month').value = '';
    } else if (period === '7d') {
      const start = new Date(now.getTime() - 6 * 86400000);
      $('filter-from-date').value = fmt(start);
      $('filter-to-date').value = fmt(now);
      $('filter-month').value = '';
    } else if (period === 'this_month') {
      $('filter-from-date').value = '';
      $('filter-to-date').value = '';
      $('filter-month').value = getCurrentMonthStr(now);
    } else if (period === 'last_month') {
      $('filter-from-date').value = '';
      $('filter-to-date').value = '';
      $('filter-month').value = shiftMonth(getCurrentMonthStr(now), -1);
    } else {
      $('filter-from-date').value = '';
      $('filter-to-date').value = '';
      $('filter-month').value = '';
    }
    loadTransactions();
  }

  function formatDayHeading(dayStr) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const yestDate = new Date(now.getTime() - 86400000);
    const yesterday = `${yestDate.getFullYear()}-${pad(yestDate.getMonth() + 1)}-${pad(yestDate.getDate())}`;
    if (dayStr === today) return `Hôm nay (${dayStr})`;
    if (dayStr === yesterday) return `Hôm qua (${dayStr})`;
    return dayStr;
  }

  function renderTransactionsLedger() {
    const items = state.transactions;
    const expItems = items.filter((t) => t.type === 'expense');
    const incItems = items.filter((t) => t.type === 'income');
    const sumExp = expItems.reduce((a, b) => a + b.amount, 0);
    const sumInc = incItems.reduce((a, b) => a + b.amount, 0);
    const net = sumInc - sumExp;
    const biggestExp = expItems.reduce((best, cur) => (cur.amount > (best?.amount || 0) ? cur : best), null);

    $('ledger-summary-bar').innerHTML = `
      <div class="hkpi-card">
        <div class="hkpi-label">Tổng các khoản Thu</div>
        <div class="hkpi-val" style="color:var(--income)">+${formatVnd(sumInc)}</div>
        <div class="hkpi-sub">${incItems.length} khoản thu</div>
      </div>
      <div class="hkpi-card">
        <div class="hkpi-label">Tổng các khoản Chi</div>
        <div class="hkpi-val" style="color:var(--expense)">-${formatVnd(sumExp)}</div>
        <div class="hkpi-sub">${expItems.length} khoản chi</div>
      </div>
      <div class="hkpi-card">
        <div class="hkpi-label">Chênh lệch Thu − Chi</div>
        <div class="hkpi-val" style="color:${net >= 0 ? 'var(--primary)' : 'var(--expense)'}">${net >= 0 ? '+' : ''}${formatVnd(net)}</div>
        <div class="hkpi-sub">Tổng cộng ${items.length} giao dịch</div>
      </div>
      <div class="hkpi-card">
        <div class="hkpi-label">Khoản chi lớn nhất</div>
        <div class="hkpi-val" style="color:var(--expense)">${biggestExp ? formatVnd(biggestExp.amount) : '0 ₫'}</div>
        <div class="hkpi-sub">${biggestExp ? esc(biggestExp.note || biggestExp.category_name) : 'Chưa có khoản chi'}</div>
      </div>
    `;

    document.querySelectorAll('#history-view-tabs [data-history-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.historyMode === state.historyMode);
    });

    const container = $('transactions-grouped-list');
    if (!items.length) {
      container.innerHTML = '<div class="card empty-state">Không tìm thấy khoản thu/chi nào phù hợp với bộ lọc.</div>';
      return;
    }

    if (state.historyMode === 'items') {
      renderHistoryByItems(container, expItems, incItems, sumExp, sumInc);
    } else if (state.historyMode === 'table') {
      renderHistoryStatementTable(container, items);
    } else {
      renderHistoryTimeline(container, items);
    }
  }

  function buildCategoryBreakdownHtml(list, total, type) {
    if (!list.length) {
      return `<div class="empty-state" style="padding:20px 12px">Không có khoản ${type === 'income' ? 'thu' : 'chi'} nào trong giai đoạn này.</div>`;
    }
    const map = new Map();
    for (const t of list) {
      const key = `${type}:${t.category_id || 'other'}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          id: t.category_id || 'other',
          name: t.category_name || 'Khác',
          icon: t.category_icon || 'dots',
          color: t.category_color || '#64748b',
          total: 0,
          items: []
        });
      }
      const g = map.get(key);
      g.total += t.amount;
      g.items.push(t);
    }
    const groups = Array.from(map.values()).sort((a, b) => b.total - a.total);
    const sign = type === 'income' ? '+' : '-';
    const amtColor = type === 'income' ? 'var(--income)' : 'var(--expense)';

    // Horizontal stacked proportion bar across all categories
    const stackedBar = `
      <div class="hdash-stacked-bar" title="Tỷ trọng theo từng danh mục">
        ${groups
          .map((g) => {
            const pct = total > 0 ? (g.total / total) * 100 : 0;
            return `<button type="button" class="hdash-stacked-seg" data-toggle-hcat="${esc(g.key)}" style="width:${Math.max(pct, 1.5).toFixed(2)}%;background:${esc(g.color)}" title="${esc(g.name)}: ${formatVnd(g.total)} (${Math.round(pct)}%)"></button>`;
          })
          .join('')}
      </div>
    `;

    const cardsHtml = groups
      .map((g) => {
        const pct = total > 0 ? Math.round((g.total / total) * 100) : 0;
        const isOpen = state.expandedHistoryCats.has(g.key);
        const sortedItems = [...g.items].sort((a, b) => b.amount - a.amount);
        const rowsHtml = isOpen
          ? sortedItems
              .map((t) => {
                const dStr = (t.occurred_at || '').slice(5, 16);
                const src = t.bank_name ? ` · ${esc(t.bank_name)}` : '';
                const itemPct = g.total > 0 ? Math.round((t.amount / g.total) * 100) : 0;
                return `
                  <div class="breakdown-mini-row" data-edit-tx="${t.id}">
                    <div class="breakdown-mini-left">
                      <div class="breakdown-mini-note">${esc(cleanBankText(t.note) || g.name)}</div>
                      <div class="breakdown-mini-meta">${esc(dStr)} · ${esc(t.wallet_name || '')}${src}</div>
                    </div>
                    <div class="breakdown-mini-right">
                      <div class="breakdown-mini-amt" style="color:${amtColor}">${sign}${formatVnd(t.amount)}</div>
                      <div class="breakdown-mini-pct">${itemPct}% mục này</div>
                    </div>
                  </div>
                `;
              })
              .join('')
          : '';

        return `
          <div class="hdash-cat-card ${isOpen ? 'expanded' : ''}">
            <button type="button" class="hdash-cat-trigger" data-toggle-hcat="${esc(g.key)}" aria-expanded="${isOpen ? 'true' : 'false'}">
              <div class="hdash-cat-top">
                <div class="breakdown-cat-left">
                  <div class="cat-bubble" style="width:34px;height:34px;background:${esc(g.color)}">${getIcon(g.icon)}</div>
                  <div style="min-width:0">
                    <div class="hdash-cat-name">${esc(g.name)}</div>
                    <div class="hdash-cat-meta">${g.items.length} khoản · ${pct}% tổng ${type === 'income' ? 'thu' : 'chi'}</div>
                  </div>
                </div>
                <div class="hdash-cat-right">
                  <div class="hdash-cat-total" style="color:${amtColor}">${sign}${formatVnd(g.total)}</div>
                  <div class="hdash-cat-hint">${isOpen ? 'Thu gọn ▴' : 'Xem chi tiết ▾'}</div>
                </div>
              </div>
              <div class="legend-bar-track" style="margin-top:8px">
                <div class="legend-bar-fill" style="width:${Math.max(pct, 2)}%;background:${esc(g.color)}"></div>
              </div>
            </button>
            ${isOpen ? `<div class="breakdown-cat-items hdash-cat-detail">${rowsHtml}</div>` : ''}
          </div>
        `;
      })
      .join('');

    return `${stackedBar}<div class="hdash-cat-grid">${cardsHtml}</div>`;
  }

  function renderHistoryByItems(container, expItems, incItems, sumExp, sumInc) {
    const expCatKeys = Array.from(new Set(expItems.map((t) => `expense:${t.category_id || 'other'}`)));
    const incCatKeys = Array.from(new Set(incItems.map((t) => `income:${t.category_id || 'other'}`)));
    const allKeys = [...expCatKeys, ...incCatKeys];
    const anyOpen = allKeys.some((k) => state.expandedHistoryCats.has(k));

    const toggleAllBtn = allKeys.length
      ? `<button type="button" class="btn btn-outline btn-sm" id="hdash-toggle-all-btn">${anyOpen ? 'Thu gọn tất cả' : 'Mở rộng tất cả'}</button>`
      : '';

    const hasIncome = incItems.length > 0;
    const hasExpense = expItems.length > 0;

    container.innerHTML = `
      <div class="breakdown-columns ${hasExpense && hasIncome ? '' : 'single-active'}">
        <div class="breakdown-panel expense-panel">
          <div class="card-head-row" style="flex-wrap:wrap">
            <div>
              <h2 class="card-title">Dashboard Chi tiêu theo danh mục</h2>
              <div class="muted">${expItems.length} khoản chi · Tổng <b style="color:var(--expense)">-${formatVnd(sumExp)}</b> · Bấm vào danh mục để xem từng khoản</div>
            </div>
            ${toggleAllBtn}
          </div>
          ${buildCategoryBreakdownHtml(expItems, sumExp, 'expense')}
        </div>

        ${
          hasIncome
            ? `
          <div class="breakdown-panel income-panel">
            <div class="card-head-row">
              <div>
                <h2 class="card-title">Dashboard Thu nhập theo nguồn</h2>
                <div class="muted">${incItems.length} khoản thu · Tổng <b style="color:var(--income)">+${formatVnd(sumInc)}</b> · Bấm để xem chi tiết</div>
              </div>
            </div>
            ${buildCategoryBreakdownHtml(incItems, sumInc, 'income')}
          </div>
        `
            : `
          <div class="hdash-empty-income-strip">
            <span class="muted"><strong>Thu nhập trong giai đoạn này:</strong> 0 khoản (+0 ₫)</span>
          </div>
        `
        }
      </div>
    `;
  }

  function renderHistoryTimeline(container, items) {
    const groups = new Map();
    for (const t of items) {
      const day = (t.occurred_at || '').slice(0, 10) || 'Không rõ ngày';
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day).push(t);
    }

    container.innerHTML = Array.from(groups.entries())
      .map(([day, list]) => {
        const dayExp = list.filter((x) => x.type === 'expense').reduce((a, b) => a + b.amount, 0);
        const dayInc = list.filter((x) => x.type === 'income').reduce((a, b) => a + b.amount, 0);
        const netText =
          (dayExp > 0 ? `-${formatVnd(dayExp)}` : '') +
          (dayExp > 0 && dayInc > 0 ? '  |  ' : '') +
          (dayInc > 0 ? `+${formatVnd(dayInc)}` : '');
        return `
          <div class="day-group">
            <div class="day-group-header">
              <span>${esc(formatDayHeading(day))}</span>
              <span class="muted">${netText}</span>
            </div>
            <div class="day-group-items">
              ${list.map(renderTxRowHtml).join('')}
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderHistoryStatementTable(container, items) {
    const rows = items
      .map((t) => {
        const dt = (t.occurred_at || '').slice(0, 16);
        const src = t.source === 'gmail' ? `<span class="tag-pill gmail">${esc(t.bank_name || 'Gmail')}</span>` : '';
        return `
          <tr class="stmt-row" data-edit-tx="${t.id}">
            <td style="white-space:nowrap;color:var(--text-muted);font-size:0.8rem">${esc(dt)}</td>
            <td><strong>${esc(t.note || t.category_name || 'Giao dịch')}</strong></td>
            <td><span class="tag-pill" style="border-color:${esc(t.category_color || '#64748b')}55;color:${esc(t.category_color || 'inherit')}">${esc(t.category_name || '')}</span></td>
            <td>${esc(t.wallet_name || '')} ${src}</td>
            <td class="num-col" style="color:var(--income)">${t.type === 'income' ? '+' + formatVnd(t.amount) : ''}</td>
            <td class="num-col" style="color:var(--expense)">${t.type === 'expense' ? '-' + formatVnd(t.amount) : ''}</td>
          </tr>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="statement-table-wrap">
        <table class="statement-table">
          <thead>
            <tr>
              <th>Thời gian</th>
              <th>Khoản thu / chi (Nội dung)</th>
              <th>Danh mục</th>
              <th>Ví / Ngân hàng</th>
              <th style="text-align:right">Thu (+)</th>
              <th style="text-align:right">Chi (-)</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  // --- Edit Transaction Modal ---
  function openEditModal(txId) {
    const tx =
      state.transactions.find((t) => t.id === txId) ||
      (state.recentTransactions || []).find((t) => t.id === txId) ||
      (state.stats?.month_expenses || []).find((t) => t.id === txId);
    if (!tx) return;

    $('edit-tx-id').value = tx.id;
    $('edit-tx-type').value = tx.type;
    $('edit-tx-amount').value = tx.amount;
    $('edit-tx-date').value = toDatetimeLocalValue(tx.occurred_at);
    $('edit-tx-note').value = cleanBankText(tx.note || '');

    populateEditCategoryOptions(tx.type, tx.category_id);
    $('edit-tx-wallet').innerHTML = state.wallets
      .map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`)
      .join('');
    $('edit-tx-wallet').value = tx.wallet_id;

    const splitWrap = $('edit-tx-split-wrap');
    if (splitWrap) splitWrap.classList.toggle('hidden', tx.type !== 'expense');

    $('edit-tx-modal').classList.remove('hidden');
  }

  function populateEditCategoryOptions(type, selectedId) {
    const cats = state.categories.filter((c) => c.type === type);
    $('edit-tx-category').innerHTML = cats
      .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`)
      .join('');
    if (selectedId && cats.some((c) => c.id === selectedId)) {
      $('edit-tx-category').value = selectedId;
    }
  }

  // --- Gmail Bank Inbox ---
  async function loadInbox() {
    try {
      const data = await api(`/api/pending?status=${encodeURIComponent(state.inboxFilter)}`);
      const items = data.items || [];
      if (state.inboxFilter === 'pending') {
        state.pending = items;
        updatePendingBadges(items.length);
      }
      renderInboxList(items);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function renderInboxList(items) {
    const container = $('pending-list');
    if (!items.length) {
      container.innerHTML = `
        <div class="card empty-state" style="grid-column:1/-1">
          <strong>Không có giao dịch ngân hàng nào đang chờ duyệt</strong>
          <p class="muted">Khi bạn chuyển khoản và ngân hàng gửi email về Gmail, giao dịch sẽ tự động hiện tại đây kèm thông báo.</p>
          <button class="btn btn-outline mt-12" id="empty-sim-btn">Thử giả lập 1 email ngân hàng ngay</button>
        </div>
      `;
      const simBtn = $('empty-sim-btn');
      if (simBtn) simBtn.addEventListener('click', runSimulation);
      return;
    }

    container.innerHTML = items
      .map((p) => {
        const cats = state.categories.filter((c) => c.type === p.type);
        const catOptions = cats
          .map(
            (c) =>
              `<option value="${esc(c.id)}" ${c.id === p.suggested_category_id ? 'selected' : ''}>${esc(c.name)}</option>`
          )
          .join('');
        const walletOptions = state.wallets
          .map((w) => `<option value="${esc(w.id)}" ${w.id === 'wallet_bank' ? 'selected' : ''}>${esc(w.name)}</option>`)
          .join('');

        const statusBadge =
          p.status === 'approved'
            ? '<span class="tag-pill" style="color:var(--primary)">Đã lưu vào sổ</span>'
            : p.status === 'dismissed'
            ? '<span class="tag-pill">Đã bỏ qua</span>'
            : '<span class="tag-pill gmail">Chờ xác nhận</span>';

        const meta = parseTransferMeta(p.note);
        const quickCatIds = ['cat_food', 'cat_coffee', 'cat_transport', 'cat_shopping', 'cat_bills', 'cat_home', 'cat_health', 'cat_entertainment'];
        const quickChips =
          p.type === 'expense'
            ? quickCatIds
                .map((cid) => state.categories.find((c) => c.id === cid))
                .filter(Boolean)
                .map((c) => `<button type="button" class="uc-cat-chip" data-pending-pick-cat="${esc(c.id)}"><span class="uc-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</button>`)
                .join('')
            : '';

        return `
          <div class="pending-card" data-pending-id="${p.id}" data-pending-recipient="${esc(meta.recipient)}">
            <div class="pending-card-top">
              <div>
                <span class="bank-badge">${esc(p.bank_name || 'Ngân hàng')}</span>
                ${statusBadge}
                <div class="muted" style="margin-top:4px">${esc(p.occurred_at)}</div>
              </div>
              <div class="pending-amount ${p.type}">
                ${p.type === 'income' ? '+' : '-'}${formatVnd(p.amount)}
              </div>
            </div>

            <div class="pending-snippet">${esc(p.subject || '')}<br/>${esc(cleanBankText(p.raw_snippet || ''))}</div>

            ${
              p.status === 'pending'
                ? `
              <label class="pending-field-label">Khoản này chi / thu vào việc gì?</label>
              <input type="text" class="input-field pending-note-input" value="${esc(cleanBankText(p.note))}" placeholder="Nhập mục đích cụ thể (vd: Ăn trưa, Tiền nhà, Trả thẻ...)" />
              ${quickChips ? `<div class="uc-chips-row">${quickChips}</div>` : ''}
              <div class="pending-controls">
                <select class="input-field pending-cat-select">${catOptions}</select>
                <select class="input-field pending-wallet-select">${walletOptions}</select>
              </div>
              ${
                meta.recipient
                  ? `<label class="uc-remember-row"><input type="checkbox" class="pending-remember-chk" /> <span>Nhớ người nhận <b>${esc(meta.recipient)}</b> cho lần sau</span></label>`
                  : ''
              }
              <div class="pending-actions">
                <button class="btn btn-outline btn-sm pending-dismiss-btn">Bỏ qua</button>
                <button class="btn btn-primary btn-sm pending-approve-btn">Lưu vào sổ</button>
              </div>
            `
                : `<div class="muted">Mục đích: <b>${esc(cleanBankText(p.note))}</b></div>`
            }
          </div>
        `;
      })
      .join('');
  }

  async function runManualGmailScan() {
    try {
      updateSyncStatusUI(true);
      const res = await api('/api/gmail/scan', { method: 'POST' });
      toast(res.message || 'Đã hoàn tất quét Gmail', 'success');
      await loadBootstrap();
    } catch (err) {
      updateSyncStatusUI(false, err.message, true);
      toast(err.message, 'error');
    }
  }

  async function runSimulation() {
    try {
      await api('/api/gmail/simulate', { method: 'POST', body: {} });
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // --- Budgets & Templates View ---
  function renderBudgetsView() {
    $('monthly-budget-input').value = state.settings.monthly_budget || 0;

    const byCat = new Map((state.stats?.by_category || []).map((c) => [c.id, c.total]));
    const expCats = state.categories.filter((c) => c.type === 'expense');

    $('category-budgets-list').innerHTML = expCats
      .map((c) => {
        const spent = byCat.get(c.id) || 0;
        const limit = c.budget_limit || 0;
        const pct = limit > 0 ? Math.min(Math.round((spent / limit) * 100), 100) : 0;
        const cls = limit > 0 && spent > limit ? 'over' : limit > 0 && spent >= limit * 0.8 ? 'warn' : '';
        return `
          <div class="budget-item">
            <div class="budget-item-top">
              <div class="budget-item-left">
                <span class="legend-dot" style="background:${esc(c.color)}"></span>
                <span>${esc(c.name)}</span>
                <span class="muted">(Đã chi ${formatShortVnd(spent)})</span>
              </div>
              <input
                type="number"
                class="input-field budget-item-input"
                data-cat-budget="${esc(c.id)}"
                value="${limit}"
                min="0"
                step="100000"
                placeholder="0 = không giới hạn"
              />
            </div>
            ${
              limit > 0
                ? `<div class="progress-track"><div class="progress-fill ${cls}" style="width:${pct}%"></div></div>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    // Populate template form selects
    $('tpl-category').innerHTML = expCats.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    $('tpl-wallet').innerHTML = state.wallets.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('');

    $('templates-manager-list').innerHTML = state.templates
      .map((t) => {
        const cat = state.categories.find((c) => c.id === t.category_id);
        return `
          <div class="tpl-manage-row">
            <div>
              <strong>${esc(t.label)}</strong>
              <div class="muted">${esc(cat?.name || '')} · <b>${formatVnd(t.amount)}</b></div>
            </div>
            <button class="btn btn-sm btn-danger-outline" data-del-tpl="${t.id}">Xóa</button>
          </div>
        `;
      })
      .join('');

    // Update Planning Hub tab counts & active panel
    const pendingReimbPeople = state.reimbursements.reduce((a, r) => a + (r.pending_count || 0), 0);
    const rcEl = $('plan-reimburse-count');
    if (rcEl) rcEl.textContent = String(pendingReimbPeople);
    $('plan-goals-count').textContent = String(state.goals.length);
    $('plan-recurring-count').textContent = String(state.recurring.length);
    const openDebtsCount = state.debts.filter((d) => d.status === 'open').length;
    $('plan-debts-count').textContent = String(openDebtsCount);

    document.querySelectorAll('#plan-sub-tabs [data-plan-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.planTab === state.planTab);
    });
    document.querySelectorAll('.plan-panel').forEach((p) => p.classList.add('hidden'));
    const activePanel = $(`plan-panel-${state.planTab}`);
    if (activePanel) activePanel.classList.remove('hidden');

    renderReimbursePanel();
    renderGoalsPanel();
    renderRecurringPanel();
    renderDebtsPanel();
    renderTransfersPanel();
  }

  function renderReimbursePanel() {
    const expCats = state.categories.filter((c) => c.type === 'expense');
    const cSel = $('reimb-category');
    const wSel = $('reimb-wallet');
    if (cSel) {
      const prevC = cSel.value || 'cat_other_expense';
      cSel.innerHTML = expCats.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
      if (expCats.some((c) => c.id === prevC)) cSel.value = prevC;
    }
    if (wSel) {
      const prevW = wSel.value || 'wallet_bank';
      wSel.innerHTML = state.wallets.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('');
      if (state.wallets.some((w) => w.id === prevW)) wSel.value = prevW;
    }

    renderReimbDraftMembers();

    const totalPendingAmt = state.reimbursements.reduce((a, r) => a + (r.pending_amount || 0), 0);
    const totalPendingPeople = state.reimbursements.reduce((a, r) => a + (r.pending_count || 0), 0);
    $('reimb-total-pending-pill').textContent =
      totalPendingPeople > 0
        ? `Chờ thu lại: ${formatVnd(totalPendingAmt)} (${totalPendingPeople} người)`
        : 'Đã thu đủ hết!';

    const list = $('reimbursements-list');
    if (!state.reimbursements.length) {
      list.innerHTML =
        '<div class="empty-state">Chưa có khoản ứng trước / chia tiền nào.<br/>Mẹo: Bạn có thể nhập mới ở bên trái, hoặc bấm vào bất kỳ giao dịch nào trong Lịch sử Thu Chi → chọn <b>Tách thành Ứng trước</b>!</div>';
      return;
    }

    list.innerHTML = state.reimbursements
      .map((r) => {
        const allPaid = r.pending_count === 0;
        const pct = r.total_owed > 0 ? Math.round((r.collected_amount / r.total_owed) * 100) : 100;
        const membersHtml = (r.members || [])
          .map((m) => {
            const isPaid = m.status === 'paid';
            return `
              <div class="reimb-check-row ${isPaid ? 'paid' : ''}">
                <div class="reimb-check-left">
                  <span class="reimb-check-name">${esc(m.person_name)}</span>
                  <span class="muted">${isPaid ? `Đã nhận ${(m.paid_at || '').slice(5, 16)}` : 'Chưa chuyển lại'} · <b>${formatVnd(m.amount)}</b></span>
                </div>
                ${
                  isPaid
                    ? `<button type="button" class="btn btn-sm btn-outline" data-reimb-toggle="${m.id}" data-next-status="pending">Hoàn tác</button>`
                    : `<button type="button" class="btn btn-sm btn-primary" data-reimb-toggle="${m.id}" data-next-status="paid">Đã nhận ✓</button>`
                }
              </div>
            `;
          })
          .join('');

        return `
          <div class="reimb-card ${allPaid ? 'settled' : ''}">
            <div class="goal-top">
              <div>
                <div class="goal-name">${esc(r.title)} ${allPaid ? '<span class="status-pill-ok">Thu đủ ✓</span>' : `<span class="status-pill-pending">Còn ${r.pending_count} người</span>`}</div>
                <div class="muted">${esc((r.occurred_at || '').slice(0, 16))} · ${esc(r.wallet_name || '')} · Tổng trả: <b>${formatVnd(r.total_paid)}</b> · Phần của bạn: <b style="color:var(--expense)">${formatVnd(r.my_share)}</b></div>
              </div>
              <span class="budget-pct-badge" style="background:${allPaid ? 'var(--income)' : 'var(--warning)'}">${pct}%</span>
            </div>
            <div class="goal-amounts">Đã nhận lại: <b style="color:var(--income)">${formatVnd(r.collected_amount)}</b> <span class="muted">/ ${formatVnd(r.total_owed)}</span></div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${pct}%;background:${allPaid ? 'var(--income-grad)' : 'linear-gradient(90deg,#f59e0b,#10b981)'}"></div>
            </div>
            <div class="reimb-checklist">${membersHtml}</div>
            <div class="btn-row" style="justify-content:space-between;margin-top:4px">
              ${!allPaid ? `<button type="button" class="btn btn-sm btn-primary" data-reimb-all-paid="${r.id}">Đã nhận hết tất cả ✓</button>` : '<span></span>'}
              <button type="button" class="btn btn-sm btn-danger-outline" data-del-reimb="${r.id}">Xóa</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderReimbDraftMembers() {
    const wrap = $('reimb-members-editor');
    if (!wrap) return;
    wrap.innerHTML = state.reimbDraftMembers
      .map(
        (m, idx) => `
        <div class="reimb-member-input-row" data-draft-idx="${idx}">
          <input type="text" class="input-field reimb-m-name" placeholder="Tên người ${idx + 1} (vd: Lan)" value="${esc(m.person_name)}" />
          <input type="number" class="input-field reimb-m-amt" placeholder="Số tiền (VND)" value="${m.amount || ''}" min="1000" step="1000" />
          <button type="button" class="icon-btn reimb-m-del" title="Xóa dòng">&times;</button>
        </div>
      `
      )
      .join('');
    updateReimbLiveSummary();
  }

  function updateReimbLiveSummary() {
    const sumEl = $('reimb-live-summary');
    if (!sumEl) return;
    const total = Number($('reimb-total')?.value) || 0;
    const myShare = Number($('reimb-my-share')?.value) || 0;
    const othersSum = state.reimbDraftMembers.reduce((a, m) => a + (Number(m.amount) || 0), 0);
    const diff = total - (myShare + othersSum);
    const diffNote =
      total > 0 && diff !== 0
        ? ` · <span style="color:var(--warning)">Lệch tổng: ${diff > 0 ? '+' : ''}${formatVnd(diff)}</span>`
        : total > 0
        ? ' · <span style="color:var(--income)">Khớp tổng ✓</span>'
        : '';
    sumEl.innerHTML = `Phần thực chi của bạn: <b>${formatVnd(myShare)}</b> · Chờ mọi người chuyển lại: <b style="color:var(--primary)">${formatVnd(othersSum)}</b>${diffNote}`;
  }

  function autoSplitReimbursement() {
    const total = Math.round(Number($('reimb-total').value) || 0);
    if (total <= 0) {
      toast('Nhập tổng số tiền bạn đã trả trước (vd: 604000)', 'error');
      return;
    }
    const raw = ($('reimb-quick-names').value || '').trim();
    let names = [];
    if (/^\d+$/.test(raw)) {
      const n = Math.min(Math.max(parseInt(raw, 10), 1), 30);
      names = Array.from({ length: n }, (_, i) => `Người ${i + 1}`);
    } else if (raw.length > 0) {
      names = raw
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (state.reimbDraftMembers.length > 0) {
      names = state.reimbDraftMembers.map((m, i) => m.person_name.trim() || `Người ${i + 1}`);
    }

    if (names.length === 0) {
      toast('Nhập tên mọi người (vd: Lan, Minh, Hùng) hoặc gõ số người (vd: 5)', 'error');
      return;
    }

    const includeMe = $('reimb-include-me').checked;
    const divisor = includeMe ? names.length + 1 : names.length;
    // Cleanly round each colleague's share down to nearest 1,000 VND
    const perPerson = Math.floor(total / divisor / 1000) * 1000 || Math.round(total / divisor);

    if (includeMe) {
      const othersTotal = perPerson * names.length;
      const myShare = Math.max(0, total - othersTotal);
      $('reimb-my-share').value = myShare;
      state.reimbDraftMembers = names.map((name) => ({ person_name: name, amount: perPerson }));
    } else {
      $('reimb-my-share').value = 0;
      const base = perPerson;
      const rem = total - base * names.length;
      state.reimbDraftMembers = names.map((name, idx) => ({
        person_name: name,
        amount: idx === 0 ? base + rem : base
      }));
    }

    renderReimbDraftMembers();
    toast(`Đã chia đều cho ${names.length} người (${formatVnd(perPerson)}/người)!`, 'success');
  }

  function renderGoalsPanel() {
    const totalSaved = state.goals.reduce((a, g) => a + (g.current_amount || 0), 0);
    const totalTarget = state.goals.reduce((a, g) => a + (g.target_amount || 0), 0);
    $('goals-total-saved').textContent =
      state.goals.length > 0 ? `Đã tích lũy: ${formatVnd(totalSaved)} / ${formatVnd(totalTarget)}` : '';

    const list = $('goals-list');
    if (!state.goals.length) {
      list.innerHTML = '<div class="empty-state">Chưa có hũ tiết kiệm nào. Hãy tạo hũ đầu tiên (vd: Quỹ dự phòng, Du lịch, Mua xe...).</div>';
      return;
    }

    list.innerHTML = state.goals
      .map((g) => {
        const pct = Math.min(Math.round((g.current_amount / g.target_amount) * 100), 100);
        const remain = Math.max(g.target_amount - g.current_amount, 0);
        return `
          <div class="goal-card">
            <div class="goal-top">
              <div>
                <div class="goal-name">${esc(g.name)}</div>
                <div class="muted">${g.deadline ? 'Mục tiêu: ' + esc(g.deadline) : 'Không giới hạn thời gian'} · ${remain > 0 ? 'Còn thiếu ' + formatVnd(remain) : '🎉 Đã hoàn thành!'}</div>
              </div>
              <span class="budget-pct-badge" style="background:${esc(g.color)}">${pct}%</span>
            </div>
            <div class="goal-amounts">${formatVnd(g.current_amount)} <span class="muted">/ ${formatVnd(g.target_amount)}</span></div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${pct}%;background:linear-gradient(90deg,${esc(g.color)},${esc(g.color)}aa)"></div>
            </div>
            <div class="goal-quick-actions">
              <button type="button" class="chip-btn" data-goal-add="${g.id}" data-amt="100000">+100k</button>
              <button type="button" class="chip-btn" data-goal-add="${g.id}" data-amt="500000">+500k</button>
              <button type="button" class="chip-btn" data-goal-add="${g.id}" data-amt="1000000">+1tr</button>
              <button type="button" class="chip-btn" data-goal-custom="${g.id}">+ Tự nhập</button>
              <button type="button" class="btn btn-sm btn-danger-outline" style="margin-left:auto" data-del-goal="${g.id}">Xóa</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderRecurringPanel() {
    const recType = $('rec-type').value || 'expense';
    const cats = state.categories.filter((c) => c.type === recType);
    const curCat = $('rec-category').value;
    $('rec-category').innerHTML = cats.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    if (curCat && cats.some((c) => c.id === curCat)) $('rec-category').value = curCat;
    $('rec-wallet').innerHTML = state.wallets.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('');

    const curMonth = getCurrentMonthStr();
    const monthlyFixed = state.recurring.filter((r) => r.type === 'expense').reduce((a, r) => a + r.amount, 0);
    $('recurring-monthly-total').textContent = monthlyFixed > 0 ? `Chi cố định/tháng: ${formatVnd(monthlyFixed)}` : '';

    const list = $('recurring-list');
    if (!state.recurring.length) {
      list.innerHTML = '<div class="empty-state">Chưa có khoản định kỳ nào (Tiền nhà, Internet, Netflix, Gym, Lương...).</div>';
      return;
    }

    list.innerHTML = state.recurring
      .map((r) => {
        const logged = r.last_logged_month === curMonth;
        return `
          <div class="tpl-manage-row">
            <div>
              <strong>${esc(r.name)}</strong>
              ${logged ? '<span class="status-pill-ok">Đã ghi tháng này ✓</span>' : '<span class="status-pill-pending">Chưa ghi tháng này</span>'}
              <div class="muted">Ngày ${r.day_of_month} hàng tháng · ${esc(r.category_name || '')} · <b style="color:${r.type === 'income' ? 'var(--income)' : 'var(--expense)'}">${r.type === 'income' ? '+' : '-'}${formatVnd(r.amount)}</b></div>
            </div>
            <div class="btn-row">
              ${!logged ? `<button type="button" class="btn btn-sm btn-primary" data-log-rec="${r.id}">Ghi tháng này</button>` : ''}
              <button type="button" class="btn btn-sm btn-danger-outline" data-del-rec="${r.id}">Xóa</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderDebtsPanel() {
    const openLend = state.debts
      .filter((d) => d.status === 'open' && d.direction === 'lend')
      .reduce((a, b) => a + (b.remaining_amount ?? Math.max(b.amount - (b.paid_amount || 0), 0)), 0);
    const openBorrow = state.debts
      .filter((d) => d.status === 'open' && d.direction === 'borrow')
      .reduce((a, b) => a + (b.remaining_amount ?? Math.max(b.amount - (b.paid_amount || 0), 0)), 0);
    $('debts-summary-pill').textContent = `Tôi đang nợ: ${formatVnd(openBorrow)} · Cho vay: ${formatVnd(openLend)}`;

    const list = $('debts-list');
    if (!state.debts.length) {
      list.innerHTML = '<div class="empty-state">Sổ Vay / Nợ đang trống — bấm nút Thẻ tín dụng VPBank hoặc Shopee SPayLater bên trái để thêm nhanh!</div>';
      return;
    }

    list.innerHTML = state.debts
      .map((d) => {
        const isOpen = d.status === 'open';
        const paid = Number(d.paid_amount) || 0;
        const rem = d.remaining_amount ?? Math.max(d.amount - paid, 0);
        const badge =
          d.direction === 'lend'
            ? '<span class="status-pill-ok">Cho vay</span>'
            : '<span class="status-pill-borrow">Tôi đang nợ</span>';
        const paidNote = paid > 0 && isOpen ? ` · Đã trả ${formatVnd(paid)} / ${formatVnd(d.amount)}` : '';
        return `
          <div class="tpl-manage-row" style="${isOpen ? '' : 'opacity:0.65'}">
            <div>
              <strong>${esc(d.person_name)}</strong> ${badge}
              ${!isOpen ? '<span class="tag-pill">Đã thanh toán ✓</span>' : ''}
              <div class="muted">${esc(d.note || 'Không ghi chú')}${d.due_date ? ' · Hạn: ' + esc(d.due_date) : ''} · Còn lại: <b style="color:${d.direction === 'borrow' ? 'var(--expense)' : 'var(--income)'}">${formatVnd(isOpen ? rem : d.amount)}</b>${paidNote}</div>
            </div>
            <div class="btn-row">
              ${isOpen ? `<button type="button" class="btn btn-sm btn-outline" data-pay-debt="${d.id}" data-rem="${rem}">Trả 1 phần</button>` : ''}
              ${isOpen ? `<button type="button" class="btn btn-sm btn-primary" data-settle-debt="${d.id}">Trả hết ✓</button>` : ''}
              <button type="button" class="btn btn-sm btn-danger-outline" data-del-debt="${d.id}">Xóa</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderTransfersPanel() {
    const wOpts = state.wallets.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('');
    const fSel = $('tr-from');
    const tSel = $('tr-to');
    const prevF = fSel.value || 'wallet_bank';
    const prevT = tSel.value || 'wallet_cash';
    fSel.innerHTML = wOpts;
    tSel.innerHTML = wOpts;
    fSel.value = prevF;
    tSel.value = prevT;

    const list = $('transfers-list');
    if (!state.transfers.length) {
      list.innerHTML = '<div class="empty-state">Chưa có giao dịch chuyển tiền nội bộ giữa các ví.</div>';
      return;
    }
    list.innerHTML = state.transfers
      .map(
        (tr) => `
        <div class="tpl-manage-row">
          <div>
            <strong>${esc(tr.from_wallet_name)} → ${esc(tr.to_wallet_name)}</strong>
            <div class="muted">${esc(tr.occurred_at)} · ${esc(tr.note || 'Chuyển ví nội bộ')} · <b style="color:var(--info)">${formatVnd(tr.amount)}</b></div>
          </div>
          <button type="button" class="btn btn-sm btn-danger-outline" data-del-transfer="${tr.id}">Xóa</button>
        </div>
      `
      )
      .join('');
  }

  // --- Settings View ---
  function renderSettingsView() {
    const s = state.settings;
    $('set-gmail-enabled').checked = s.gmail_enabled === 'true';
    $('set-gmail-email').value = s.gmail_email || '';
    $('set-gmail-password').value = '';
    $('set-gmail-pass-hint').textContent = s.gmail_app_password_set
      ? 'Đã lưu App Password. Để trống nếu không muốn thay đổi.'
      : 'Chưa nhập App Password.';
    $('set-gmail-poll').value = s.gmail_poll_minutes || '2';
    $('set-gmail-lookback').value = s.gmail_lookback_days || '3';
    $('set-gmail-auto-approve').checked = s.gmail_auto_approve === 'true';

    $('set-sound-enabled').checked = s.sound_enabled !== 'false';
    $('set-tg-enabled').checked = s.telegram_enabled === 'true';
    $('set-tg-token').value = '';
    $('set-tg-token-hint').textContent = s.telegram_bot_token_set
      ? 'Đã lưu Bot Token. Để trống nếu giữ nguyên.'
      : '';
    $('set-tg-chatid').value = s.telegram_chat_id || '';

    updateBrowserNotifStatus();

    if (state.network) {
      $('settings-network-box').innerHTML = `
        <div>Địa chỉ trên PC: <code>${esc(state.network.localhost_url)}</code></div>
        <div>Địa chỉ mở trên Điện thoại (cùng Wi-Fi): <code>${esc(state.network.primary_lan_url)}</code></div>
      `;
    }

    // Auto-backup status
    const backupEl = $('auto-backup-status');
    if (backupEl) {
      const bCount = (state.backups || []).length;
      backupEl.textContent = s.last_auto_backup
        ? `Bản sao lưu tự động gần nhất: ${s.last_auto_backup} (${bCount} bản lưu trong data/backups/)`
        : `Hiện có ${bCount} bản sao lưu tự động trong thư mục data/backups/`;
    }

    // Auto-rules UI
    $('rule-category').innerHTML = state.categories
      .map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${c.type === 'income' ? 'Thu' : 'Chi'})</option>`)
      .join('');
    $('rule-wallet').innerHTML =
      `<option value="">Giữ ví mặc định</option>` +
      state.wallets.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('');

    const rulesList = $('rules-list');
    if (!state.auto_rules.length) {
      rulesList.innerHTML = '<div class="muted">Chưa có quy tắc tùy chỉnh nào.</div>';
    } else {
      rulesList.innerHTML = state.auto_rules
        .map(
          (r) => `
          <div class="tpl-manage-row">
            <div>
              <strong>"${esc(r.keyword)}"</strong> → <span class="tag-pill">${esc(r.category_name || r.category_id)}</span>
              ${r.wallet_name ? `<span class="tag-pill">${esc(r.wallet_name)}</span>` : ''}
              ${r.rename_note ? `<div class="muted">Đổi ghi chú thành: <b>${esc(r.rename_note)}</b></div>` : ''}
            </div>
            <button type="button" class="btn btn-sm btn-danger-outline" data-del-rule="${r.id}">Xóa</button>
          </div>
        `
        )
        .join('');
    }

    // Custom wallets & categories lists
    const customWallets = state.wallets.filter((w) => String(w.id).startsWith('wallet_custom_'));
    $('custom-wallets-list').innerHTML = customWallets.length
      ? customWallets
          .map(
            (w) => `
            <div class="tpl-manage-row">
              <div><span class="legend-dot" style="display:inline-block;background:${esc(w.color)};margin-right:6px"></span><strong>${esc(w.name)}</strong> <span class="muted">(Đầu kỳ: ${formatVnd(w.initial_balance)})</span></div>
              <button type="button" class="btn btn-sm btn-danger-outline" data-del-wallet="${esc(w.id)}">Xóa</button>
            </div>
          `
          )
          .join('')
      : '<div class="muted">Chưa thêm ví tùy chỉnh (đang dùng 4 ví mặc định).</div>';

    const customCats = state.categories.filter((c) => String(c.id).startsWith('cat_custom_'));
    $('custom-categories-list').innerHTML = customCats.length
      ? customCats
          .map(
            (c) => `
            <div class="tpl-manage-row">
              <div><span class="legend-dot" style="display:inline-block;background:${esc(c.color)};margin-right:6px"></span><strong>${esc(c.name)}</strong> <span class="muted">(${c.type === 'income' ? 'Thu nhập' : 'Chi tiêu'})</span></div>
              <button type="button" class="btn btn-sm btn-danger-outline" data-del-cat="${esc(c.id)}">Xóa</button>
            </div>
          `
          )
          .join('')
      : '<div class="muted">Chưa thêm danh mục tùy chỉnh.</div>';

    // PIN settings
    $('set-pin-enabled').checked = s.pin_enabled === 'true';
    $('set-pin-code').value = '';
    $('set-pin-hint').textContent = s.pin_set
      ? 'Đã thiết lập mã PIN. Nhập mã mới nếu muốn đổi.'
      : 'Chưa đặt mã PIN. Nhập 4–6 chữ số rồi bấm Lưu PIN để kích hoạt.';
  }

  function updateBrowserNotifStatus() {
    const el = $('browser-notif-status');
    const btn = $('enable-browser-notif-btn');
    if (!('Notification' in window)) {
      el.textContent = 'Trình duyệt hiện tại không hỗ trợ Web Notification.';
      btn.disabled = true;
      return;
    }
    if (Notification.permission === 'granted') {
      el.textContent = 'Đã bật! Bạn sẽ nhận thông báo khi Gmail có giao dịch mới.';
      btn.textContent = 'Đã bật ✓';
    } else if (Notification.permission === 'denied') {
      el.textContent = 'Quyền thông báo đang bị chặn trong cài đặt trình duyệt.';
      btn.textContent = 'Bị chặn';
    } else {
      el.textContent = 'Bấm nút bên cạnh để cho phép hiển thị thông báo.';
      btn.textContent = 'Bật thông báo';
    }
  }

  async function requestNotificationPermission() {
    if (!('Notification' in window)) {
      toast('Trình duyệt không hỗ trợ thông báo đẩy', 'error');
      return;
    }
    const perm = await Notification.requestPermission();
    updateBrowserNotifStatus();
    if (perm === 'granted') {
      toast('Đã bật thông báo trình duyệt!', 'success');
      new Notification('SổChi Local', {
        body: 'Thông báo giao dịch ngân hàng đã sẵn sàng!',
        icon: '/icon.svg'
      });
    }
  }

  function openQrModal() {
    if (!state.network) return;
    $('qr-modal-img').src = state.network.qr_data_url;
    $('qr-modal-url').textContent = state.network.primary_lan_url;
    $('qr-modal').classList.remove('hidden');
  }

  // --- Real-time SSE ---
  function connectSSE() {
    if (state.sse) {
      try {
        state.sse.close();
      } catch {}
    }
    const es = new EventSource('/api/events');
    state.sse = es;

    es.addEventListener('data_changed', () => {
      loadBootstrap();
    });

    es.addEventListener('gmail_sync_status', (e) => {
      try {
        const d = JSON.parse(e.data);
        if (d.last_sync) state.settings.last_gmail_sync = d.last_sync;
        if (d.status) state.settings.last_gmail_status = d.status;
        updateSyncStatusUI(Boolean(d.syncing), d.status, Boolean(d.error));
      } catch {}
    });

    es.addEventListener('bank_notification', (e) => {
      try {
        const d = JSON.parse(e.data);
        const item = d.pending;
        if (!item) return;

        playChime();
        const sign = item.type === 'income' ? '+' : '-';
        const msg = `${item.bank_name}: ${sign}${formatVnd(item.amount)} — ${item.note}`;

        // Live banner inside app
        $('live-bank-alert-text').innerHTML = d.auto_approved
          ? `<strong>Đã tự động ghi từ Gmail:</strong> ${esc(msg)}`
          : `<strong>Giao dịch ngân hàng mới:</strong> ${esc(msg)}`;
        $('live-bank-alert').classList.remove('hidden');

        // Native Browser Notification
        if ('Notification' in window && Notification.permission === 'granted') {
          const n = new Notification(`💸 ${item.bank_name}: ${sign}${formatVnd(item.amount)}`, {
            body: `${item.note} (${d.auto_approved ? 'Đã tự động lưu' : 'Bấm để duyệt vào sổ'})`,
            icon: '/icon.svg'
          });
          n.onclick = () => {
            window.focus();
            switchView('inbox');
          };
        }

        toast(`📩 ${msg}`, 'success');
        loadBootstrap();
      } catch {}
    });

    es.onerror = () => {
      es.close();
      setTimeout(connectSSE, 4000);
    };
  }

  // --- Event Listeners ---
  function bindEvents() {
    // Navigation buttons
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.nav));
    });

    // Theme, Palette, Privacy & QR & Scan
    $('privacy-toggle-btn').addEventListener('click', togglePrivacy);
    $('mobile-privacy-btn').addEventListener('click', togglePrivacy);
    $('theme-toggle-btn').addEventListener('click', toggleTheme);
    $('mobile-theme-btn').addEventListener('click', toggleTheme);
    const settingsThemeBtn = $('settings-theme-btn');
    if (settingsThemeBtn) settingsThemeBtn.addEventListener('click', toggleTheme);

    document.querySelectorAll('.palette-dot[data-palette], .palette-card[data-palette]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyPalette(btn.dataset.palette, true);
        toast('Đã đổi bảng màu giao diện!', 'success');
      });
    });
    $('notif-perm-btn').addEventListener('click', requestNotificationPermission);
    $('enable-browser-notif-btn').addEventListener('click', requestNotificationPermission);
    $('open-qr-btn')?.addEventListener('click', openQrModal);
    $('dash-qr-btn')?.addEventListener('click', openQrModal);
    $('settings-qr-btn')?.addEventListener('click', openQrModal);

    $('quick-scan-btn').addEventListener('click', runManualGmailScan);
    $('mobile-scan-btn').addEventListener('click', runManualGmailScan);
    $('inbox-scan-btn').addEventListener('click', runManualGmailScan);
    $('simulate-bank-btn').addEventListener('click', runSimulation);

    // Live alert banner
    $('live-alert-open-btn').addEventListener('click', () => {
      $('live-bank-alert').classList.add('hidden');
      switchView('inbox');
    });
    $('live-alert-close-btn').addEventListener('click', () => {
      $('live-bank-alert').classList.add('hidden');
    });

    // Copy LAN URL
    $('copy-lan-url-btn').addEventListener('click', async () => {
      const url = $('qr-modal-url').textContent;
      try {
        await navigator.clipboard.writeText(url);
        toast('Đã sao chép địa chỉ LAN!', 'success');
      } catch {
        toast('Hãy bôi đen và copy địa chỉ trên', 'info');
      }
    });

    // Close modals
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => $(btn.dataset.closeModal).classList.add('hidden'));
    });
    document.querySelectorAll('.modal-backdrop').forEach((bg) => {
      bg.addEventListener('click', (e) => {
        if (e.target === bg) bg.classList.add('hidden');
      });
    });

    // Quick Entry interactions
    $('quick-type-toggle').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.quick.type = btn.dataset.type;
      renderQuickView();
    });

    $('quick-wallet-pills').addEventListener('click', (e) => {
      const pill = e.target.closest('.wallet-pill');
      if (!pill) return;
      state.quick.walletId = pill.dataset.wallet;
      renderQuickView();
    });

    $('quick-category-grid').addEventListener('click', (e) => {
      const tile = e.target.closest('.cat-tile');
      if (!tile) return;
      state.quick.categoryId = tile.dataset.cat;
      renderQuickView();
    });

    $('quick-templates-list').addEventListener('click', (e) => {
      const chip = e.target.closest('.tpl-chip');
      if (!chip) return;
      logFromTemplate(parseInt(chip.dataset.tplId, 10));
    });

    document.querySelectorAll('.chip-btn[data-add]').forEach((btn) => {
      btn.addEventListener('click', () => addQuickChipAmount(parseInt(btn.dataset.add, 10)));
    });

    $('quick-numpad').addEventListener('click', (e) => {
      const keyBtn = e.target.closest('.num-key[data-key]');
      if (!keyBtn) return;
      handleNumpadKey(keyBtn.dataset.key);
    });

    $('quick-submit-btn').addEventListener('click', submitQuickTransaction);

    // Dashboard month switcher
    $('prev-month-btn').addEventListener('click', () => {
      state.month = shiftMonth(state.month, -1);
      loadDashboard();
    });
    $('next-month-btn').addEventListener('click', () => {
      state.month = shiftMonth(state.month, 1);
      loadDashboard();
    });

    // Click any transaction row, mini breakdown row, or statement table row to edit
    document.addEventListener('click', (e) => {
      const row = e.target.closest('[data-edit-tx]');
      if (row) {
        openEditModal(parseInt(row.dataset.editTx, 10));
      }
    });

    // Edit transaction form
    $('edit-tx-type').addEventListener('change', (e) => {
      populateEditCategoryOptions(e.target.value, null);
    });

    $('edit-tx-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = parseInt($('edit-tx-id').value, 10);
      try {
        await api(`/api/transactions/${id}`, {
          method: 'PUT',
          body: {
            type: $('edit-tx-type').value,
            amount: parseInt($('edit-tx-amount').value, 10),
            category_id: $('edit-tx-category').value,
            wallet_id: $('edit-tx-wallet').value,
            occurred_at: $('edit-tx-date').value.replace('T', ' ') + ':00',
            note: $('edit-tx-note').value.trim()
          }
        });
        $('edit-tx-modal').classList.add('hidden');
        toast('Đã cập nhật giao dịch', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('delete-tx-btn').addEventListener('click', async () => {
      const id = parseInt($('edit-tx-id').value, 10);
      if (!confirm('Bạn có chắc muốn xóa giao dịch này?')) return;
      try {
        await api(`/api/transactions/${id}`, { method: 'DELETE' });
        $('edit-tx-modal').classList.add('hidden');
        toast('Đã xóa giao dịch', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    const convTransferBtn = $('convert-tx-to-transfer-btn');
    if (convTransferBtn) {
      convTransferBtn.addEventListener('click', async () => {
        const id = parseInt($('edit-tx-id').value, 10);
        const note = $('edit-tx-note').value.trim() || 'Chuyển ví nội bộ / Trả thẻ';
        try {
          await api(`/api/transactions/${id}/convert-to-transfer`, {
            method: 'POST',
            body: { to_wallet_id: 'wallet_card', note }
          });
          $('edit-tx-modal').classList.add('hidden');
          toast('Đã chuyển sang Chuyển ví nội bộ (không tính vào tổng chi)', 'success');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    // Dashboard: Unclassified 1-by-1 rapid triage bar ("Chi vào việc gì?")
    const ucToggle = $('dash-unclassified-toggle-btn');
    if (ucToggle) {
      ucToggle.addEventListener('click', () => {
        state.unclassifiedOpen = !state.unclassifiedOpen;
        if (state.stats) renderUnclassifiedCard(state.stats);
        if (state.unclassifiedOpen) {
          setTimeout(() => document.querySelector('#dash-unclassified-list .uc-purpose-input')?.focus(), 40);
        }
      });
    }
    const ucPrev = $('dash-uc-prev-btn');
    if (ucPrev) {
      ucPrev.addEventListener('click', () => {
        const len = (state.stats?.unclassified_expenses || []).length;
        if (len <= 1) return;
        state.unclassifiedIdx = (state.unclassifiedIdx - 1 + len) % len;
        renderUnclassifiedCard(state.stats);
      });
    }
    const ucNext = $('dash-uc-next-btn');
    if (ucNext) {
      ucNext.addEventListener('click', () => {
        const len = (state.stats?.unclassified_expenses || []).length;
        if (len <= 1) return;
        state.unclassifiedIdx = (state.unclassifiedIdx + 1) % len;
        renderUnclassifiedCard(state.stats);
      });
    }

    const ucList = $('dash-unclassified-list');
    if (ucList) {
      ucList.addEventListener('click', async (e) => {
        const row = e.target.closest('.uc-item');
        if (!row) return;
        const txId = parseInt(row.dataset.ucTx, 10);

        const chip = e.target.closest('[data-uc-pick-cat]');
        if (chip) {
          const sel = row.querySelector('.uc-cat-select');
          if (sel) sel.value = chip.dataset.ucPickCat;
          row.querySelectorAll('.uc-cat-chip').forEach((c) => c.classList.toggle('active', c === chip));
          row.querySelector('.uc-purpose-input')?.focus();
          return;
        }

        if (e.target.closest('.uc-save-btn')) {
          const purposeInput = row.querySelector('.uc-purpose-input');
          const catSel = row.querySelector('.uc-cat-select');
          const remChk = row.querySelector('.uc-remember-chk');
          const note = purposeInput?.value.trim() || catSel?.selectedOptions[0]?.textContent || '';
          const category_id = catSel?.value;
          const remember_keyword = remChk?.checked ? row.dataset.ucRecipient : '';
          try {
            await api(`/api/transactions/${txId}/classify`, {
              method: 'POST',
              body: { note, category_id, remember_keyword }
            });
            toast(remember_keyword ? `Đã lưu & nhớ tự phân loại cho ${remember_keyword}` : 'Đã lưu mục đích chi tiêu!', 'success');
            loadBootstrap();
          } catch (err) {
            toast(err.message, 'error');
          }
          return;
        }

        if (e.target.closest('.uc-transfer-btn')) {
          const note = row.querySelector('.uc-purpose-input')?.value.trim() || 'Chuyển ví nội bộ / Trả thẻ tín dụng';
          try {
            await api(`/api/transactions/${txId}/convert-to-transfer`, {
              method: 'POST',
              body: { to_wallet_id: 'wallet_card', note }
            });
            toast('Đã đổi sang Chuyển ví / Trả thẻ (không tính vào chi tiêu)', 'success');
            loadBootstrap();
          } catch (err) {
            toast(err.message, 'error');
          }
        }
      });

      ucList.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.classList.contains('uc-purpose-input')) {
          e.preventDefault();
          e.target.closest('.uc-item')?.querySelector('.uc-save-btn')?.click();
        }
      });
    }

    // Dashboard: Clickable Donut Legend & Purpose Breakdown filters/sort
    const catLegend = $('category-legend-container');
    if (catLegend) {
      catLegend.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-filter-purpose-cat]');
        if (!btn) return;
        const cid = btn.dataset.filterPurposeCat;
        state.purposeFilter = state.purposeFilter === cid ? 'all' : cid;
        if (state.stats) {
          renderCategoryDonut(state.stats.by_category || [], state.stats.total_expense);
          renderPurposeBreakdown(state.stats);
        }
        $('dash-purpose-card')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }

    const purposeFilters = $('dash-purpose-filters');
    if (purposeFilters) {
      purposeFilters.addEventListener('click', (e) => {
        const pill = e.target.closest('[data-purpose-filter]');
        if (!pill) return;
        state.purposeFilter = pill.dataset.purposeFilter;
        if (state.stats) {
          renderCategoryDonut(state.stats.by_category || [], state.stats.total_expense);
          renderPurposeBreakdown(state.stats);
        }
      });
    }

    const purposeSort = $('dash-purpose-sort');
    if (purposeSort) {
      purposeSort.addEventListener('click', (e) => {
        const tab = e.target.closest('[data-purpose-sort]');
        if (!tab) return;
        state.purposeSort = tab.dataset.purposeSort;
        if (state.stats) renderPurposeBreakdown(state.stats);
      });
    }

    // Transactions filter, period presets & 3-mode history switcher
    ['filter-month', 'filter-type', 'filter-category', 'filter-source'].forEach((id) => {
      $(id).addEventListener('change', () => {
        if (id === 'filter-month') {
          $('filter-from-date').value = '';
          $('filter-to-date').value = '';
        }
        loadTransactions();
      });
    });
    ['filter-from-date', 'filter-to-date'].forEach((id) => {
      $(id).addEventListener('change', () => {
        $('filter-month').value = '';
        document.querySelectorAll('#history-period-presets [data-period]').forEach((b) => b.classList.remove('active'));
        loadTransactions();
      });
    });
    $('history-period-presets').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-period]');
      if (!btn) return;
      applyHistoryPeriodPreset(btn.dataset.period);
    });
    $('history-view-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-history-mode]');
      if (!btn) return;
      state.historyMode = btn.dataset.historyMode;
      renderTransactionsLedger();
    });

    // Click category dashboard card / stacked bar segment to expand or collapse items
    $('transactions-grouped-list').addEventListener('click', (e) => {
      const toggleAll = e.target.closest('#hdash-toggle-all-btn');
      if (toggleAll) {
        const allKeys = Array.from(
          new Set(state.transactions.map((t) => `${t.type}:${t.category_id || 'other'}`))
        );
        const anyOpen = allKeys.some((k) => state.expandedHistoryCats.has(k));
        if (anyOpen) {
          state.expandedHistoryCats.clear();
        } else {
          allKeys.forEach((k) => state.expandedHistoryCats.add(k));
        }
        renderTransactionsLedger();
        return;
      }

      const catBtn = e.target.closest('[data-toggle-hcat]');
      if (catBtn) {
        const key = catBtn.dataset.toggleHcat;
        if (state.expandedHistoryCats.has(key)) {
          state.expandedHistoryCats.delete(key);
        } else {
          state.expandedHistoryCats.add(key);
        }
        renderTransactionsLedger();
      }
    });
    // Auto-save Gmail enabled switch on direct toggle
    $('set-gmail-enabled').addEventListener('change', async (e) => {
      const on = e.target.checked;
      if (on && !$('set-gmail-email').value.trim()) return;
      try {
        await api('/api/settings', { method: 'PUT', body: { gmail_enabled: on ? 'true' : 'false' } });
        toast(on ? 'Đã bật tự động quét Gmail!' : 'Đã tạm tắt quét Gmail', 'info');
        if (on) runManualGmailScan();
      } catch {}
    });
    let searchTimer = null;
    $('filter-search').addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadTransactions, 240);
    });
    $('export-csv-btn').addEventListener('click', () => {
      const m = $('filter-month').value;
      window.location.href = `/api/transactions/export/csv${m ? '?month=' + encodeURIComponent(m) : ''}`;
    });

    // Inbox tabs & actions
    document.querySelectorAll('[data-inbox-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.inboxFilter = btn.dataset.inboxFilter;
        document.querySelectorAll('[data-inbox-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        loadInbox();
      });
    });

    $('pending-list').addEventListener('click', async (e) => {
      const card = e.target.closest('.pending-card');
      if (!card) return;
      const id = parseInt(card.dataset.pendingId, 10);

      const chip = e.target.closest('[data-pending-pick-cat]');
      if (chip) {
        const sel = card.querySelector('.pending-cat-select');
        if (sel) sel.value = chip.dataset.pendingPickCat;
        card.querySelectorAll('[data-pending-pick-cat]').forEach((c) => c.classList.toggle('active', c === chip));
        card.querySelector('.pending-note-input')?.focus();
        return;
      }

      if (e.target.closest('.pending-approve-btn')) {
        const note = card.querySelector('.pending-note-input')?.value.trim();
        const category_id = card.querySelector('.pending-cat-select')?.value;
        const wallet_id = card.querySelector('.pending-wallet-select')?.value;
        const remember_keyword = card.querySelector('.pending-remember-chk')?.checked ? card.dataset.pendingRecipient : '';
        try {
          await api(`/api/pending/${id}/approve`, {
            method: 'POST',
            body: { note, category_id, wallet_id, remember_keyword }
          });
          toast(remember_keyword ? `Đã lưu & nhớ phân loại cho ${remember_keyword}!` : 'Đã lưu giao dịch từ Gmail vào sổ!', 'success');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
      } else if (e.target.closest('.pending-dismiss-btn')) {
        try {
          await api(`/api/pending/${id}/dismiss`, { method: 'POST' });
          toast('Đã bỏ qua giao dịch này', 'info');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
      }
    });

    // Budgets & Templates
    $('save-monthly-budget-btn').addEventListener('click', async () => {
      try {
        await api('/api/settings', {
          method: 'PUT',
          body: { monthly_budget: $('monthly-budget-input').value || '0' }
        });
        toast('Đã lưu ngân sách tháng', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('category-budgets-list').addEventListener('change', async (e) => {
      const inp = e.target.closest('[data-cat-budget]');
      if (!inp) return;
      try {
        await api(`/api/categories/${encodeURIComponent(inp.dataset.catBudget)}/budget`, {
          method: 'PUT',
          body: { budget_limit: Number(inp.value) || 0 }
        });
        toast('Đã cập nhật hạn mức danh mục', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('add-template-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/templates', {
          method: 'POST',
          body: {
            label: $('tpl-label').value.trim(),
            amount: Number($('tpl-amount').value),
            category_id: $('tpl-category').value,
            wallet_id: $('tpl-wallet').value
          }
        });
        $('tpl-label').value = '';
        $('tpl-amount').value = '';
        toast('Đã thêm mẫu chi nhanh!', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('templates-manager-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del-tpl]');
      if (!btn) return;
      try {
        await api(`/api/templates/${btn.dataset.delTpl}`, { method: 'DELETE' });
        toast('Đã xóa mẫu', 'info');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Settings: Gmail
    $('test-gmail-btn').addEventListener('click', async () => {
      const btn = $('test-gmail-btn');
      btn.disabled = true;
      btn.textContent = 'Đang kiểm tra...';
      try {
        const passInput = $('set-gmail-password').value.trim();
        const res = await api('/api/gmail/test', {
          method: 'POST',
          body: {
            gmail_email: $('set-gmail-email').value.trim(),
            gmail_app_password: passInput || '__KEEP__'
          }
        });
        toast(res.message, 'success');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Kiểm tra kết nối';
      }
    });

    $('save-gmail-btn').addEventListener('click', async () => {
      try {
        const passInput = $('set-gmail-password').value.trim();
        await api('/api/settings', {
          method: 'PUT',
          body: {
            gmail_enabled: $('set-gmail-enabled').checked ? 'true' : 'false',
            gmail_email: $('set-gmail-email').value.trim(),
            gmail_app_password: passInput || '__KEEP__',
            gmail_poll_minutes: $('set-gmail-poll').value || '2',
            gmail_lookback_days: $('set-gmail-lookback').value || '3',
            gmail_auto_approve: $('set-gmail-auto-approve').checked ? 'true' : 'false'
          }
        });
        toast('Đã lưu cấu hình Gmail!', 'success');
        await loadBootstrap();
        if ($('set-gmail-enabled').checked) {
          runManualGmailScan();
        }
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Settings: Notifications & Telegram
    $('test-tg-btn').addEventListener('click', async () => {
      try {
        const tokenInput = $('set-tg-token').value.trim();
        await api('/api/telegram/test', {
          method: 'POST',
          body: {
            telegram_bot_token: tokenInput || '__KEEP__',
            telegram_chat_id: $('set-tg-chatid').value.trim()
          }
        });
        toast('Đã gửi tin nhắn thử tới Telegram!', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('save-notif-btn').addEventListener('click', async () => {
      try {
        const tokenInput = $('set-tg-token').value.trim();
        await api('/api/settings', {
          method: 'PUT',
          body: {
            sound_enabled: $('set-sound-enabled').checked ? 'true' : 'false',
            telegram_enabled: $('set-tg-enabled').checked ? 'true' : 'false',
            telegram_bot_token: tokenInput || '__KEEP__',
            telegram_chat_id: $('set-tg-chatid').value.trim()
          }
        });
        toast('Đã lưu cài đặt thông báo', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Backup & Restore
    $('backup-export-btn').addEventListener('click', () => {
      window.location.href = '/api/backup/export';
    });

    $('auto-backup-now-btn').addEventListener('click', async () => {
      try {
        const res = await api('/api/backup/auto-now', { method: 'POST' });
        toast(`Đã lưu bản sao lưu: ${res.filename}`, 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Welcome & Demo Data actions
    async function handleLoadDemo() {
      try {
        const res = await api('/api/demo/load', { method: 'POST' });
        toast(`Đã nạp ${res.count} giao dịch mẫu 3 tháng + hũ tiết kiệm & định kỳ!`, 'success');
        await loadBootstrap();
        switchView('dashboard');
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    async function handleClearDemo() {
      try {
        await api('/api/demo/clear', { method: 'POST' });
        toast('Đã xóa sạch dữ liệu mẫu!', 'info');
        await loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    $('dash-load-demo-btn').addEventListener('click', handleLoadDemo);
    $('settings-load-demo-btn').addEventListener('click', handleLoadDemo);
    $('dash-clear-demo-btn').addEventListener('click', handleClearDemo);
    $('settings-clear-demo-btn').addEventListener('click', handleClearDemo);

    $('dash-dismiss-welcome-btn').addEventListener('click', async () => {
      await api('/api/settings', { method: 'PUT', body: { setup_dismissed: 'true' } });
      $('dash-welcome-card').classList.add('hidden');
    });

    $('dash-welcome-steps').addEventListener('click', (e) => {
      const btn = e.target.closest('.welcome-step');
      if (!btn) return;
      if (btn.dataset.openQr) openQrModal();
      else if (btn.dataset.stepNav) switchView(btn.dataset.stepNav);
    });

    // Custom Auto-Rules
    $('add-rule-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/rules', {
          method: 'POST',
          body: {
            keyword: $('rule-keyword').value.trim(),
            rename_note: $('rule-rename').value.trim(),
            category_id: $('rule-category').value,
            wallet_id: $('rule-wallet').value || null
          }
        });
        $('rule-keyword').value = '';
        $('rule-rename').value = '';
        toast('Đã thêm quy tắc tự động phân loại!', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('rules-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del-rule]');
      if (!btn) return;
      try {
        await api(`/api/rules/${btn.dataset.delRule}`, { method: 'DELETE' });
        toast('Đã xóa quy tắc', 'info');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Custom Wallets & Categories
    $('add-wallet-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/wallets', {
          method: 'POST',
          body: {
            name: $('new-wallet-name').value.trim(),
            initial_balance: Number($('new-wallet-balance').value) || 0,
            color: $('new-wallet-color').value,
            icon: $('new-wallet-icon').value
          }
        });
        $('new-wallet-name').value = '';
        $('new-wallet-balance').value = '0';
        toast('Đã thêm Ví / Tài khoản mới!', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('custom-wallets-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del-wallet]');
      if (!btn) return;
      try {
        await api(`/api/wallets/${encodeURIComponent(btn.dataset.delWallet)}`, { method: 'DELETE' });
        toast('Đã xóa ví tùy chỉnh', 'info');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('add-category-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/categories', {
          method: 'POST',
          body: {
            name: $('new-cat-name').value.trim(),
            type: $('new-cat-type').value,
            color: $('new-cat-color').value,
            budget_limit: Number($('new-cat-budget').value) || 0
          }
        });
        $('new-cat-name').value = '';
        $('new-cat-budget').value = '0';
        toast('Đã thêm danh mục mới!', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('custom-categories-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del-cat]');
      if (!btn) return;
      try {
        await api(`/api/categories/${encodeURIComponent(btn.dataset.delCat)}`, { method: 'DELETE' });
        toast('Đã xóa danh mục tùy chỉnh', 'info');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // PIN Lock settings & unlock form
    $('save-pin-btn').addEventListener('click', async () => {
      try {
        const pinCode = $('set-pin-code').value.trim();
        const enabled = $('set-pin-enabled').checked;
        if (enabled && !pinCode && !state.settings.pin_set) {
          toast('Vui lòng nhập mã PIN 4–6 chữ số trước khi bật khóa', 'error');
          return;
        }
        await api('/api/settings', {
          method: 'PUT',
          body: {
            pin_enabled: enabled ? 'true' : 'false',
            pin_code: pinCode || '__KEEP__'
          }
        });
        sessionStorage.setItem('sochi_pin_unlocked', '1');
        toast('Đã cập nhật cài đặt khóa PIN!', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('set-pin-enabled').addEventListener('change', async (e) => {
      if (!e.target.checked) {
        await api('/api/settings', { method: 'PUT', body: { pin_enabled: 'false' } });
        toast('Đã tắt khóa PIN', 'info');
        loadBootstrap();
      }
    });

    $('pin-unlock-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = $('pin-unlock-error');
      errEl.classList.add('hidden');
      try {
        await api('/api/pin/verify', { method: 'POST', body: { pin: $('pin-unlock-input').value.trim() } });
        sessionStorage.setItem('sochi_pin_unlocked', '1');
        $('pin-unlock-input').value = '';
        $('pin-lock-overlay').classList.add('hidden');
        toast('Đã mở khóa SổChi Local', 'success');
      } catch {
        errEl.classList.remove('hidden');
        $('pin-unlock-input').value = '';
        $('pin-unlock-input').focus();
      }
    });

    // --- Smart 1-Line Vietnamese NLP Quick Input ---
    async function submitNlpInput(inputEl, previewEl) {
      const text = inputEl.value.trim();
      if (!text) return;
      try {
        const res = await api('/api/quick-parse', { method: 'POST', body: { text, save: true } });
        const tx = res.transaction;
        inputEl.value = '';
        if (previewEl) previewEl.classList.add('hidden');
        toast(`⚡ Đã lưu: ${tx.type === 'income' ? '+' : '-'}${formatVnd(tx.amount)} (${tx.category_name})`, 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    $('quick-nlp-form').addEventListener('submit', (e) => {
      e.preventDefault();
      submitNlpInput($('quick-nlp-input'), $('quick-nlp-preview'));
    });

    $('dash-nlp-form').addEventListener('submit', (e) => {
      e.preventDefault();
      submitNlpInput($('dash-nlp-input'), null);
    });

    let nlpTimer = null;
    $('quick-nlp-input').addEventListener('input', () => {
      clearTimeout(nlpTimer);
      const val = $('quick-nlp-input').value.trim();
      const prev = $('quick-nlp-preview');
      if (val.length < 3) {
        prev.classList.add('hidden');
        return;
      }
      nlpTimer = setTimeout(async () => {
        try {
          const { parsed } = await api('/api/quick-parse', { method: 'POST', body: { text: val, save: false } });
          const cat = state.categories.find((c) => c.id === parsed.category_id);
          const wal = state.wallets.find((w) => w.id === parsed.wallet_id);
          prev.textContent = `Hiểu nhanh: ${parsed.type === 'income' ? 'Thu +' : 'Chi -'}${formatVnd(parsed.amount)} · ${cat?.name || ''} · ${wal?.name || ''} · "${parsed.note}"`;
          prev.classList.remove('hidden');
        } catch {
          prev.classList.add('hidden');
        }
      }, 220);
    });

    // Quick transfer wallet dropdowns
    $('quick-from-wallet').addEventListener('change', (e) => {
      state.quick.fromWalletId = e.target.value;
    });
    $('quick-to-wallet').addEventListener('change', (e) => {
      state.quick.toWalletId = e.target.value;
    });

    // Dashboard Chart Mode Switcher (Daily / Calendar / 6 Months)
    $('dash-chart-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.chart-tab[data-chart-mode]');
      if (!btn) return;
      state.chartMode = btn.dataset.chartMode;
      if (state.stats) renderDashboardMainChart(state.stats);
    });

    // Dashboard Wallets: Edit initial balance & Jump to Transfer
    $('open-transfer-tab-btn').addEventListener('click', () => {
      state.planTab = 'transfers';
      switchView('budgets');
    });

    $('dash-wallets-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-edit-wallet]');
      if (!btn) return;
      const cur = btn.dataset.initBal || '0';
      const next = prompt('Nhập số dư ban đầu của ví này (VND):', cur);
      if (next === null) return;
      const val = parseInt(String(next).replace(/[^\d-]/g, ''), 10);
      if (Number.isNaN(val)) {
        toast('Số tiền không hợp lệ', 'error');
        return;
      }
      try {
        await api(`/api/wallets/${encodeURIComponent(btn.dataset.editWallet)}/initial-balance`, {
          method: 'PUT',
          body: { initial_balance: val }
        });
        toast('Đã cập nhật số dư ban đầu của ví!', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Convert existing expense transaction into Upfront Split / Reimbursement
    $('convert-tx-to-reimb-btn').addEventListener('click', () => {
      const id = $('edit-tx-id').value;
      const amount = $('edit-tx-amount').value;
      const note = $('edit-tx-note').value.trim();
      const catId = $('edit-tx-category').value;
      const walletId = $('edit-tx-wallet').value;

      $('edit-tx-modal').classList.add('hidden');
      state.planTab = 'reimburse';
      switchView('budgets');

      $('reimb-source-tx-id').value = id;
      $('reimb-title').value = note || 'Khoản ứng trước';
      $('reimb-total').value = amount;
      $('reimb-my-share').value = '0';
      if ($('reimb-wallet')) $('reimb-wallet').value = walletId;
      if ($('reimb-category')) $('reimb-category').value = catId;
      $('reimb-source-tx-text').textContent = `Đang tách từ giao dịch #${id} (${formatVnd(amount)}) — tổng chi tháng sẽ tự cập nhật lại đúng phần của bạn!`;
      $('reimb-source-tx-banner').classList.remove('hidden');
      updateReimbLiveSummary();
      $('reimb-quick-names').focus();
    });

    $('reimb-clear-source-btn').addEventListener('click', () => {
      $('reimb-source-tx-id').value = '';
      $('reimb-source-tx-banner').classList.add('hidden');
    });

    $('reimb-auto-split-btn').addEventListener('click', autoSplitReimbursement);
    $('reimb-total').addEventListener('input', updateReimbLiveSummary);
    $('reimb-my-share').addEventListener('input', updateReimbLiveSummary);

    $('reimb-add-member-btn').addEventListener('click', () => {
      state.reimbDraftMembers.push({ person_name: '', amount: '' });
      renderReimbDraftMembers();
    });

    $('reimb-members-editor').addEventListener('input', (e) => {
      const row = e.target.closest('.reimb-member-input-row');
      if (!row) return;
      const idx = parseInt(row.dataset.draftIdx, 10);
      if (!state.reimbDraftMembers[idx]) return;
      if (e.target.classList.contains('reimb-m-name')) {
        state.reimbDraftMembers[idx].person_name = e.target.value;
      } else if (e.target.classList.contains('reimb-m-amt')) {
        state.reimbDraftMembers[idx].amount = e.target.value;
      }
      updateReimbLiveSummary();
    });

    $('reimb-members-editor').addEventListener('click', (e) => {
      const del = e.target.closest('.reimb-m-del');
      if (!del) return;
      const row = del.closest('.reimb-member-input-row');
      const idx = parseInt(row.dataset.draftIdx, 10);
      state.reimbDraftMembers.splice(idx, 1);
      if (state.reimbDraftMembers.length === 0) {
        state.reimbDraftMembers.push({ person_name: '', amount: '' });
      }
      renderReimbDraftMembers();
    });

    $('add-reimb-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const members = state.reimbDraftMembers
          .map((m) => ({ person_name: String(m.person_name || '').trim(), amount: Number(m.amount) || 0 }))
          .filter((m) => m.person_name && m.amount > 0);
        await api('/api/reimbursements', {
          method: 'POST',
          body: {
            title: $('reimb-title').value.trim(),
            total_paid: Number($('reimb-total').value),
            my_share: Number($('reimb-my-share').value) || 0,
            wallet_id: $('reimb-wallet').value,
            category_id: $('reimb-category').value,
            source_transaction_id: $('reimb-source-tx-id').value || null,
            members
          }
        });
        $('reimb-source-tx-id').value = '';
        $('reimb-source-tx-banner').classList.add('hidden');
        $('reimb-title').value = '';
        $('reimb-total').value = '';
        $('reimb-my-share').value = '0';
        $('reimb-quick-names').value = '';
        state.reimbDraftMembers = [{ person_name: '', amount: '' }];
        toast('Đã tạo khoản Ứng trước / Chia tiền nhóm!', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('reimbursements-list').addEventListener('click', async (e) => {
      const toggleBtn = e.target.closest('[data-reimb-toggle]');
      if (toggleBtn) {
        const nextStatus = toggleBtn.dataset.nextStatus;
        try {
          await api(`/api/reimbursements/members/${toggleBtn.dataset.reimbToggle}/toggle`, {
            method: 'POST',
            body: { status: nextStatus }
          });
          toast(nextStatus === 'paid' ? 'Đã đánh dấu nhận lại tiền ✓' : 'Đã hoàn tác về chờ nhận', 'success');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }
      const allBtn = e.target.closest('[data-reimb-all-paid]');
      if (allBtn) {
        try {
          await api(`/api/reimbursements/${allBtn.dataset.reimbAllPaid}/mark-all-paid`, {
            method: 'POST',
            body: {}
          });
          toast('🎉 Đã đánh dấu nhận đủ tiền từ tất cả mọi người!', 'success');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }
      const delBtn = e.target.closest('[data-del-reimb]');
      if (delBtn) {
        if (!confirm('Xóa hồ sơ ứng trước này?')) return;
        try {
          await api(`/api/reimbursements/${delBtn.dataset.delReimb}`, { method: 'DELETE' });
          toast('Đã xóa khoản ứng trước', 'info');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
      }
    });

    // Planning Hub Sub-tabs
    $('plan-sub-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-plan-tab]');
      if (!btn) return;
      state.planTab = btn.dataset.planTab;
      renderBudgetsView();
    });

    // Savings Goals actions
    $('add-goal-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/goals', {
          method: 'POST',
          body: {
            name: $('goal-name').value.trim(),
            target_amount: Number($('goal-target').value),
            current_amount: Number($('goal-current').value) || 0,
            deadline: $('goal-deadline').value,
            color: $('goal-color').value
          }
        });
        $('goal-name').value = '';
        $('goal-target').value = '';
        $('goal-current').value = '0';
        toast('Đã tạo Hũ tiết kiệm mới!', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('goals-list').addEventListener('click', async (e) => {
      const addBtn = e.target.closest('[data-goal-add]');
      if (addBtn) {
        try {
          await api(`/api/goals/${addBtn.dataset.goalAdd}/contribute`, {
            method: 'POST',
            body: { amount: Number(addBtn.dataset.amt) }
          });
          toast(`Đã nạp +${formatVnd(addBtn.dataset.amt)} vào hũ!`, 'success');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }
      const customBtn = e.target.closest('[data-goal-custom]');
      if (customBtn) {
        const val = prompt('Nhập số tiền nạp thêm vào hũ (hoặc số âm để rút):', '200000');
        if (!val) return;
        const amt = parseInt(val.replace(/[^\d-]/g, ''), 10);
        if (!amt) return;
        try {
          await api(`/api/goals/${customBtn.dataset.goalCustom}/contribute`, {
            method: 'POST',
            body: { amount: amt }
          });
          toast('Đã cập nhật số dư hũ tiết kiệm!', 'success');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }
      const delBtn = e.target.closest('[data-del-goal]');
      if (delBtn) {
        try {
          await api(`/api/goals/${delBtn.dataset.delGoal}`, { method: 'DELETE' });
          toast('Đã xóa hũ tiết kiệm', 'info');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
      }
    });

    // Recurring Items actions
    $('rec-type').addEventListener('change', renderRecurringPanel);
    $('add-recurring-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/recurring', {
          method: 'POST',
          body: {
            name: $('rec-name').value.trim(),
            type: $('rec-type').value,
            amount: Number($('rec-amount').value),
            category_id: $('rec-category').value,
            wallet_id: $('rec-wallet').value,
            day_of_month: Number($('rec-day').value) || 1
          }
        });
        $('rec-name').value = '';
        $('rec-amount').value = '';
        toast('Đã lưu khoản định kỳ!', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('recurring-list').addEventListener('click', async (e) => {
      const logBtn = e.target.closest('[data-log-rec]');
      if (logBtn) {
        try {
          await api(`/api/recurring/${logBtn.dataset.logRec}/log`, { method: 'POST', body: {} });
          toast('Đã ghi nhận khoản định kỳ vào sổ tháng này!', 'success');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }
      const delBtn = e.target.closest('[data-del-rec]');
      if (delBtn) {
        try {
          await api(`/api/recurring/${delBtn.dataset.delRec}`, { method: 'DELETE' });
          toast('Đã xóa khoản định kỳ', 'info');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
      }
    });

    // Debts & Loans actions
    $('add-debt-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/debts', {
          method: 'POST',
          body: {
            direction: $('debt-direction').value,
            amount: Number($('debt-amount').value),
            person_name: $('debt-person').value.trim(),
            due_date: $('debt-due').value,
            note: $('debt-note').value.trim()
          }
        });
        $('debt-amount').value = '';
        $('debt-person').value = '';
        $('debt-note').value = '';
        toast('Đã ghi vào Sổ Vay / Nợ!', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Debt preset helper (VPBank Credit Card / Shopee SPayLater / Lend)
    function applyDebtPreset(preset) {
      if (preset === 'vpbank') {
        $('debt-direction').value = 'borrow';
        $('debt-person').value = 'Thẻ tín dụng VPBank';
        $('debt-note').value = 'Dư nợ sao kê thẻ tín dụng VPBank';
      } else if (preset === 'spaylater') {
        $('debt-direction').value = 'borrow';
        $('debt-person').value = 'Shopee SPayLater';
        $('debt-note').value = 'Dư nợ trả góp Shopee SPayLater';
      } else {
        $('debt-direction').value = 'lend';
        $('debt-person').value = '';
        $('debt-note').value = '';
      }
      $('debt-amount').focus();
    }

    const openDebtsBtn = $('open-debts-tab-btn');
    if (openDebtsBtn) {
      openDebtsBtn.addEventListener('click', () => {
        state.planTab = 'debts';
        switchView('budgets');
      });
    }

    document.querySelectorAll('[data-quick-debt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.planTab = 'debts';
        switchView('budgets');
        applyDebtPreset(btn.dataset.quickDebt);
      });
    });

    const presetWrap = $('debt-preset-buttons');
    if (presetWrap) {
      presetWrap.addEventListener('click', (e) => {
        const b = e.target.closest('[data-debt-preset]');
        if (b) applyDebtPreset(b.dataset.debtPreset);
      });
    }

    async function handleDebtActionClick(e) {
      const payBtn = e.target.closest('[data-pay-debt]');
      if (payBtn) {
        const rem = payBtn.dataset.rem || '';
        const input = prompt(`Nhập số tiền bạn vừa thanh toán (Còn nợ ${formatVnd(rem)}):`, rem);
        if (!input) return;
        const amt = parseInt(String(input).replace(/[^\d]/g, ''), 10);
        if (!amt || amt <= 0) {
          toast('Số tiền không hợp lệ', 'error');
          return;
        }
        try {
          await api(`/api/debts/${payBtn.dataset.payDebt}/pay`, {
            method: 'POST',
            body: { amount: amt, record_transaction: true, wallet_id: 'wallet_bank' }
          });
          toast(`Đã ghi nhận trả ${formatVnd(amt)} & tự động vào lịch sử chi!`, 'success');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }
      const settleBtn = e.target.closest('[data-settle-debt]');
      if (settleBtn) {
        try {
          await api(`/api/debts/${settleBtn.dataset.settleDebt}/settle`, {
            method: 'POST',
            body: { record_transaction: true, wallet_id: 'wallet_bank' }
          });
          toast('Đã đánh dấu thanh toán xong & ghi nhận vào sổ!', 'success');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }
      const delBtn = e.target.closest('[data-del-debt]');
      if (delBtn) {
        try {
          await api(`/api/debts/${delBtn.dataset.delDebt}`, { method: 'DELETE' });
          toast('Đã xóa khoản vay/nợ', 'info');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
      }
    }

    $('debts-list').addEventListener('click', handleDebtActionClick);
    const dashDebtsList = $('dash-my-debts-list');
    if (dashDebtsList) dashDebtsList.addEventListener('click', handleDebtActionClick);

    // Transfers actions
    $('add-transfer-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/transfers', {
          method: 'POST',
          body: {
            from_wallet_id: $('tr-from').value,
            to_wallet_id: $('tr-to').value,
            amount: Number($('tr-amount').value),
            note: $('tr-note').value.trim()
          }
        });
        $('tr-amount').value = '';
        $('tr-note').value = '';
        toast('⇄ Đã chuyển tiền giữa 2 ví thành công!', 'success');
        loadBootstrap();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('transfers-list').addEventListener('click', async (e) => {
      const delBtn = e.target.closest('[data-del-transfer]');
      if (delBtn) {
        try {
          await api(`/api/transfers/${delBtn.dataset.delTransfer}`, { method: 'DELETE' });
          toast('Đã xóa giao dịch chuyển ví', 'info');
          loadBootstrap();
        } catch (err) {
          toast(err.message, 'error');
        }
      }
    });

    $('backup-import-input').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const json = JSON.parse(text);
        const res = await api('/api/backup/import', { method: 'POST', body: json });
        toast(`Đã khôi phục ${res.imported} giao dịch mới!`, 'success');
        loadBootstrap();
      } catch (err) {
        toast('Lỗi khôi phục: ' + err.message, 'error');
      } finally {
        e.target.value = '';
      }
    });

    // Keyboard shortcuts on PC
    document.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      const typingInField = tag === 'input' || tag === 'textarea' || tag === 'select';
      if (e.target.id === 'quick-amount-input') {
        // readonly numpad input doesn't block numeric keys
      } else if (typingInField) {
        return;
      }

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        switchView('quick');
        return;
      }

      if (state.view === 'quick') {
        if (/^\d$/.test(e.key)) {
          e.preventDefault();
          handleNumpadKey(e.key);
        } else if (e.key === 'Backspace') {
          e.preventDefault();
          handleNumpadKey('backspace');
        } else if (e.key === 'Escape') {
          handleNumpadKey('clear');
        } else if (e.key === 'Enter') {
          e.preventDefault();
          submitQuickTransaction();
        }
      }
    });
  }

  // --- Service Worker Registration ---
  function registerSW() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
      navigator.serviceWorker.addEventListener('message', (e) => {
        if (e.data?.type === 'OPEN_INBOX') {
          switchView('inbox');
        }
      });
    }
  }

  // --- Boot ---
  async function init() {
    initTheme();
    initPrivacy();
    hydrateIcons();
    bindEvents();
    registerSW();

    if (window.location.hash === '#inbox') {
      state.view = 'inbox';
    }
    switchView(state.view);
    await loadBootstrap();
    connectSSE();
  }

  init();
})();
