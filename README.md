# BotDiemDanhBangHoi

Hệ thống quản trị **Bảng Chiến Thuật 60vs60 & Bot Điểm Danh Discord** cho Bang Hội **Luyện Hồn Tông (Nghịch Thủy Hàn)**.

## Tính năng chính
- **Bảng Chiến Thuật 60vs60:** Kéo thả đội hình 10 tổ, gộp/tách đoàn động (1-1-3, 2-3, 10 tổ rời), gắn Lead theo từng đoàn, sửa/sao chép/xóa bảng & tự động đồng bộ ngày theo phiên.
- **Điểm Danh & Bot Discord:** Đăng Form điểm danh 8 hệ phái + Dự bị / Online trễ / Báo Off trực tiếp trên Discord, tự động đóng form & ping triệu tập chuẩn giờ Việt Nam (`GMT+7`).
- **Báo Off & Lọc Quân Số:** Rút hàng loạt người Báo Off + Không đăng ký khỏi bảng đang mở; Kho quân số tự lọc Đã ĐK + Dự bị khi bảng gắn phiên mở, và hiển thị đầy đủ khi hết phiên hoặc bảng tự do.
- **Xuất Ảnh & Chuyên Cần:** Xuất ảnh PNG 2x Light Studio gửi thẳng lên Discord, Port Chuyên Cần tự loại trừ Đương Gia và xuất báo cáo Excel theo tháng.

## Cài đặt & Chạy
```bash
npm install
cp .env.example .env   # Điền DISCORD_BOT_TOKEN, AUTH_SECRET, TZ=Asia/Ho_Chi_Minh
npm start
```
