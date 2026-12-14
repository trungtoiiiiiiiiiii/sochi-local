const { guessCategory } = require('./bankParser');

function removeDiacritics(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

/**
 * Phân tích câu nhập nhanh tiếng Việt (kiểu Money Lover / Chat Bot)
 * Ví dụ:
 *   "ăn trưa bún bò 55k" -> expense, 55000, cat_food, note: "Ăn trưa bún bò"
 *   "cafe highlands 65k momo" -> expense, 65000, cat_coffee, wallet_ewallet
 *   "nhận lương 22.5tr" -> income, 22500000, cat_salary
 *   "đổ xăng 70k tiền mặt" -> expense, 70000, cat_transport, wallet_cash
 *   "+500k freelance" -> income, 500000, cat_freelance
 */
function parseVietnameseQuickInput(rawInput) {
  const original = String(rawInput || '').trim();
  if (!original) return null;

  const lowerNorm = removeDiacritics(original).toLowerCase();

  // 1. Extract amount with Vietnamese shorthand (k, nghin, ngan, tr, trieu, cu, m, d, vnd)
  // Support decimals like 1.5tr, 1,5tr, 2tr5, 55k, 55.000, 120000
  let amount = 0;
  let matchedToken = '';
  let explicitSign = '';

  const patterns = [
    // e.g. 2tr5, 1tr25 -> 2,500,000 / 1,250,000
    {
      re: /(^|\s)([+\-])?\s*(\d+)\s*(?:tr|trieu|cu)\s*(\d{1,2})\b/i,
      calc: (m) => {
        const major = parseInt(m[3], 10) * 1000000;
        const minorStr = m[4].padEnd(2, '0');
        const minor = parseInt(minorStr, 10) * 10000;
        return { sign: m[2] || '', val: major + minor, tok: m[0] };
      }
    },
    // e.g. 1.5tr, 20tr, 1,2m
    {
      re: /(^|\s)([+\-])?\s*(\d+(?:[.,]\d+)?)\s*(?:tr|trieu|cu|m)\b/i,
      calc: (m) => ({
        sign: m[2] || '',
        val: Math.round(parseFloat(m[3].replace(',', '.')) * 1000000),
        tok: m[0]
      })
    },
    // e.g. 45k, 12.5k, 50 nghin, 35 ngan
    {
      re: /(^|\s)([+\-])?\s*(\d+(?:[.,]\d+)?)\s*(?:k|nghin|ngan)\b/i,
      calc: (m) => ({
        sign: m[2] || '',
        val: Math.round(parseFloat(m[3].replace(',', '.')) * 1000),
        tok: m[0]
      })
    },
    // e.g. 55.000 or 120,000 or 50000 (with optional d/vnd)
    {
      re: /(^|\s)([+\-])?\s*(\d{1,3}(?:[.,]\d{3})+|\d{4,11})\s*(?:vnd|d)?\b/i,
      calc: (m) => ({
        sign: m[2] || '',
        val: parseInt(m[3].replace(/[^\d]/g, ''), 10),
        tok: m[0]
      })
    }
  ];

  for (const p of patterns) {
    const m = lowerNorm.match(p.re);
    if (m) {
      const res = p.calc(m);
      if (res.val > 0 && res.val <= 100000000000) {
        amount = res.val;
        explicitSign = res.sign;
        matchedToken = res.tok.trim();
        break;
      }
    }
  }

  if (!amount) {
    return null;
  }

  // 2. Detect type (income vs expense)
  const incomeKeywords = /\b(luong|thuong|nhan tien|nhan luong|thu nhap|duoc cho|ban do|hoan tien|lai suat|co tuc|freelance|bonus|salary|thu )\b/;
  let type = 'expense';
  if (explicitSign === '+') {
    type = 'income';
  } else if (explicitSign === '-') {
    type = 'expense';
  } else if (incomeKeywords.test(lowerNorm)) {
    type = 'income';
  }

  // 3. Detect wallet
  let wallet_id = 'wallet_bank';
  if (/\b(tien mat|mat|cash|vi tien mat)\b/.test(lowerNorm)) {
    wallet_id = 'wallet_cash';
  } else if (/\b(momo|zalopay|shopeepay|vnpay|vi dien tu|viettel money)\b/.test(lowerNorm)) {
    wallet_id = 'wallet_ewallet';
  } else if (/\b(the tin dung|tin dung|credit|visa|mastercard|quet the)\b/.test(lowerNorm)) {
    wallet_id = 'wallet_card';
  } else if (/\b(ngan hang|ck|chuyen khoan|vcb|tcb|mb|tpbank|acb|bidv|bank|qr)\b/.test(lowerNorm)) {
    wallet_id = 'wallet_bank';
  }

  // 4. Clean note (remove amount token & trailing wallet hint words cleanly)
  let note = original;
  // Remove amount expression from original text
  note = note
    .replace(/([+\-])?\s*\d+\s*(?:tr|triệu|trieu|củ|cu)\s*\d{1,2}\b/i, ' ')
    .replace(/([+\-])?\s*\d+(?:[.,]\d+)?\s*(?:tr|triệu|trieu|củ|cu|m)\b/i, ' ')
    .replace(/([+\-])?\s*\d+(?:[.,]\d+)?\s*(?:k|nghìn|nghin|ngàn|ngan)\b/i, ' ')
    .replace(/([+\-])?\s*(?:\d{1,3}(?:[.,]\d{3})+|\d{4,11})\s*(?:vnd|vnđ|đ|₫|d)?\b/i, ' ')
    .replace(/\b(bằng tiền mặt|tiền mặt|tien mat|chuyển khoản|chuyen khoan|ví điện tử|vi dien tu|thẻ tín dụng|the tin dung)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (note.length > 0) {
    note = note.charAt(0).toUpperCase() + note.slice(1);
  }

  // 5. Guess category
  let category_id = guessCategory(type, original, note);
  // If generic transfer fallback but user wrote something everyday like "mua rau", "tra da", etc.
  if (type === 'expense' && category_id === 'cat_transfer') {
    if (/\b(an|com|bun|pho|my|mi|xoi|banh|chao|tra da|nuoc mia|sinh to|do an|an vat|ga ran|oc)\b/.test(lowerNorm)) {
      category_id = 'cat_food';
    } else if (/\b(tra|cafe|ca phe|bac xiu|latte|matcha)\b/.test(lowerNorm)) {
      category_id = 'cat_coffee';
    } else if (/\b(xang|xe|gui xe|sua xe|rua xe|ve xe|tau|bay)\b/.test(lowerNorm)) {
      category_id = 'cat_transport';
    } else if (/\b(mua|ao|quan|giay|my pham|sieu thi|tap hoa|do dung)\b/.test(lowerNorm)) {
      category_id = 'cat_shopping';
    } else if (!/\b(ck|chuyen|gui tien)\b/.test(lowerNorm)) {
      category_id = 'cat_other_expense';
    }
  }

  return {
    type,
    amount,
    category_id,
    wallet_id,
    note: note || original,
    matched_token: matchedToken
  };
}

module.exports = {
  parseVietnameseQuickInput
};
