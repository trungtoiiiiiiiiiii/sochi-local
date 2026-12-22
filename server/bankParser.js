/**
 * Bộ phân tích email biến động số dư / chuyển khoản ngân hàng Việt Nam
 * Hỗ trợ: Vietcombank, Techcombank, MB Bank, TPBank, VPBank, ACB, BIDV,
 * VietinBank, Sacombank, Timo, VIB, SHB, OCB, HDBank, MSB, Cake, MoMo, ZaloPay...
 */

const BANK_SIGNATURES = [
  { name: 'Vietcombank', patterns: [/vietcombank/i, /vcbdigibank/i, /vcb\b/i] },
  { name: 'Techcombank', patterns: [/techcombank/i, /\btcb\b/i] },
  { name: 'MB Bank', patterns: [/mbbank/i, /mb\s*bank/i, /ngân hàng quân đội/i] },
  { name: 'TPBank', patterns: [/tpb\.com\.vn/i, /tpbank/i, /tiên phong/i] },
  { name: 'VPBank', patterns: [/vpbank/i, /cake\.vn/i] },
  { name: 'ACB', patterns: [/@acb\.com\.vn/i, /\bacb\b/i, /á châu/i] },
  { name: 'BIDV', patterns: [/bidv/i] },
  { name: 'VietinBank', patterns: [/vietinbank/i, /ipay/i] },
  { name: 'Sacombank', patterns: [/sacombank/i] },
  { name: 'Timo', patterns: [/timo\.vn/i, /timo digital/i] },
  { name: 'VIB', patterns: [/@vib\.com\.vn/i, /\bvib\b/i] },
  { name: 'MoMo', patterns: [/momo\.vn/i, /ví momo/i, /\bmomo\b/i] },
  { name: 'ZaloPay', patterns: [/zalopay/i] },
  { name: 'SHB', patterns: [/@shb\.com\.vn/i, /\bshb\b/i] },
  { name: 'OCB', patterns: [/@ocb\.com\.vn/i, /ocb omni/i] },
  { name: 'HDBank', patterns: [/hdbank/i] },
  { name: 'MSB', patterns: [/@msb\.com\.vn/i, /maritime bank/i] },
  { name: 'SeABank', patterns: [/seabank/i] }
];

const IGNORE_SUBJECT_PATTERNS = [
  /\[qc\]/i,
  /quảng cáo/i,
  /\botp\b/i,
  /mã xác thực/i,
  /xác nhận đăng nhập/i,
  /khuyến mãi/i,
  /ưu đãi/i,
  /đặc quyền/i,
  /mở thẻ/i,
  /tiền gửi sinh lời/i,
  /quà tặng/i,
  /tặng ngay/i,
  /hạn mức đến/i,
  /sao kê.*tháng/i,
  /newsletter/i,
  /cảnh báo đăng nhập/i,
  /đổi mật khẩu/i,
  /mở khóa/i
];

const TRANSACTION_KEYWORDS = [
  /biến động số dư/i,
  /thông báo giao dịch/i,
  /chuyển tiền thành công/i,
  /chuyển khoản thành công/i,
  /biên lai chuyển tiền/i,
  /giao dịch thẻ/i,
  /thanh toán thành công/i,
  /số tiền giao dịch/i,
  /thay đổi số dư/i,
  /transaction alert/i,
  /transfer confirmation/i,
  /payment receipt/i,
  /ghi nợ/i,
  /ghi có/i,
  /bạn vừa chuyển/i,
  /bạn đã chuyển/i,
  /bạn vừa thanh toán/i,
  /bạn nhận được/i
];

function stripHtml(html) {
  if (!html) return '';
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|td|th)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function detectBank(sender = '', subject = '', body = '') {
  const haystack = `${sender}\n${subject}\n${body.slice(0, 800)}`;
  for (const bank of BANK_SIGNATURES) {
    if (bank.patterns.some((p) => p.test(haystack))) {
      return bank.name;
    }
  }
  return null;
}

function parseVndNumber(raw) {
  if (!raw) return 0;
  let cleaned = String(raw).trim();
  // Remove trailing decimal .00 or ,00 if clearly cents/decimals
  cleaned = cleaned.replace(/[.,]00$/, '');
  const digits = cleaned.replace(/[^\d]/g, '');
  const num = parseInt(digits, 10);
  if (!Number.isFinite(num) || num < 1000 || num > 100000000000) return 0;
  return num;
}

function extractAmountAndSign(subject, text) {
  const combined = `${subject}\n${text}`;

  // Priority 1: Explicitly labeled transaction amount (avoids matching account balance!)
  const labeledPatterns = [
    /(?:số tiền giao dịch|số tiền chuyển|số tiền thanh toán|giá trị giao dịch|thay đổi số dư|biến động|số tiền|amount|transaction amount|debit amount|credit amount|gd)\s*(?:\/[^:\n]{1,30})?[:\-]?\s*(?:VND|VNĐ|₫)?\s*([+\-])?\s*(\d{1,3}(?:[.,]\d{3})+|\d{4,12})(?:[.,]00)?\s*(?:VND|VNĐ|đ|₫)?/i,
    /(?:ghi nợ|ghi có|trừ tiền|nhận tiền)\s*[:\-]?\s*(?:VND|VNĐ)?\s*([+\-])?\s*(\d{1,3}(?:[.,]\d{3})+|\d{4,12})\s*(?:VND|VNĐ|đ|₫)?/i
  ];

  for (const regex of labeledPatterns) {
    const match = combined.match(regex);
    if (match) {
      const sign = match[1] || '';
      const amount = parseVndNumber(match[2]);
      if (amount > 0) {
        return { amount, sign };
      }
    }
  }

  // Priority 2: Explicit signed VND value anywhere (not preceded by "số dư")
  const lines = combined.split('\n');
  for (const line of lines) {
    if (/số dư\s*(?:hiện tại|khả dụng|cuối|mới|sau|tài khoản)|available balance|current balance/i.test(line)) {
      continue;
    }
    const m = line.match(/([+\-])\s*(\d{1,3}(?:[.,]\d{3})+)\s*(?:VND|VNĐ|đ|₫)\b/i);
    if (m) {
      const amount = parseVndNumber(m[2]);
      if (amount > 0) {
        return { amount, sign: m[1] };
      }
    }
  }

  // Priority 3: Any VND amount on a non-balance line
  for (const line of lines) {
    if (/số dư|balance|hạn mức|limit|phí/i.test(line)) continue;
    const m = line.match(/(\d{1,3}(?:[.,]\d{3})+)\s*(?:VND|VNĐ|đ|₫)\b/i);
    if (m) {
      const amount = parseVndNumber(m[1]);
      if (amount > 0) {
        return { amount, sign: '' };
      }
    }
  }

  return { amount: 0, sign: '' };
}

function detectDirection(sign, subject, text) {
  if (sign === '-') return 'expense';
  if (sign === '+') return 'income';

  const haystack = `${subject}\n${text.slice(0, 1500)}`;

  const incomeSignals = [
    /\bghi có\b/i,
    /\bcredit\b/i,
    /nhận tiền/i,
    /bạn nhận được/i,
    /chuyển khoản đến/i,
    /tiền về tài khoản/i,
    /nạp tiền thành công/i,
    /hoàn tiền/i
  ];
  const expenseSignals = [
    /\bghi nợ\b/i,
    /\bdebit\b/i,
    /chuyển tiền thành công/i,
    /chuyển khoản thành công/i,
    /chuyển khoản đi/i,
    /bạn đã chuyển/i,
    /bạn vừa chuyển/i,
    /thanh toán thành công/i,
    /bạn vừa thanh toán/i,
    /giao dịch thẻ/i,
    /rút tiền/i,
    /mua hàng/i,
    /trừ tiền/i,
    /biên lai chuyển tiền/i
  ];

  const isExpense = expenseSignals.some((p) => p.test(haystack));
  const isIncome = incomeSignals.some((p) => p.test(haystack));

  if (isIncome && !isExpense) return 'income';
  return 'expense';
}

function cleanExtractedField(val) {
  if (!val) return '';
  return String(val)
    .replace(/\s+(?:tên ngân hàng hưởng|ngân hàng hưởng|số tài khoản hưởng|tài khoản hưởng|ngân hàng thụ hưởng|bank name|beneficiary bank|credit account|details of payment|nội dung chuyển tiền).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanBankNote(note) {
  if (!note) return '';
  return String(note)
    .replace(/\s+Tên ngân hàng hưởng\b/gi, '')
    .replace(/\s+Ngân hàng hưởng\b/gi, '')
    .replace(/\s+Số tài khoản hưởng\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFieldFromLines(lines, labelRegex) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!labelRegex.test(line)) continue;
    // Check inline after colon/dash or after bilingual label
    const inline = cleanExtractedField(
      line.replace(labelRegex, '').replace(/^[\s:/\-|]+/, '').trim()
    );
    if (inline.length >= 2 && !/^(details of payment|beneficiary name|remarks?|description|merchant|tên người hưởng|tên ngân hàng hưởng|nội dung)$/i.test(inline)) {
      return inline.slice(0, 140);
    }
    // Otherwise look at the next 1-2 lines (for HTML table <td> layouts like VCB Digibank / VPBank)
    for (let j = i + 1; j <= Math.min(i + 2, lines.length - 1); j++) {
      const next = cleanExtractedField(lines[j].trim());
      if (!next) continue;
      if (/^(details of payment|beneficiary name|credit account|debit account|remarks?|content|description|merchant|amount|transaction|tên ngân hàng hưởng|ngân hàng hưởng|số tiền|phí)/i.test(next)) {
        continue;
      }
      if (next.length >= 2 && !/^(vnd|vnđ|\d+[.,]\d+)$/i.test(next)) {
        return next.slice(0, 140);
      }
    }
  }
  return '';
}

function extractNote(subject, text, bankName) {
  const notePatterns = [
    /(?:nội dung giao dịch|nội dung chuyển tiền|nội dung chuyển khoản|nội dung|mô tả|diễn giải|đơn vị chấp nhận thẻ|tại đơn vị|details of payment|details|remark|description|merchant)\s*(?:\/[^:\n]{1,35})?[:\-]\s*([^\n]{2,180})/i
  ];

  // Multiline HTML table extraction (Vietcombank Digibank / VPBank / Techcombank receipts)
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const beneficiary = extractFieldFromLines(
    lines,
    /^(?:tên người hưởng|tên người thụ hưởng|người thụ hưởng|đơn vị thụ hưởng|đơn vị chấp nhận thẻ|tại đơn vị|beneficiary name|merchant)/i
  );
  const detail = extractFieldFromLines(
    lines,
    /^(?:nội dung chuyển tiền|nội dung giao dịch|nội dung chuyển khoản|nội dung|diễn giải|mô tả|details of payment|remarks?|description)/i
  );

  if (beneficiary && detail && !detail.toLowerCase().includes(beneficiary.toLowerCase())) {
    return cleanBankNote(`${beneficiary} — ${detail}`).slice(0, 180);
  }
  if (detail) return cleanBankNote(detail).slice(0, 180);

  for (const regex of notePatterns) {
    const match = text.match(regex);
    if (match && match[1]) {
      const cleaned = cleanBankNote(cleanExtractedField(match[1]));
      if (cleaned.length >= 2 && !/^(vnd|vnđ|\d+[.,]\d+)$/i.test(cleaned)) {
        return cleaned.slice(0, 180);
      }
    }
  }

  if (beneficiary) return cleanBankNote(beneficiary).slice(0, 180);

  if (subject && subject.trim()) {
    return cleanBankNote(subject.trim()).slice(0, 140);
  }
  return `Giao dịch ${bankName || 'ngân hàng'}`;
}

function guessCategory(type, note = '', subject = '') {
  const text = removeDiacritics(`${note} ${subject}`).toLowerCase();

  if (type === 'income') {
    if (/(luong|salary|payroll|thuong|bonus)/.test(text)) return 'cat_salary';
    if (/(lai suat|co tuc|dau tu|chung khoan|saving|interest)/.test(text)) return 'cat_invest';
    if (/(freelance|du an|thanh toan hop dong|hoa hong)/.test(text)) return 'cat_freelance';
    return 'cat_other_income';
  }

  const rules = [
    { cat: 'cat_vpbank_card', re: /(tra the.*vp|thanh toan.*the.*vp|tra no the.*vp|nop tien.*the.*vp|thanh toan du no.*vp|tra vpbank|tra the tin dung)/ },
    { cat: 'cat_spaylater', re: /(spaylater|spay later|shopee later|shopee slater|slater|shopee paylater|tra gop shopee|tra spay)/ },
    { cat: 'cat_coffee', re: /(highlands|phuc long|starbucks|katinat|phe la|gongcha|tocotoco|mixue|cafe|coffee|ca phe|tra sua|tra da|tra chanh|trung nguyen|passio|cheese coffee|the coffee house|cong caphe)/ },
    { cat: 'cat_food', re: /(shopeefood|grabfood|befood|com |com\b|pho |pho\b|bun |bun\b|mien |chao |banh mi|xoi |kfc|lotteria|jollibee|mcdonald|pizza|burger|lau |nuong|bbq|nha hang|quan an|an trua|an toi|an sang|an vat|sushi|hadilao|gogi|kichi|bia |nhau|canteen|bua trua|bua toi)/ },
    { cat: 'cat_transport', re: /(grab|xanh sm|be group|gojek|petrolimex|pvoil|xang|do xang|gui xe|parking|vetc|epass|ve may bay|vietjet|vietnam airlines|bamboo|taxi|xe bus|sua xe|rua xe|thay nhot)/ },
    { cat: 'cat_shopping', re: /(shopee|lazada|tiki|tiktok|winmart|bach hoa xanh|coopmart|aeon|lotte mart|circle k|gs25|ministop|7-eleven|uniqlo|zara|hasaki|guardian|cellphones|the gioi di dong|dien may xanh|mua sam|sieu thi|tap hoa|quan ao|giay dep)/ },
    { cat: 'cat_bills', re: /(evn|tien dien|tien nuoc|internet|fpt telecom|viettel|vnpt|mobifone|vinaphone|cuoc dien thoai|nap the|hoa don|truyen hinh|mang |wifi|dien nuoc)/ },
    { cat: 'cat_home', re: /(tien nha|tien phong|thue nha|thue phong|phi quan ly|chung cu|noi that|sua chua|dien lanh)/ },
    { cat: 'cat_health', re: /(pharmacity|long chau|an khang|nha thuoc|mua thuoc|benh vien|phong kham|kham benh|gym|cali|citigym|nha khoa|cat toc|barber|spa)/ },
    { cat: 'cat_entertainment', re: /(cgv|lotte cinema|galaxy cinema|bhd|netflix|spotify|youtube|steam|apple\.com\/bill|google play|game|du lich|khach san|agoda|booking|traveloka|bida|bowling|karaoke|ve xem phim)/ },
    { cat: 'cat_education', re: /(hoc phi|udemy|coursera|nha sach|fahasa|tieng anh|ielts|khoa hoc|mua sach)/ }
  ];

  for (const r of rules) {
    if (r.re.test(text)) return r.cat;
  }

  return 'cat_transfer';
}

function removeDiacritics(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

/**
 * Parse một email thành giao dịch ngân hàng (hoặc trả về null nếu không phải email giao dịch)
 */
function parseBankEmail({ messageId, from = '', subject = '', text = '', html = '', date = null }) {
  const cleanText = (text && text.trim().length > 20 ? text : stripHtml(html)) || '';
  const subj = String(subject || '').trim();
  const sender = String(from || '').trim();

  // Skip OTP / promos / statements
  if (IGNORE_SUBJECT_PATTERNS.some((p) => p.test(subj))) {
    return null;
  }

  const bankName = detectBank(sender, subj, cleanText);
  const looksLikeTx = TRANSACTION_KEYWORDS.some((p) => p.test(`${subj}\n${cleanText.slice(0, 1200)}`));

  if (!bankName && !looksLikeTx) {
    return null;
  }

  const { amount, sign } = extractAmountAndSign(subj, cleanText);
  if (!amount || amount <= 0) {
    return null;
  }

  const type = detectDirection(sign, subj, cleanText);
  const note = extractNote(subj, cleanText, bankName);
  const suggestedCategoryId = guessCategory(type, note, subj);
  const isCreditCard = /thẻ tín dụng|the tin dung|credit card/i.test(`${subj}\n${cleanText.slice(0, 600)}`);
  const suggestedWalletId = isCreditCard
    ? 'wallet_card'
    : bankName === 'MoMo' || bankName === 'ZaloPay'
    ? 'wallet_ewallet'
    : 'wallet_bank';
  const occurredDate = date ? new Date(date) : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const occurredAt = Number.isNaN(occurredDate.getTime())
    ? new Date().toISOString().replace('T', ' ').slice(0, 19)
    : `${occurredDate.getFullYear()}-${pad(occurredDate.getMonth() + 1)}-${pad(occurredDate.getDate())} ${pad(occurredDate.getHours())}:${pad(occurredDate.getMinutes())}:${pad(occurredDate.getSeconds())}`;

  const rawSnippet = cleanText.replace(/\s+/g, ' ').trim().slice(0, 280);

  return {
    message_id: messageId || `mail-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    subject: subj,
    sender,
    bank_name: bankName || 'Ngân hàng',
    type,
    amount,
    suggested_category_id: suggestedCategoryId,
    suggested_wallet_id: suggestedWalletId,
    note,
    raw_snippet: rawSnippet,
    occurred_at: occurredAt
  };
}

/**
 * Tạo email ngân hàng giả lập để test luồng Quét Gmail -> Thông báo -> Duyệt
 */
function generateSimulatedBankEmail(presetIndex = null) {
  const samples = [
    {
      from: 'VCBDigibank@info.vietcombank.com.vn',
      subject: 'Vietcombank - Biên lai chuyển tiền thành công',
      text: `Kính gửi Quý khách,\nVietcombank thông báo giao dịch chuyển tiền thành công:\nSố tiền giao dịch: -65,000 VND\nNội dung giao dịch: HIGHLANDS COFFEE THANH TOAN QR\nSố dư hiện tại: 14,520,000 VND\nCảm ơn Quý khách đã sử dụng dịch vụ.`
    },
    {
      from: 'notification@techcombank.com.vn',
      subject: 'Techcombank - Thông báo biến động số dư',
      text: `Thông báo giao dịch tài khoản Techcombank:\nLoại giao dịch: Ghi nợ\nSố tiền giao dịch / Amount: -145,000 VND\nNội dung / Details: THANH TOAN GRABFOOD COM TRUA VAN PHONG\nSố dư khả dụng: 22,100,000 VND`
    },
    {
      from: 'alert@mbbank.com.vn',
      subject: 'MB Bank - Thông báo thay đổi số dư tài khoản',
      text: `MB trân trọng thông báo biến động số dư:\nSố tiền: -289,000 VND\nNội dung giao dịch: SHOPEE THANH TOAN DON HANG #261203\nSố dư hiện tại: 8,740,000 VND`
    },
    {
      from: 'no-reply@tpb.com.vn',
      subject: 'TPBank - Thông báo chuyển khoản thành công',
      text: `Quý khách vừa thực hiện chuyển khoản thành công qua TPBank:\nSố tiền giao dịch: -85,000 VND\nNội dung: DO XANG PETROLIMEX NGUYEN TRAI\nSố dư khả dụng: 5,400,000 VND`
    },
    {
      from: 'hotro@momo.vn',
      subject: 'MoMo - Thanh toán hóa đơn điện EVN thành công',
      text: `Bạn vừa thanh toán thành công qua Ví MoMo:\nSố tiền thanh toán: -642,000 VND\nMô tả: Thanh toán hóa đơn tiền điện EVN tháng này\nSố dư ví: 1,230,000 VND`
    },
    {
      from: 'VCBDigibank@info.vietcombank.com.vn',
      subject: 'Vietcombank - Thông báo nhận tiền vào tài khoản',
      text: `Tài khoản của Quý khách vừa có biến động số dư:\nGhi có: +1,500,000 VND\nNội dung giao dịch: NGUYEN MINH ANH chuyen tien chia bill an toi\nSố dư hiện tại: 16,020,000 VND`
    }
  ];

  const idx =
    presetIndex !== null && samples[presetIndex]
      ? presetIndex
      : Math.floor(Math.random() * samples.length);
  const chosen = samples[idx];

  return parseBankEmail({
    messageId: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    from: chosen.from,
    subject: chosen.subject,
    text: chosen.text,
    date: new Date()
  });
}

module.exports = {
  parseBankEmail,
  guessCategory,
  stripHtml,
  cleanBankNote,
  generateSimulatedBankEmail
};
