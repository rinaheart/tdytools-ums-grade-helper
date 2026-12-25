# P0-04 — UMS CSRF & API Contract Verification Record

- **Trạng thái Source & DOM:** `SOURCE + DOM VERIFIED` (kiểm tra chỉ đọc trực tiếp DOM & định nghĩa JS gốc trên phiên UMS thật ngày 2026-12-25)
- **Trạng thái Wire / Live Request:** `LIVE REQUEST NOT VERIFIED` (chưa có bằng chứng bắt gói tin Chrome DevTools Network của request POST thực tế khi bấm nút Lưu gốc trên UMS)
- **Nguyên tắc an toàn:** Tuyệt đối không gửi POST ghi dữ liệu lên UMS production để thử nghiệm, không lưu giá trị token/cookie/MSSV/điểm thật, và không tự thêm CSRF token/header theo suy đoán.

---

## 1. Endpoint 1 — Set hệ số bài kiểm tra (`CourseList` / `MiddleCourseMark`)

- **Hàm gốc trên UMS:** `teaching_GhiCauHinhDiemQTHT(id)` (trang `/giangvien/Teaching/MiddleCourseMark/<ma_lop_hoc_phan>/`)
- **URL POST:** `createBaseLink("Teaching/SaveMiddleCoureMarkConfig/" + id + "/")` *(chính tả gốc hệ thống là `SaveMiddleCoureMarkConfig`, thiếu `s` ở `Coure`)*
- **HTTP Method:** `POST` (qua jQuery `$.ajax`, `async: false`)
- **Payload:** `$("#formCauHinhDiemQTHT").serializeArray()` gồm `hsDiemKT1..5` (checkbox `#chkConfirm` kiểm tra ở client trước khi gửi).
- **Trường `__RequestVerificationToken` trong DOM:**
  - Trong `#formCauHinhDiemQTHT`: **Không có**
  - Trong toàn bộ modal `#divCauHinhDiemQTHT`: **Không có**
- **Response Contract:** JSON `{ Code, Msg }` — `data.Code == 1` là thành công, ngược lại báo `data.Msg`.
- **Giới hạn xác minh wire:** Định nghĩa `teaching_GhiCauHinhDiemQTHT` không khai báo `headers` riêng trong `$.ajax`, nhưng **chưa** kiểm tra toàn diện xem có global hook (`$.ajaxSetup`, `$.ajaxPrefilter`, `beforeSend`, global AJAX handlers hay custom transport) nào trong các file script khác của UMS tự bổ sung header ở cấp ứng dụng hay không. Do đó **không** tuyên bố đã xác minh đầy đủ request headers trên wire.

---

## 2. Endpoint 2 — Lưu điểm quá trình học tập (`MiddleCourseMarkInput`)

- **Hàm gốc trên UMS:** `teaching_LuuDiemQTHT()` (trang `/giangvien/Teaching/MiddleCourseMarkInput/<ma_lop_hoc_phan>/`)
- **URL POST:** `createBaseLink("Teaching/MiddleCourseMarkInput/")`
- **HTTP Method:** `POST` (qua jQuery `$.ajax`, `async: false`)
- **Payload:** `$("#formDiemQTHT").serializeArray()` gồm `lophocphan`, `cotdiem`, `sinhvien[]`, `diem[]`.
- **Trường `__RequestVerificationToken` trong DOM:**
  - Trong `#formDiemQTHT`: **Không có**
- **Response Contract:** JSON `{ Code, Msg }` — `data.Code == 1` là thành công, ngược lại báo `data.Msg`.
- **Đối chiếu & sửa lỗi (`AUD20-P0-01`):**
  - Đã loại bỏ điều kiện bắt buộc tìm `__RequestVerificationToken` trong `#formDiemQTHT` ở luồng lưu nhiều cột (`buildMarkInputPayload`).
  - Nếu trong tương lai `#formDiemQTHT` có thẻ `__RequestVerificationToken` nằm bên trong chính nó, tool vẫn serialize và gửi đúng theo form; nếu không có, tool không chặn lưu, không tạo field rỗng và tuyệt đối không lấy nhầm token từ form khác (như `#formThietLapHocKy`).
  - Đã loại bỏ `preview-demo-token` giả khỏi `preview/mock-ums.js`.
- **Giới hạn xác minh wire:** Tương tự Endpoint 1, chưa có bản ghi Network wire thực tế và chưa rà soát hết global AJAX hooks (`$.ajaxSetup` / `$.ajaxPrefilter` / `ajaxSend`) của toàn bộ ứng dụng UMS.

---

## 3. Vị trí thực tế của `__RequestVerificationToken` trên trang UMS

Trên cả 2 trang `MiddleCourseMark` và `MiddleCourseMarkInput`, thẻ `<input name="__RequestVerificationToken">` duy nhất nằm ngoài các form nghiệp vụ điểm:
- **Form chứa:** `<form id="formThietLapHocKy" action="/giangvien/Account/SessionSetting" method="post">` (form đổi học kỳ ở header).
- **Các form nghiệp vụ điểm (`#formDiemQTHT`, `#formCauHinhDiemQTHT`, `#formNopDiemQTHT`):** đều có `0` thẻ `__RequestVerificationToken`.

---

## 4. Checklist còn lại để nâng `LIVE REQUEST NOT VERIFIED` -> `VERIFIED`

1. Kiểm tra toàn bộ mã nguồn JS tải trên UMS xem có `$.ajaxSetup`, `$.ajaxPrefilter`, `$(document).ajaxSend`, hoặc custom transport nào gắn CSRF header toàn cục hay không.
2. Quan sát 1 lần request POST gốc trong Chrome DevTools Network (khi người dùng thực sự thao tác hợp lệ) để xác nhận danh sách **tên** request headers trên wire (không ghi giá trị Cookie/Token/MSSV).
