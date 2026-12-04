# VaultKey 2FA — Smart Authenticator & Auto-Fill Extension (Manifest V3)

Tiện ích mở rộng trình duyệt (Chrome / Edge / Brave / Cốc Cốc) giúp quản lý mã xác thực 2FA hoàn toàn offline, hỗ trợ:

## Tính năng chính

1. **Thêm mã 2FA linh hoạt**
   - **Quét QR trên màn hình** (`Alt+Shift+Q` hoặc bấm **Quét QR**): Tự động phát hiện mọi mã QR đang hiển thị trên tab hiện tại (hỗ trợ cả chế độ tối/đảo màu và nhiều QR cùng lúc) hoặc kéo chuột khoanh vùng chọn chính xác.
   - **Nhập từ ảnh QR / Dán ảnh (`Ctrl+V`)**: Kéo thả file PNG/JPG/WebP/SVG hoặc chụp màn hình (`Win+Shift+S`) rồi dán trực tiếp bằng `Ctrl+V`.
   - **Chuột phải lên ảnh QR trên web** → *Quét mã QR 2FA từ ảnh này*.
   - **Nhập chuỗi khoá / URI / File sao lưu**: Hỗ trợ `otpauth://`, Google Authenticator Migration (`otpauth-migration://`), khoá Base32 thủ công, và JSON backup từ VaultKey, 2FAS, Aegis, Bitwarden, Authenticator Extension.

2. **Xuất hình ảnh QR & Khoá ký tự để chuyển máy**
   - **Xuất từng mã QR** dưới dạng ảnh PNG, sao chép khoá Base32 hoặc chuỗi `otpauth://`.
   - **Tạo Bảng Ảnh QR (.png)** gồm toàn bộ tài khoản (kèm tên dịch vụ, tài khoản và khoá dự phòng) để lưu trữ hoặc quét lại.
   - **Tạo QR Google Migration (`otpauth-migration://`)** chia batch tự động để chuyển nhanh hàng loạt tài khoản sang điện thoại hoặc máy khác.
   - **Xuất file văn bản `otpauth://` (.txt)**, **JSON đầy đủ** (giữ domain & alias tự điền), hoặc **Sao lưu mã hoá AES-256-GCM + PBKDF2** có mật khẩu bảo vệ.

3. **Tự nhận diện tài khoản & Tự động điền mã 2FA (`Auto-Fill`)**
   - Sẵn sàng hoạt động ngay sau khi khởi động lại máy/trình duyệt (lưu cục bộ bền vững trong `chrome.storage.local`).
   - Tự ghi nhớ email/username bạn vừa dùng ở bước đăng nhập trước (hoặc bấm chọn tài khoản trên màn hình chọn account) và đọc email/tài khoản hiển thị trên trang xác thực 2FA (kể cả dạng ẩn như `th***n@gmail.com`).
   - Tự phân biệt chính xác khi bạn có **nhiều tài khoản 2FA trên cùng một website** (nhiều Gmail, GitHub, Shopee, AWS, Discord...).
   - Hỗ trợ cả **ô nhập 1 dòng** và **ô nhập tách rời 6–8 ô** (React, Vue, Angular, Shadow DOM, iframe).
   - Tự học Domain & Alias đăng nhập khi bạn chọn thủ công lần đầu; hiện bảng chọn nhanh ngay cạnh ô nhập nếu trang hoàn toàn không có dấu hiệu phân biệt tài khoản.

## Cài đặt vào trình duyệt (Chrome / Edge / Brave / Cốc Cốc)

1. Mở terminal trong thư mục dự án và chạy:
   ```bash
   npm install
   npm test
   npm run build
   ```
2. Mở trình duyệt và truy cập `chrome://extensions` (hoặc `edge://extensions`).
3. Bật **Developer mode (Chế độ dành cho nhà phát triển)** ở góc phải trên.
4. Bấm **Load unpacked (Tải tiện ích đã giải nén)** và chọn thư mục `dist/` bên trong dự án này.
5. Ghim biểu tượng **VaultKey 2FA** lên thanh công cụ để sử dụng nhanh.

> Để đóng gói thành file `.zip` chia sẻ/chuyển sang máy khác: chạy `npm run package` (tạo `vaultkey-2fa-extension.zip`).
