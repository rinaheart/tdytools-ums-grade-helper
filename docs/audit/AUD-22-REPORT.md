# AUD-22 — FINAL CSRF SOURCE AUDIT & RELEASE READINESS REVIEW

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Baseline**: `v2026.12.24.1630`
- **Audit Mode**: **READ-ONLY** (không chỉnh sửa mã nguồn, kiểm thử, cấu hình build, `package.json`, `CSRF-CONTRACT.md` hoặc artifact phát hành)
- **Ngày thực hiện**: 2026-12-25 (UTC+7)
- **Đầu vào đối chiếu**: `src/core/ums-grade-helper.js`, `docs/audit/AUD-19-REPORT.md`, `docs/audit/AUD-20-REPORT.md`, `docs/audit/AUD-21-REPORT.md`, `docs/audit/CSRF-CONTRACT.md`, `preview/preview-logic.test.mjs`, `tests/p0-remediation.test.mjs`, `tests/p05-remediation.test.mjs`, `tests/p21-remediation.test.mjs`, `dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js`, `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js`, `docs/latest.json`, và phiên đọc chỉ-xem (read-only) trên cổng UMS đang đăng nhập (`https://cd.huemed-univ.edu.vn/giangvien/`).

---

## 1. Executive Summary

- **Khắc phục kỹ thuật AUD-21 (`PASS`)**: Toàn bộ 5 hạng mục trong phạm vi AUD-21 (`AUD20-P0-01`, `AUD19-P2-01`, `AUD19-P2-02`, `AUD19-P2-03`, `AUD19-P3-01`) đã được triển khai nhất quán trên `src/core/ums-grade-helper.js` (2.790 dòng, 131.230 byte), vượt qua **18/18 test case** (`4` tệp kiểm thử, `238` assertions, `0` fail, `0` skip) bằng `node --test`.
- **Trạng thái `P0-04` (CSRF & Global AJAX Hooks)**:
  - **Source + DOM (`VERIFIED`)**: Các inline script gốc trên hai trang `MiddleCourseMark` và `MiddleCourseMarkInput` đều dùng `$("#form...").serializeArray()` gửi qua `$.ajax`, không chứa trường `__RequestVerificationToken` trong `#formCauHinhDiemQTHT` hoặc `#formDiemQTHT`, và không chèn header CSRF nào trong `beforeSend` (chỉ gọi `showLoader()`).
  - **Global AJAX Hooks (`NOT VERIFIED` đầy đủ — mới xác minh một phần)**: `XMLHttpRequest.prototype.setRequestHeader` được xác nhận là `[native code]`, và inline layout script không chứa bất kỳ hook nào (`$.ajaxSetup`, `$.ajaxPrefilter`, `ajaxSend`, `beforeSend`, `setRequestHeader`). Tuy nhiên, **2 tệp JS ứng dụng ngoài** (`/giangvien/Themes/ums.teacher.js` và `/giangvien/Themes/ums.message.js`) và **jQuery runtime ở main world** (`$.ajaxSettings`, `$._data(document, "events")`, `$.ajax`) **chưa thể truy xuất** do giới hạn quyền điều hướng tệp `.js` (`PERMISSION_DENIED`) và cơ chế cách ly isolated world (`jqPresent: false`).
  - **Live Request (`NOT VERIFIED`)**: Chưa có bằng chứng bắt gói tin thực (DevTools Network) của một request POST lưu cấu hình hoặc lưu điểm thật (do quy tắc tuyệt đối không POST lên UMS production).
- **Rủi ro kích thước & đồng bộ artifact Bookmarklet**:
  - `dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js` đo thực tế **64.681 ký tự / 64.681 byte** (đã bao gồm tiền tố `javascript:`, `1` dòng, `100% ASCII`, `0` chuỗi `%XX`), còn dư đúng **855 ký tự** so với trần 65.536 ký tự (reproducible SHA-256 `3cd21c15c83de3397a3662a972a1b9a21c6515dd33acccca93f5228b5fddb2f5`).
  - **Phát hiện lệch artifact (`dist/` vs `docs/`)**: Bản `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js` hiện đang **cũ (stale)** ở mức **64.417 ký tự** (SHA-256 `86ae4dfa3847913f8e35d7c37b3fd5e29e189a5fa93fa1007bfcd54e0ff45b5f`, không khớp `dist/`).
- **Quyết định Release Gate**: **NO-GO** cho mọi luồng ghi dữ liệu UMS (`CourseList Write`, `MiddleCourseMarkInput Write`, `Extension v2.0 Write Adapter`) và **NO-GO** đóng băng `Bookmarklet LTS` cho đến khi khép kín xác minh `ums.teacher.js` / `ums.message.js` + live Network contract và đồng bộ bản `docs/` cùng ngưỡng cảnh báo kích thước. **GO** cho `Extension v2.0 Read-only/UI`.

---

## 2. Phạm vi và giới hạn kiểm định

### Phạm vi đã kiểm định trực tiếp
1. Đọc và đối chiếu toàn bộ 4 tệp kiểm thử tự động, chạy trực tiếp `node --test` trên Node.js runtime.
2. Kiểm tra trực tiếp mã nguồn `src/core/ums-grade-helper.js` tại các điểm serialization (`SaveMiddleCoureMarkConfig`, `buildMarkInputPayload`), đồng thời (`createSaveGuard`), timeout (`fetchWithTimeout`), mô hình DOM (`buildUmsDomModel`), fingerprint phiên (`buildSavePlanFingerprint`), và CSS shorthand (`font`).
3. Kiểm định đo đạc trực tiếp các artifact build (`dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js`, `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js`, `docs/latest.json`) về kích thước ký tự/byte, tiền tố `javascript:`, bảng mã ASCII, và mã băm SHA-256.
4. Kiểm định đọc chỉ-xem (read-only) trên phiên trình duyệt đã đăng nhập UMS đối với các thẻ `<script>` ngoài và inline script trên `MiddleCourseMark` và `MiddleCourseMarkInput`.

### Giới hạn bắt buộc và khoảng trống chưa xác minh
1. **Không gửi POST lên UMS production** và không bấm nút Lưu/Nộp điểm trong bất kỳ ngữ cảnh nào.
2. **Không truy xuất được nội dung 2 tệp JS ngoài**: `/giangvien/Themes/ums.teacher.js` và `/giangvien/Themes/ums.message.js` trả về `PERMISSION_DENIED` khi mở trực tiếp trên trình duyệt cloud; môi trường sandbox cũng không gọi trực tiếp `fetch()` có cookie người dùng.
3. **Không đọc được jQuery main-world runtime**: Môi trường chạy script đánh giá bị cách ly khỏi main world của trang (`jqPresent: false`), nên không thể đọc trực tiếp `window.$.ajaxSettings`, `window.$._data(document, "events")` hoặc chuỗi `window.$.ajax.toString()`.
4. **Chưa mở lại trực tiếp trang `CourseList` trong lượt AUD-22**: Danh sách `<script>` ngoài được xác nhận giống hệt nhau giữa `MiddleCourseMark` và `MiddleCourseMarkInput` (dùng chung layout), nhưng riêng các inline script đặc thù trên `CourseList` (nếu có thêm ngoài layout chung) chưa được quét lại trong lượt này.

---

## 3. Global AJAX Hook Findings (`P0-04`)

### 3.1. Danh sách tài nguyên `<script>` tải trên `MiddleCourseMark` và `MiddleCourseMarkInput`
Cả hai trang tải bộ 5 tệp script ngoài giống hệt nhau:

| # | Script URL | Loại | Trạng thái kiểm định trong AUD-22 |
| --- | --- | --- | --- |
| 1 | `/giangvien/js/jquery?v=JVBM4Dk7eZ-fjWvmxvoCeVR5MAt_3YXn4K7MRdHsuR81` | Thư viện chuẩn | Đã nhận diện (bundle jQuery) |
| 2 | `/giangvien/js/bootstrap?v=M4Nk6kIOwMFflsEKET0iPL9i5YBqbzMzvUOrd8gyCnw1` | Thư viện chuẩn | Đã nhận diện (bundle Bootstrap) |
| 3 | `/giangvien/js/bootstrap-datepicker?v=YOtide9jtVl-6EDJkfMYY-JY5I2KV8SAqPBEKsnI2jI1` | Thư viện chuẩn | Đã nhận diện (bundle Datepicker) |
| 4 | `/giangvien/Themes/ums.teacher.js` | Mã ứng dụng UMS | **NOT VERIFIED** (`PERMISSION_DENIED`) |
| 5 | `/giangvien/Themes/ums.message.js` | Mã ứng dụng UMS | **NOT VERIFIED** (`PERMISSION_DENIED`) |

### 3.2. Kết quả quét từ khóa hook trong các nguồn đã đọc được
Bộ từ khóa quét: `$.ajaxSetup`, `jQuery.ajaxSetup`, `$.ajaxPrefilter`, `jQuery.ajaxPrefilter`, `ajaxSend`, `beforeSend`, `setRequestHeader`, `XMLHttpRequest.prototype.setRequestHeader`, `RequestVerificationToken`, `createBaseLink`.

- **Inline Script #0 (Layout dùng chung — 964 ký tự)**: Khai báo `applicationUrl`, thiết lập vòng lặp `get_notifications()` mỗi 300 giây, khởi tạo datepicker và modal/dropdown trong `$(document).ready`. **0 kết quả khớp** với bất kỳ cơ chế AJAX hook hay CSRF header nào.
- **Inline Script #1 (`MiddleCourseMark` — 2.328 ký tự)**:
  - `teaching_GhiCauHinhDiemQTHT(id)`: gọi `$.ajax` phương thức `POST` tới `createBaseLink("Teaching/SaveMiddleCoureMarkConfig/" + id + "/")`, `data: $("#formCauHinhDiemQTHT").serializeArray()`, `beforeSend` chỉ gọi `showLoader()`. **Không có** CSRF token/header.
  - `teaching_NopDiemQTHT(id)`: gọi `$.ajax` phương thức `POST` tới `createBaseLink("Teaching/SubmitCourseMarks/" + id + "/")`, `beforeSend` chỉ gọi `showLoader()`. **Không có** CSRF token/header.
- **Inline Script #1 (`MiddleCourseMarkInput` — 2.798 ký tự)**:
  - `teaching_LuuDiemQTHT()`: gọi `$.ajax` phương thức `POST` tới `createBaseLink("Teaching/MiddleCourseMarkInput/")`, `data: $("#formDiemQTHT").serializeArray()`, `beforeSend` chỉ gọi `showLoader()`. **Không có** CSRF token/header.
  - `teaching_ChuyenCotDiem(cotdiem)`: điều hướng/chuyển cột điểm, không chèn hook AJAX.
- **Prototype trình duyệt**: `XMLHttpRequest.prototype.setRequestHeader` xác nhận trả về `function setRequestHeader() { [native code] }` (không bị monkey-patch ở ngữ cảnh quan sát được).

### 3.3. Đánh giá rủi ro còn sót lại cho `P0-04`
Vì `ums.teacher.js` và `ums.message.js` là mã ứng dụng UMS tải trên mọi trang giảng viên, và main-world jQuery (`$.ajaxSettings`, `$.ajaxPrefilter`, `ajaxSend`) chưa đọc được từ isolated world, **không thể kết luận 100% rằng UMS không gắn global AJAX hook hoặc custom CSRF header** (ví dụ đọc token từ `#formThietLapHocKy` hay meta/cookie rồi chèn vào header `RequestVerificationToken` trong `$.ajaxSetup`). Do đó `P0-04 Global AJAX Hooks` phải giữ ở trạng thái **NOT VERIFIED** cho đến khi đọc trực tiếp 2 tệp `.js` trên hoặc kiểm tra DevTools Network trên một request thực.

---

## 4. CourseList Contract Review

Kiểm tra `src/core/ums-grade-helper.js` đối chiếu với hàm gốc `teaching_GhiCauHinhDiemQTHT(id)`:

- **Endpoint**: Tool gửi `POST` tới `/giangvien/Teaching/SaveMiddleCoureMarkConfig/<id>/` (dòng `1367` và `1692`), khớp chính tả nguyên bản của UMS (`Coure` thay vì `Course`).
- **Serialization & CSRF**: Form `#formCauHinhDiemQTHT` trên UMS không chứa `__RequestVerificationToken`. Tool serialize đúng các trường cấu hình hiện diện trong form theo hướng tương đương `serializeArray()` và không vay mượn token từ `#formThietLapHocKy` (`/giangvien/Account/SessionSetting`).
- **Độ tin cậy mạng & đồng thời**: Mọi lời gọi mạng đều đi qua `fetchWithTimeout` (dòng `82`, `881`, `887`, `1363`, `1367`, `1685`, `1692`) bao phủ cả header lẫn đọc `res.text()`; luồng lưu được bảo vệ bởi cơ chế khóa đồng bộ.
- **Hạn chế còn tồn tại**:
  - Chưa có bằng chứng Live Network cho phản hồi HTTP và payload thực từ server khi lưu cấu hình.
  - Chưa loại trừ khả năng `ums.teacher.js` chèn header bổ sung ở tầng jQuery global.
  - Còn 1 vị trí CSS shorthand `font:700 13px/1.3 inherit` (dòng `1236`, ngoài phạm vi AUD-21) có rủi ro bị trình duyệt bỏ qua giá trị `inherit` trong shorthand `font` (mức P3 hiển thị, không ảnh hưởng dữ liệu).

---

## 5. MiddleCourseMarkInput Contract Review

Kiểm tra `src/core/ums-grade-helper.js` đối chiếu với hàm gốc `teaching_LuuDiemQTHT()`:

- **Khắc phục `AUD20-P0-01` (`buildMarkInputPayload`, dòng `334` & `2568`)**:
  - Đã bỏ yêu cầu bắt buộc phải có `__RequestVerificationToken` trong `#formDiemQTHT`. Nếu form không có token (đúng như DOM thực tế trên UMS), hàm vẫn tạo payload hợp lệ từ các trường của chính `#formDiemQTHT` và **không** tìm/mượn token từ các form khác trên trang (`#formThietLapHocKy`).
  - Nếu trong tương lai UMS bổ sung `__RequestVerificationToken` trực tiếp vào `#formDiemQTHT`, hàm vẫn tự động giữ lại trường đó trong payload.
  - Token giả `preview-demo-token` đã được gỡ khỏi `preview/mock-ums.js`, bảo đảm môi trường Preview phản ánh đúng DOM UMS thực.
- **Bảo vệ toàn vẹn dữ liệu hàng/cột**:
  - `buildUmsDomModel` (dòng `249` & `1768`) ghép cặp MSSV và ô điểm theo từng hàng DOM (`<tr>`) và chặn sớm khi phát hiện MSSV trùng trong DOM (bao gồm cả nhánh lưu một cột).
  - `createSaveGuard` (dòng `302` & `2118`) khóa đồng bộ chống double-submit/race condition khi lưu nhiều cột.
  - `buildSavePlanFingerprint` (dòng `317` & `2447`) dùng chuẩn `JSON.stringify` tránh va chạm chuỗi khóa phiên và theo dõi trạng thái từng cột (`saved` / `failed` / `unknown`).
- **Hạn chế còn tồn tại**:
  - Tương tự `CourseList`, chưa có xác minh `ums.teacher.js` / `ums.message.js` và chưa có bắt gói tin Live Network.
  - Còn 1 vị trí CSS shorthand `font:700 13px/1.3 inherit` tại dòng `2114` (`mapTitle`, mức P3 hiển thị, ngoài phạm vi AUD-21).

---

## 6. Regression Test Matrix

Kết quả chạy trực tiếp lệnh `node --test preview/preview-logic.test.mjs tests/p0-remediation.test.mjs tests/p05-remediation.test.mjs tests/p21-remediation.test.mjs` (thời gian chạy: `2.523 ms`):

| Tệp kiểm thử | Test cases (`node --test`) | Assertions (`assert.*`) | Kết quả | Trọng tâm bao phủ |
| --- | ---: | ---: | --- | --- |
| `preview/preview-logic.test.mjs` | 6 | 55 | 6 pass / 0 fail | Logic Preview Studio, `computeDesktopPreviewScale`, tương thích mobile/desktop |
| `tests/p0-remediation.test.mjs` | 5 | 66 | 5 pass / 0 fail | Chặn trùng MSSV đầu vào, ghép cặp theo hàng DOM, trạng thái lưu từng cột (`failed`/`unknown`) |
| `tests/p05-remediation.test.mjs` | 3 | 76 | 3 pass / 0 fail | `createSaveGuard` chống race condition, `fetchWithTimeout` (header + `res.text()`), trùng MSSV DOM nhánh 1 cột |
| `tests/p21-remediation.test.mjs` | 4 | 41 | 4 pass / 0 fail | `buildMarkInputPayload` không mượn token, tách `syncBar` khỏi Bookmarklet, `buildSavePlanFingerprint`, bảo vệ `docs/latest.json`, sửa `font` shorthand |
| **Tổng cộng (4 tệp)** | **18** | **238** | **18 pass / 0 fail / 0 skip** | **100% pass trên Node.js `vm` + mock** |

> Lưu ý thuật ngữ: Output của `node --test` ghi nhận `tests 18`, `suites 0` (vì các tệp dùng `test(...)` cấp cao nhất, không bọc `describe(...)`). Các báo cáo sau này cần ghi chính xác là **4 tệp / 18 test cases / 238 assertions**, tránh gọi là "18 suites".

### Khoảng trống kiểm thử còn lại
1. **Thiếu E2E trên trình duyệt thật**: Toàn bộ kiểm thử P0/P0.5/P21 chạy trên Node `vm` với mock DOM và mock `fetch`; chưa có kiểm thử Playwright/Puppeteer trên Chrome thật cho tương tác kéo-thả file, modal, hay trạng thái nút bấm khi đang khóa.
2. **Thiếu unit test biên cho bộ đọc Excel (`parseXlsxBuffer`)**: Chưa kiểm thử các tệp `.xlsx` nhiều sheet, ô công thức, định dạng số khoa học, hoặc tệp hỏng.
3. **Chưa kiểm thử tự động đường dẫn `--sync-latest`** của `scripts/build.mjs` trên fixture độc lập (mới xác minh đường dẫn build mặc định không ghi đè `docs/latest.json`).

---

## 7. Bookmarklet Size & Build Risk

### 7.1. Đo đạc thực tế và phát hiện lệch artifact (`dist/` vs `docs/`)

| Artifact | Kích thước (ký tự = byte) | Headroom (< 65.536) | Định dạng | SHA-256 |
| --- | ---: | ---: | --- | --- |
| `dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js` | **64.681** | **855** | 1 dòng, đã gồm `javascript:`, 100% ASCII, `0` `%XX` | `3cd21c15c83de3397a3662a972a1b9a21c6515dd33acccca93f5228b5fddb2f5` |
| `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js` | **64.417** | 1.119 | **STALE — lệch bản `dist/`** | `86ae4dfa3847913f8e35d7c37b3fd5e29e189a5fa93fa1007bfcd54e0ff45b5f` |
| `docs/latest.json` | 380 ký tự (391 byte) | — | Không đổi khi chạy `npm run build` mặc định | `2dee2f26123983494e16e6b87c76cf972978f9208d423652b8ad761f9c9df7e9` |

- **Xác nhận không cộng dồn tiền tố**: `dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js` đã mở đầu bằng `javascript:` và chỉ gồm ký tự ASCII thuần (`0` mã `%XX`), do đó con số **64.681 ký tự** là độ dài cuối cùng khi người dùng sao chép vào Bookmark URL (không bị nở thêm do percent-encoding khi dán trong trường hợp chuẩn).
- **Rủi ro nghiêm trọng #1 — Lệch `docs/` so với `dist/`**: Bản `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js` vẫn đang chứa bản build cũ trước khi hoàn tất remediation (thiếu bản vá `AUD-20`/`AUD-21`). Nếu người dùng tải từ GitHub Pages/`docs/` ngay lúc này sẽ dùng nhầm bản chưa vá lỗi `AUD20-P0-01`.
- **Rủi ro nghiêm trọng #2 — Headroom quá hẹp (855 ký tự, ~1,3% ngân sách)**: Bất kỳ bản vá nhỏ nào liên quan tới CSRF header, kiểm tra phản hồi server, hoặc thông báo lỗi tiếng Việt (khi escape sang `\uXXXX` chiếm 6 ký tự/chữ có dấu) đều có thể làm Bookmarklet vượt trần 65.536 ký tự của trình duyệt.

### 7.2. Đề xuất ngưỡng kiểm soát kích thước (không sửa cấu hình trong AUD-22)
Khi thực hiện đợt chuẩn bị phát hành kế tiếp, nên bổ sung trực tiếp vào `scripts/build.mjs`:
- **Soft limit (cảnh báo CI/build)**: `62.000` ký tự (bảo toàn tối thiểu `3.536` ký tự headroom cho bản vá khẩn cấp).
- **Hard limit (lỗi build — exit non-zero)**: `64.500` ký tự (chừa tối thiểu `1.036` ký tự đệm an toàn dưới trần `65.536` ký tự của Chrome/Edge). Với kích thước hiện tại `64.681` ký tự, Bookmarklet đã vượt ngưỡng hard limit đề xuất này và cần tách/tinh gọn thêm mã chỉ dành cho Extension/Preview nếu muốn đóng băng LTS an toàn.

---

## 8. Audit Metrics Consistency (AUD-19 vs AUD-20 vs AUD-21 vs AUD-22)

| Đợt kiểm định | Thời điểm / Trạng thái | Kích thước Bookmarklet (`dist/`) | SHA-256 Bookmarklet (`dist/`) | Test files / Cases / Assertions |
| --- | --- | ---: | --- | --- |
| **AUD-19** | Sau Pha 0 (Read-only Audit) | 64.130 ký tự | `2125665a...c1e757` | 2 tệp / 11 cases |
| **AUD-20** | Sau Pha 0.5 (Concurrency, Timeout, DOM Dup) | 65.375 ký tự (`+1.245`) | `e190a577...bb6bf82` | 3 tệp / 14 cases |
| **AUD-21** | Sau Contract Alignment & Cleanup | 64.681 ký tự (`-694`) | `3cd21c15...ddb2f5` | 4 tệp / 18 cases / 238 assertions |
| **AUD-22** | Kiểm định độc lập hiện tại | **64.681 ký tự** (khớp 100%) | **`3cd21c15...ddb2f5`** (khớp 100%) | **4 tệp / 18 cases / 238 assertions** |

Các chỉ số giữa AUD-21 và AUD-22 khớp hoàn toàn 100% về mã băm build, số lượng tệp kiểm thử, số test case và số assertion. Điểm duy nhất cần chuẩn hóa xuyên suốt tài liệu là cách đếm `18 test cases` (không ghi là `18 suites`) và ghi nhận rõ sự sai lệch của bản sao trong `docs/`.

---

## 9. Outstanding Risks

| Mã rủi ro | Mức độ | Mô tả | Tác động |
| --- | --- | --- | --- |
| `AUD22-R1` | **P0 (Blocker)** | Chưa đọc được `/giangvien/Themes/ums.teacher.js`, `/giangvien/Themes/ums.message.js` và main-world jQuery (`$.ajaxSettings`, `ajaxSend`) | Không loại trừ được global AJAX hook hoặc custom CSRF header ẩn ở tầng ứng dụng UMS |
| `AUD22-R2` | **P0 (Blocker)** | Chưa có bằng chứng DevTools Network cho request POST lưu cấu hình & lưu điểm thực tế | Chưa xác nhận mã trạng thái HTTP, header yêu cầu và định dạng body phản hồi thực từ server UMS |
| `AUD22-R3` | **P1 (Release Blocker)** | `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js` (64.417 ký tự) bị lệch/cũ so với `dist/` (64.681 ký tự) | Người dùng lấy bản Bookmarklet từ `docs/` sẽ chạy bản cũ chưa vá `AUD20-P0-01` |
| `AUD22-R4` | **P1 (Maintainability)** | Headroom Bookmarklet chỉ còn 855 ký tự (64.681 / 65.536), chưa có cơ chế soft/hard limit trong build | Rủi ro gãy bản dựng Bookmarklet ngay khi cần thêm 1 bản vá nhỏ |
| `AUD22-R5` | **P2** | Chưa kiểm tra trực tiếp inline script riêng của trang `CourseList` trong phiên AUD-22; chưa có E2E browser test & unit test biên `parseXlsxBuffer` | Giảm độ tự tin cho tương tác UI thực tế và tệp Excel bất thường |
| `AUD22-R6` | **P3** | Còn 2 vị trí CSS shorthand `font:700 13px/1.3 inherit` (dòng `1236` và `2114`) trong `src/core/ums-grade-helper.js`; phiên bản cũ vẫn còn rải rác trong `README.md`, `docs/DEV.md`, `store-assets/CWS_SUBMISSION_GUIDE.md`, `docs/privacy-policy.html` | Lỗi hiển thị nhẹ ở tiêu đề nội bộ và thiếu đồng bộ tài liệu trước khi phát hành |

---

## 10. Release Gate Decision

Đánh giá độc lập theo từng cổng phát hành (9 cổng riêng biệt):

| # | Cổng phát hành (Release Gate) | Quyết định | Căn cứ ngắn gọn |
| --- | --- | --- | --- |
| 1 | **AUD-21 Technical Remediation** | **PASS** | 5/5 hạng mục AUD-21 đúng đặc tả, 18/18 test cases (238 assertions) pass, build tái lập 100%. |
| 2 | **P0-04 Source + DOM** | **VERIFIED** | `#formCauHinhDiemQTHT` và `#formDiemQTHT` không có `__RequestVerificationToken`; hàm gốc dùng `serializeArray()` qua `$.ajax`. |
| 3 | **P0-04 Global AJAX Hooks** | **NOT VERIFIED** | Mới xác nhận inline layout + `XHR.prototype.setRequestHeader` native; chưa đọc được `ums.teacher.js`, `ums.message.js` và main-world `window.$`. |
| 4 | **P0-04 Live Request** | **NOT VERIFIED** | Chưa có bằng chứng bắt gói tin DevTools Network cho POST lưu cấu hình và lưu điểm thực tế. |
| 5 | **CourseList Write** | **NO-GO** | Bị chặn bởi Gate #3 và Gate #4 (`P0-04` chưa khép kín). |
| 6 | **MiddleCourseMarkInput Write** | **NO-GO** | Bị chặn bởi Gate #3 và Gate #4 (`P0-04` chưa khép kín). |
| 7 | **Bookmarklet LTS** | **NO-GO** | Chưa đóng băng được do `P0-04` chưa khép kín, `docs/` đang lệch `dist/`, và headroom chỉ còn 855 ký tự chưa có ngưỡng bảo vệ. |
| 8 | **Extension v2.0 Read-only / UI** | **GO** | Đủ điều kiện triển khai kiến trúc mới, UI/UX, đọc DOM, parse Excel, đối chiếu dữ liệu và Preview mà không phụ thuộc ghi UMS. |
| 9 | **Extension v2.0 Write Adapter** | **NO-GO** | Bị chặn bởi Gate #3 và Gate #4; chỉ mở khóa sau khi xác minh hoàn chỉnh contract ghi dữ liệu UMS. |

---

## 11. Recommended Next Actions

1. **Khép kín `P0-04 Global AJAX Hooks` (ưu tiên số 1 — hoàn toàn read-only)**:
   - Trên trình duyệt máy cá nhân đã đăng nhập UMS, mở DevTools **Sources** hoặc **Network** tải 2 tệp `/giangvien/Themes/ums.teacher.js` và `/giangvien/Themes/ums.message.js`, tìm kiếm toàn bộ các từ khóa `ajaxSetup`, `ajaxPrefilter`, `ajaxSend`, `beforeSend`, `setRequestHeader`, `RequestVerificationToken`.
   - Chạy kiểm tra chỉ-đọc trong DevTools Console (main world) để xem `$.ajaxSettings.headers`, `$.ajaxSettings.beforeSend` và `$._data(document, "events")?.ajaxSend` (không gửi request nào).
2. **Xác minh `P0-04 Live Request` ở lớp học thử/an toàn**:
   - Khi bạn thực hiện 1 thao tác lưu cấu hình và 1 thao tác lưu điểm bình thường trên UMS, chụp lại **chỉ phần cấu trúc** (Request URL, Method, danh sách tên Request Headers bỏ qua giá trị Cookie, danh sách tên Form Data keys bỏ qua điểm/MSSV thật, và cấu trúc JSON/HTML của Response) để hoàn tất `docs/audit/CSRF-CONTRACT.md`.
3. **Đợt dọn dẹp trước khi đóng băng Bookmarklet LTS (chỉ thực hiện sau khi bước 1–2 xong)**:
   - Bổ sung ngưỡng `soft limit = 62.000` / `hard limit = 64.500` ký tự vào `scripts/build.mjs` và tách nốt phần mã không dùng cho Bookmarklet (nếu cần) để đưa kích thước về dưới 64.500 ký tự.
   - Sửa nốt 2 vị trí `font:700 13px/1.3 inherit` (dòng `1236`, `2114`) và đồng bộ tài liệu phiên bản (`README.md`, `docs/DEV.md`, `store-assets/CWS_SUBMISSION_GUIDE.md`, `docs/privacy-policy.html`).
   - Đồng bộ lại `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js` (hoặc bản release mới) với `dist/` và cập nhật `docs/latest.json` bằng cờ `--sync-latest`.
4. **Song song triển khai Extension v2.0 (Read-only / UI — đã `GO`)**:
   - Khởi tạo kiến trúc module cho Chrome Extension MV3 (UI/UX mới, bộ parse Excel có unit test biên, bộ đối chiếu hàng/cột và Preview) trong khi giữ lớp Write Adapter sau feature flag chờ Gate #9 mở khóa.
