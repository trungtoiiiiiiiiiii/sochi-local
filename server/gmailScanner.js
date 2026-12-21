const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const db = require('./db');
const { parseBankEmail, generateSimulatedBankEmail } = require('./bankParser');
const notifier = require('./notifier');

let pollTimer = null;
let isScanning = false;

function createImapClient(email, appPassword) {
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: {
      user: String(email || '').trim(),
      pass: String(appPassword || '').replace(/\s+/g, '')
    },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 10000
  });
  // Prevent unhandled 'error' EventEmitter crashes when Wi-Fi drops or laptop sleeps
  client.on('error', () => {});
  return client;
}

function friendlyImapError(err) {
  const msg = String(err?.responseText || err?.message || err || '');
  if (/invalid credentials|authentication failed|application-specific password/i.test(msg)) {
    return 'Sai Email hoặc Mật khẩu ứng dụng (App Password). Hãy đảm bảo đã bật Xác minh 2 bước trên Google và dùng App Password 16 ký tự.';
  }
  if (/enotfound|econnrefused|etimedout|timeout/i.test(msg)) {
    return 'Không thể kết nối tới imap.gmail.com. Kiểm tra kết nối Internet hoặc tường lửa.';
  }
  return `Lỗi kết nối Gmail: ${msg.slice(0, 180)}`;
}

async function testGmailConnection(emailOverride, passwordOverride) {
  const settings = db.getAllSettings();
  const email = (emailOverride || settings.gmail_email || '').trim();
  const pass =
    passwordOverride && passwordOverride !== '__KEEP__'
      ? passwordOverride
      : settings.gmail_app_password || '';

  if (!email || !pass) {
    throw new Error('Vui lòng nhập đầy đủ Gmail và Mật khẩu ứng dụng (App Password).');
  }

  const client = createImapClient(email, pass);
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    const total = client.mailbox?.exists || 0;
    lock.release();
    await client.logout();
    return { ok: true, message: `Kết nối Gmail thành công! (Hộp thư đến hiện có ${total} email)` };
  } catch (err) {
    try {
      await client.close();
    } catch {}
    throw new Error(friendlyImapError(err));
  }
}

async function handleDetectedTransaction(parsedTx, isSimulation = false) {
  const settings = db.getAllSettings();
  const autoApprove = !isSimulation && settings.gmail_auto_approve === 'true';

  if (db.findPendingByMessageId(parsedTx.message_id)) {
    return null;
  }

  // Apply user-defined custom auto-rules (keyword -> category / wallet / clean note)
  const matchedRule = db.applyAutoRules(`${parsedTx.subject || ''} ${parsedTx.note || ''} ${parsedTx.raw_snippet || ''}`);
  const effectiveCategory = matchedRule?.category_id || parsedTx.suggested_category_id;
  const effectiveWallet = matchedRule?.wallet_id || parsedTx.suggested_wallet_id || 'wallet_bank';
  const effectiveNote = matchedRule?.rename_note || parsedTx.note;
  const enrichedTx = {
    ...parsedTx,
    suggested_category_id: effectiveCategory,
    note: effectiveNote
  };

  let createdTx = null;
  let pendingRow = null;

  if (autoApprove) {
    createdTx = db.createTransaction({
      type: enrichedTx.type,
      amount: enrichedTx.amount,
      category_id: effectiveCategory,
      wallet_id: effectiveWallet,
      note: effectiveNote,
      occurred_at: enrichedTx.occurred_at,
      source: 'gmail',
      bank_name: enrichedTx.bank_name,
      gmail_message_id: enrichedTx.message_id
    });
    pendingRow = db.createPendingTransaction({
      ...enrichedTx,
      status: 'approved',
      transaction_id: createdTx.id
    });
  } else {
    pendingRow = db.createPendingTransaction({
      ...enrichedTx,
      status: 'pending'
    });
  }

  if (!pendingRow) return null;

  // Broadcast live notification to PC + Phone browsers
  notifier.broadcast('bank_notification', {
    auto_approved: autoApprove,
    pending: pendingRow,
    transaction: createdTx
  });

  // Also send Telegram notification if enabled
  notifier.sendTelegramNotification(parsedTx, autoApprove).catch(() => {});

  return { pending: pendingRow, transaction: createdTx, autoApproved: autoApprove };
}

async function scanGmailNow({ manual = false } = {}) {
  if (isScanning) {
    return { ok: true, skipped: true, message: 'Đang quét Gmail...' };
  }

  const settings = db.getAllSettings();
  const email = (settings.gmail_email || '').trim();
  const pass = (settings.gmail_app_password || '').trim();

  if (!email || !pass) {
    const msg = 'Chưa cấu hình Gmail & App Password';
    db.setSetting('last_gmail_status', msg);
    return { ok: false, message: msg, found: 0 };
  }

  isScanning = true;
  notifier.broadcast('gmail_sync_status', { syncing: true, status: 'Đang quét Gmail...' });

  const lookbackDays = Math.min(Math.max(parseInt(settings.gmail_lookback_days, 10) || 3, 1), 30);
  const sinceDate = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);
  const client = createImapClient(email, pass);

  let scannedCount = 0;
  let newTransactions = [];

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');

    try {
      const uids = await client.search({ since: sinceDate }, { uid: true });
      // Take the newest 60 messages to keep scanning fast
      const recentUids = uids.slice(-60);

      for (const uid of recentUids) {
        const fallbackId = `gmail-uid-${uid}`;
        if (db.findPendingByMessageId(fallbackId)) {
          continue;
        }

        const msg = await client.fetchOne(uid, { envelope: true, source: true }, { uid: true });
        if (!msg || !msg.source) continue;

        const envMsgId = msg.envelope?.messageId || fallbackId;
        if (db.findPendingByMessageId(envMsgId)) {
          continue;
        }

        scannedCount++;
        const mail = await simpleParser(msg.source);
        const fromText = mail.from?.text || msg.envelope?.from?.map((f) => f.address).join(', ') || '';
        const parsed = parseBankEmail({
          messageId: mail.messageId || envMsgId,
          from: fromText,
          subject: mail.subject || msg.envelope?.subject || '',
          text: mail.text || '',
          html: typeof mail.html === 'string' ? mail.html : '',
          date: mail.date || msg.envelope?.date || new Date()
        });

        if (parsed) {
          const result = await handleDetectedTransaction(parsed, false);
          if (result) {
            newTransactions.push(result);
          }
        }
      }
    } finally {
      lock.release();
    }

    await client.logout();

    const syncTime = db.formatLocalDateTime();
    const statusText =
      newTransactions.length > 0
        ? `Phát hiện ${newTransactions.length} giao dịch mới`
        : `Đã đồng bộ (${scannedCount} email mới kiểm tra)`;

    db.setSetting('last_gmail_sync', syncTime);
    db.setSetting('last_gmail_status', statusText);

    notifier.broadcast('gmail_sync_status', {
      syncing: false,
      status: statusText,
      last_sync: syncTime,
      found: newTransactions.length
    });

    return {
      ok: true,
      scanned: scannedCount,
      found: newTransactions.length,
      items: newTransactions,
      last_sync: syncTime,
      message: statusText
    };
  } catch (err) {
    try {
      await client.close();
    } catch {}
    const friendly = friendlyImapError(err);
    db.setSetting('last_gmail_status', friendly);
    notifier.broadcast('gmail_sync_status', { syncing: false, error: true, status: friendly });
    if (manual) {
      throw new Error(friendly);
    }
    return { ok: false, message: friendly, found: 0 };
  } finally {
    isScanning = false;
  }
}

async function simulateBankTransfer(presetIndex = null) {
  const parsed = generateSimulatedBankEmail(presetIndex);
  if (!parsed) throw new Error('Không thể tạo giao dịch giả lập');
  const res = await handleDetectedTransaction(parsed, true);
  return res;
}

function restartPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  const settings = db.getAllSettings();
  if (settings.gmail_enabled !== 'true' || !settings.gmail_email || !settings.gmail_app_password) {
    return;
  }
  const minutes = Math.min(Math.max(parseInt(settings.gmail_poll_minutes, 10) || 2, 1), 60);
  pollTimer = setInterval(() => {
    scanGmailNow({ manual: false }).catch(() => {});
  }, minutes * 60 * 1000);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

module.exports = {
  testGmailConnection,
  scanGmailNow,
  simulateBankTransfer,
  restartPolling,
  stopPolling,
  isScanning: () => isScanning
};
