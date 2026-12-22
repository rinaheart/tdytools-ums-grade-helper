# Changelog

Tất cả các thay đổi đáng chú ý của dự án được ghi nhận tại đây theo chuẩn [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) và quy ước phiên bản GMT+7 (`vyyyy.MM.dd - HH:mm`).

## [2026.12.22 - 16:00]
### Fixed
- Tách trạng thái `zero_conflict` khi tùy chọn *"Bỏ qua ô 0"* đang bật mà ô trên UMS đã có điểm `> 0`: hiển thị rõ `⚠️ File = 0, giữ <điểm cũ>` kèm badge cảnh báo thay vì hiện `(trống)` âm thầm.
- Khóa nút Lưu khi không có ô điểm nào thay đổi (`Điền mới + Ghi đè === 0`) và chỉ gửi POST cho những cột thực sự có thay đổi (`changedCols`).
- Báo số dòng lỗi khớp chính xác với số dòng Excel thực tế (`Dòng Excel N · MSSV ...`) khi file có dòng tiêu đề.

## [2026.12.22 - 14:45]
### Added
- Khởi tạo cấu trúc Monorepo dùng chung 1 lõi cho cả **Chrome Extension (Manifest V3)** và **Bookmarklet**.
- Cơ chế kích hoạt tối thiểu quyền (`activeTab`, `scripting`, không xin `host_permissions`) chỉ chạy khi bấm icon trên thanh công cụ tại `cd.huemed-univ.edu.vn`.
- Bộ icon chuẩn `16/32/48/128px` PNG và SVG thương hiệu TdyTools (`#0b5d56`).
- Script `scripts/build.mjs` tự động đóng gói file `.zip` nộp CWS, nén Bookmarklet 1 dòng ASCII-only và cập nhật `docs/latest.json`.
- Script `scripts/verify.mjs` tự kiểm thử tĩnh, hồi quy logic và quét rò rỉ dữ liệu cá nhân cho repo công khai.
- Trang `docs/privacy-policy.html` (song ngữ Việt – Anh), `docs/index.html` cho GitHub Pages, bộ tài liệu nộp duyệt `store-assets/CWS_SUBMISSION_GUIDE.md` và GitHub Actions `.github/workflows/release.yml`.

## [2026.12.22 - 11:30]
### Fixed
- Chặn cứng nhập nhầm lớp khi tỷ lệ khớp MSSV dưới 80% và thêm cột `MSSV (File)` cạnh `MSSV (UMS)` trong bảng xem trước.
- Đồng bộ nhận diện ô `0.0` chưa nhập điểm (`isExistingScoreEmpty`) giữa Preview và lưu đa cột khi bật *"Chỉ điền ô trống"*.
- Làm sạch sai số dấu phẩy động IEEE-754 từ Excel (`8.1999999999999993` → `8.2`).
- Mở rộng nhận diện sheet XML `xl/worksheets/sheet*.xml` và hiển thị rõ các cột KT bị tắt trong banner Preview.
