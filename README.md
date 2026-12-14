# SổChi Local — Web App Quản Lý Chi Tiêu Cá Nhân (PC + Điện thoại + Quét Gmail)

Ứng dụng web chạy **100% nội bộ (local)** trên máy tính Windows của bạn, lưu trữ dữ liệu riêng tư bằng SQLite, tổng hợp các tính năng tốt nhất của các app quản lý chi tiêu:

- **Nhập nhanh 3 giây trên Điện thoại**: Bàn phím số tích hợp phím `000`, nút cộng nhanh (`+10k`, `+50k`, `+100k`), danh mục 1 chạm, **Mẫu chi nhanh 1 chạm** (Cà phê sáng, Ăn trưa, Đổ xăng, Gửi xe...). Hỗ trợ thêm ra màn hình chính (PWA) như app thật.
- **Dashboard phân tích trên PC**: Tổng chi/thu tháng, so sánh tháng trước, dự báo chi tiêu cuối tháng, biểu đồ cột theo ngày, biểu đồ tròn danh mục, theo dõi ngân sách từng danh mục, xuất CSV & sao lưu JSON.
- **Tự động quét Gmail biến động số dư ngân hàng**: Kết nối qua **Gmail IMAP + App Password** (nhanh trong 1 phút, không cần tạo Google Cloud Project). Hỗ trợ Vietcombank, Techcombank, MB Bank, TPBank, VPBank, ACB, BIDV, VietinBank, Sacombank, Timo, MoMo, ZaloPay...
- **Thông báo thời gian thực (Real-time)**: Khi phát hiện email chuyển tiền mới, app báo ngay qua **Thông báo trình duyệt + âm thanh chuông + banner hộp thư chờ duyệt** (và tùy chọn đẩy thông báo qua **Telegram Bot** về điện thoại kể cả khi tắt web).

## 1. Cách khởi chạy

Cách nhanh nhất: Nhấp đúp file **`start.bat`** trong thư mục dự án — ứng dụng sẽ tự khởi động và mở trình duyệt tại `http://localhost:3456`.

Hoặc chạy bằng dòng lệnh:
```bash
node server/index.js
```

## 2. Mở nhanh trên Điện thoại (cùng mạng Wi-Fi)

1. Mở ứng dụng trên PC → bấm nút **"Mở trên Điện thoại"** ở góc trái dưới (hoặc trên thanh công cụ).
2. Dùng camera điện thoại quét mã **QR Code** hiển thị trên màn hình (địa chỉ dạng `http://192.168.x.x:3456`).
3. **Thêm ra màn hình chính để dùng như App**:
   - **iPhone (Safari)**: Bấm Chia sẻ (`↑`) → *Thêm vào MH chính*.
   - **Android (Chrome)**: Bấm menu (`⋮`) → *Thêm vào màn hình chính / Cài đặt ứng dụng*.

> **Lưu ý Windows Firewall**: Nếu điện thoại cùng Wi-Fi nhưng không truy cập được địa chỉ LAN, hãy mở Windows Security → Firewall → Allow an app (`Node.js`) trên mạng Private, hoặc mở cổng TCP `3456`.

## 3. Cách kết nối Gmail quét email chuyển tiền

1. Truy cập `https://myaccount.google.com/security` → bật **Xác minh 2 bước (2-Step Verification)**.
2. Tìm mục **Mật khẩu ứng dụng (App passwords)** → tạo tên `SoChi Local` → sao chép chuỗi 16 ký tự.
3. Trong ứng dụng SổChi Local, vào mục **Cài đặt** → nhập Gmail & App Password → bấm **Kiểm tra kết nối** → bật công tắc và bấm **Lưu cấu hình Gmail**.
4. Bạn có thể bấm nút **"Giả lập email ngân hàng"** trong mục **Hộp thư Gmail** để trải nghiệm ngay luồng quét & thông báo trước khi kết nối Gmail thật!
