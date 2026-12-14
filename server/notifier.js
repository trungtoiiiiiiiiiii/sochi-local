const db = require('./db');

const sseClients = new Set();

function addSseClient(res) {
  sseClients.add(res);
  res.on('close', () => {
    sseClients.delete(res);
  });
}

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function formatVnd(amount) {
  return new Intl.NumberFormat('vi-VN').format(Math.round(Number(amount) || 0)) + ' ₫';
}

async function sendTelegramNotification(txOrPending, isAutoApproved = false) {
  const settings = db.getAllSettings();
  if (settings.telegram_enabled !== 'true') return { sent: false, reason: 'disabled' };
  const token = (settings.telegram_bot_token || '').trim();
  const chatId = (settings.telegram_chat_id || '').trim();
  if (!token || !chatId) return { sent: false, reason: 'missing_config' };

  const sign = txOrPending.type === 'income' ? '+' : '-';
  const emoji = txOrPending.type === 'income' ? '💰' : '💸';
  const statusLine = isAutoApproved
    ? '✅ Đã tự động lưu vào SổChi Local'
    : '🔔 Đang chờ xác nhận trong Hộp thư Gmail';

  const text = [
    `${emoji} *Phát hiện giao dịch ${txOrPending.bank_name || 'Ngân hàng'}*`,
    `• Số tiền: *${sign}${formatVnd(txOrPending.amount)}*`,
    `• Nội dung: ${txOrPending.note || 'Không có ghi chú'}`,
    `• Thời gian: ${txOrPending.occurred_at}`,
    statusLine
  ].join('\n');

  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'Markdown'
      })
    });
    if (!resp.ok) {
      const errText = await resp.text();
      return { sent: false, error: errText };
    }
    return { sent: true };
  } catch (err) {
    return { sent: false, error: err.message };
  }
}

async function testTelegram(tokenOverride, chatIdOverride) {
  const settings = db.getAllSettings();
  const token = (tokenOverride && tokenOverride !== '__KEEP__' ? tokenOverride : settings.telegram_bot_token || '').trim();
  const chatId = (chatIdOverride || settings.telegram_chat_id || '').trim();

  if (!token || !chatId) {
    throw new Error('Vui lòng nhập đầy đủ Bot Token và Chat ID');
  }

  const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: '✅ *SổChi Local* kết nối Telegram thành công!\nBạn sẽ nhận được thông báo ngay khi Gmail có giao dịch chuyển tiền mới.',
      parse_mode: 'Markdown'
    })
  });

  const data = await resp.json();
  if (!resp.ok || !data.ok) {
    throw new Error(data.description || 'Không thể gửi tin nhắn Telegram');
  }
  return { ok: true };
}

module.exports = {
  addSseClient,
  broadcast,
  sendTelegramNotification,
  testTelegram,
  getClientCount: () => sseClients.size
};
