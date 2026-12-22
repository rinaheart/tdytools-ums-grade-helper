# Changelog

Tất cả các thay đổi đáng chú ý của dự án được ghi nhận tại đây theo chuẩn [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) và quy ước phiên bản GMT+7 (`vyyyy.MM.dd.HHmm`).

## [2026.12.22.2306]
### Changed
- Áp dụng toàn bộ ngôn ngữ thiết kế **Variant C — TdyTools Hybrid** (`DESIGN.md`) cho 4 màn hình modal trong `src/core/ums-grade-helper.js` mà giữ nguyên 100% logic nghiệp vụ và quy tắc ô trống/điểm `0`:
  - **Header sáng thương hiệu:** Nền `#FFFFFF`, viền trên `3px solid #0B5D56`, biểu tượng `d>` nội tuyến dựng bằng `createElementNS` (không dùng `innerHTML`), giữ nguyên badge học kỳ `#AA4400`.
  - **Hệ màu & Bảng dữ liệu:** Nền modal `#F8FAFC`, nút chính & trạng thái điền mới `#0B5D56`, bảng kẻ ô đầy đủ `#CBD5E1` với tiêu đề dính `#E2E8F0` và font stack an toàn CSP (`Be Vietnam Pro` / `JetBrains Mono` / system fallback).
  - **Cấu trúc luồng 3 bước & KPI:** Thêm thanh tiến trình 3 bước (*Nạp dữ liệu → Xem trước & Đối chiếu → Lưu lên UMS*) và bố cục 2 cột (`.tdy-grid-2`) ở màn hình Nhập điểm; thêm lưới 3 thẻ KPI (`.tdy-kpi-grid`) và thanh tiến độ ngang (`.tdy-prog-track`) ở màn hình Xem tiến độ.
- Đồng bộ giao diện Preview Studio (`preview/*`) và trang tài liệu (`docs/index.html`) theo hệ token Variant C (`#0B5D56`, bo góc `8px`/`6px`).

## [2026.12.22.2150]
### Fixed
- Điều chỉnh quy tắc xử lý ô điểm từ Excel đúng nghiệp vụ thực tế UMS: chỉ **ô để trống** mới bỏ qua không nhập; ô ghi **`0`** luôn được coi là điểm `0` hợp lệ để gán `0` điểm (bỏ tùy chọn *"Bỏ qua ô 0 từ Excel"* và trạng thái `zero_conflict` *"Giữ X (file = 0)"*).
- Đồng bộ dữ liệu mô phỏng Preview Studio sát thực tế UMS (bỏ trạng thái giả lập khóa từng mã SV) và sửa lỗi chồng khung iframe khi bấm nút điều hướng trong Preview.

## [2026.12.22.1908]
### Changed
- Tinh giản 25 điểm UI/text (#1–#25) trên toàn bộ 4 màn hình mà giữ nguyên 100% logic nghiệp vụ và độ rõ nghĩa:
  - **Bảng Xem trước:** Bỏ tiền tố dư `"Mới: "` và `"= "` ở ô điểm (màu nền & badge đã phân biệt rõ), thay `"(trống)"` bằng `"—"`; rút gọn `"File = 0, giữ X"` → `"Giữ X (file = 0)"`, `"Khóa (X)"` → `"Khóa · X"`, bổ sung tooltip (`title`) chi tiết khi di chuột.
  - **Badge `statsBar`:** Chỉ hiển thị badge có số lượng `> 0` (hoặc 1 badge `"Không có thay đổi"` khi tất cả bằng 0).
  - **Khung Modal & Form:** Rút gọn subtitle, tiêu đề ghép cột (`"Ghép cột điểm"`), checkbox (`"Chỉ điền ô trống"`, `"Bỏ qua ô 0 từ Excel"`), nút hành động (`"Xem trước →"`, `"Lưu điểm"`, `"Copy bảng Excel"`, `"Điền theo Mã môn"`), bỏ đoạn mô tả dán trùng lặp (gộp vào placeholder).
  - **CourseList & Xem điểm:** Bỏ emoji trang trí và nhãn học kỳ trùng lặp trong banner, rút gọn badge trạng thái lớp, ẩn khối ghi chú trống của môn học, chuẩn hóa câu chữ các nút điều hướng.

## [2026.12.22.1830]
### Changed
- Đồng bộ toàn bộ giao diện modal, bảng xem trước, nhãn học kỳ `.hitec-year`, thẻ cấu hình và nút bấm Bootstrap 3 theo ngôn ngữ thiết kế phẳng thực tế của cổng UMS (`cd.huemed-univ.edu.vn`: header `#365f91`, thân `#f2f2f2`, card `#ffffff`, bảng kẻ ô `#dddddd` / header `#d2d2d2`, nút `#337ab7`, font `Tahoma, Arial, sans-serif`).
- Gom toàn bộ CSS dùng chung vào 1 thẻ `<style id="tdy-ums-theme">` phạm vi hóa trong `#tdy-nhapdiem-overlay` để không ảnh hưởng CSS gốc của UMS và giảm đáng kể dung lượng bản Bookmarklet.
- Tự động hiển thị phím tắt dán theo hệ điều hành (`⌘+V` trên macOS, `Ctrl+V` trên Windows/Linux).
- Đồng bộ màu nền badge cảnh báo sai trang trong `background.js` sang `#062f3c`.
- Thống nhất định dạng phiên bản sang `vyyyy.MM.dd.HHmm` (`v2026.12.22.1830`) cho cả tên hiển thị, manifest và tệp đóng gói.

## [2026.12.22.1600]
### Fixed
- Tách trạng thái `zero_conflict` khi tùy chọn *"Bỏ qua ô 0"* đang bật mà ô trên UMS đã có điểm `> 0`: hiển thị rõ `⚠️ File = 0, giữ <điểm cũ>` kèm badge cảnh báo thay vì hiện `(trống)` âm thầm.
- Khóa nút Lưu khi không có ô điểm nào thay đổi (`Điền mới + Ghi đè === 0`) và chỉ gửi POST cho những cột thực sự có thay đổi (`changedCols`).
- Báo số dòng lỗi khớp chính xác với số dòng Excel thực tế (`Dòng Excel N · MSSV ...`) khi file có dòng tiêu đề.

## [2026.12.22.1445]
### Added
- Khởi tạo cấu trúc Monorepo dùng chung 1 lõi cho cả **Chrome Extension (Manifest V3)** và **Bookmarklet**.
- Cơ chế kích hoạt tối thiểu quyền (`activeTab`, `scripting`, không xin `host_permissions`) chỉ chạy khi bấm icon trên thanh công cụ tại `cd.huemed-univ.edu.vn`.
- Bộ icon chuẩn `16/32/48/128px` PNG và SVG thương hiệu TdyTools (`#0b5d56`).
- Script `scripts/build.mjs` tự động đóng gói file `.zip` nộp CWS, nén Bookmarklet 1 dòng ASCII-only và cập nhật `docs/latest.json`.
- Script `scripts/verify.mjs` tự kiểm thử tĩnh, hồi quy logic và quét rò rỉ dữ liệu cá nhân cho repo công khai.
- Trang `docs/privacy-policy.html` (song ngữ Việt – Anh), `docs/index.html` cho GitHub Pages, bộ tài liệu nộp duyệt `store-assets/CWS_SUBMISSION_GUIDE.md` và GitHub Actions `.github/workflows/release.yml`.

## [2026.12.22.1130]
### Fixed
- Chặn cứng nhập nhầm lớp khi tỷ lệ khớp MSSV dưới 80% và thêm cột `MSSV (File)` cạnh `MSSV (UMS)` trong bảng xem trước.
- Đồng bộ nhận diện ô `0.0` chưa nhập điểm (`isExistingScoreEmpty`) giữa Preview và lưu đa cột khi bật *"Chỉ điền ô trống"*.
- Làm sạch sai số dấu phẩy động IEEE-754 từ Excel (`8.1999999999999993` → `8.2`).
- Mở rộng nhận diện sheet XML `xl/worksheets/sheet*.xml` và hiển thị rõ các cột KT bị tắt trong banner Preview.
