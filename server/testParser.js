const assert = require('node:assert');
const { parseBankEmail, generateSimulatedBankEmail } = require('./bankParser');

const tests = [
  {
    name: 'Vietcombank outgoing transfer (ignores balance, detects Highlands Coffee)',
    input: {
      messageId: 't1',
      from: 'VCBDigibank@info.vietcombank.com.vn',
      subject: 'Vietcombank - Biên lai chuyển tiền thành công',
      text: 'Số tiền giao dịch: -65,000 VND\nNội dung giao dịch: HIGHLANDS COFFEE QR\nSố dư hiện tại: 18,450,000 VND'
    },
    expect: { bank_name: 'Vietcombank', type: 'expense', amount: 65000, suggested_category_id: 'cat_coffee' }
  },
  {
    name: 'Techcombank HTML email with GrabFood',
    input: {
      messageId: 't2',
      from: 'notification@techcombank.com.vn',
      subject: 'Thông báo biến động số dư',
      html: '<div><p>Loại giao dịch: Ghi nợ</p><p>Số tiền giao dịch / Amount: -145,000 VND</p><p>Nội dung / Details: GRABFOOD COM TRUA</p><p>Số dư khả dụng: 22,000,000 VND</p></div>'
    },
    expect: { bank_name: 'Techcombank', type: 'expense', amount: 145000, suggested_category_id: 'cat_food' }
  },
  {
    name: 'MB Bank incoming salary transfer',
    input: {
      messageId: 't3',
      from: 'alert@mbbank.com.vn',
      subject: 'MB Bank - Thông báo biến động số dư',
      text: 'Ghi có: +25,000,000 VND\nNội dung: CONG TY ABC THANH TOAN LUONG THANG 12\nSố dư hiện tại: 32,100,000 VND'
    },
    expect: { bank_name: 'MB Bank', type: 'income', amount: 25000000, suggested_category_id: 'cat_salary' }
  },
  {
    name: 'TPBank fuel expense with dot thousands separator',
    input: {
      messageId: 't4',
      from: 'no-reply@tpb.com.vn',
      subject: 'TPBank - Chuyển khoản thành công',
      text: 'Số tiền: -85.000 VND\nNội dung: DO XANG PETROLIMEX\nSố dư hiện tại: 4.500.000 VND'
    },
    expect: { bank_name: 'TPBank', type: 'expense', amount: 85000, suggested_category_id: 'cat_transport' }
  },
  {
    name: 'OTP email should be ignored',
    input: {
      messageId: 't5',
      from: 'VCBDigibank@info.vietcombank.com.vn',
      subject: 'Mã xác thực OTP giao dịch 123456',
      text: 'Mã OTP của bạn là 492811 để thực hiện giao dịch 500,000 VND'
    },
    expect: null
  },
  {
    name: 'Promo email should be ignored',
    input: {
      messageId: 't6',
      from: 'promo@techcombank.com.vn',
      subject: 'Ưu đãi hoàn tiền lên tới 500,000 VND cuối tuần',
      text: 'Mở thẻ ngay nhận quà tặng khuyến mãi 500,000 VND'
    },
    expect: null
  }
];

for (const tc of tests) {
  const actual = parseBankEmail(tc.input);
  if (tc.expect === null) {
    assert.strictEqual(actual, null, `Failed: ${tc.name}`);
  } else {
    assert.ok(actual, `Expected parsed result for: ${tc.name}`);
    for (const [k, v] of Object.entries(tc.expect)) {
      assert.strictEqual(actual[k], v, `Failed ${tc.name} -> field ${k}: expected ${v}, got ${actual[k]}`);
    }
  }
  console.log(`PASS: ${tc.name}`);
}

for (let i = 0; i < 6; i++) {
  const sim = generateSimulatedBankEmail(i);
  assert.ok(sim && sim.amount > 0, `Simulated email #${i} failed`);
}
console.log('PASS: All 6 simulated bank emails parsed cleanly');
