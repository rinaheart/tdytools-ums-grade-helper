# AUD-20 — Phase 0.5 Controlled Remediation Report

**Dự án:** `rinaheart/tdytools-ums-grade-helper` (TdyTools - UMS Grade Helper)  
**Baseline:** `v2026.12.24.1630` (giữ nguyên version, không tạo release/tag)  
**Ngày hoàn tất:** 2026-12-25 (UTC+7)  
**Phạm vi:** Vá có kiểm soát 3 finding P1 từ AUD-19 (`AUD19-P1-01`, `AUD19-P1-02`, `AUD19-P1-03`), giữ nguyên `P0-04` (CSRF) ở trạng thái `NOT VERIFIED` và không sửa P2/P3 trong đợt này.

---

## 1. Executive Summary

Đợt vá có kiểm soát **Pha 0.5 (AUD-20)** đã xử lý dứt điểm cả 3 finding mức P1 từ báo cáo AUD-19 mà không làm thay đổi kiến trúc, endpoint UMS, payload, manifest hay trạng thái CSRF:
- **`AUD19-P1-01`:** Bổ sung business-layer concurrency guard (`createSaveGuard`) kết hợp khóa toàn bộ điều khiển thay đổi kế hoạch (`mapBar` selects, `onlyEmptyChk`, `noMsvChk`, `bBack`, `bCancel`, `vm.setLocked`) và chặn `rebuildPreview()` trong lúc đang lưu; khôi phục đầy đủ trạng thái UI trong `finally` kể cả khi xảy ra ngoại lệ giữa chừng.
- **`AUD19-P1-02`:** Nâng cấp `fetchWithTimeout` bao phủ trọn vòng cả **response headers** lẫn **đọc body stream (`res.text()`)** qua `Promise.race` + `AbortController`, phân tách rõ `timeout` với `network_error` và các nhóm lỗi HTTP/JSON/schema/business; thay toàn bộ 2 lời gọi `fetch()` thô trong `scanSingleClass` bằng `fetchWithTimeout`.
- **`AUD19-P1-03`:** Bổ sung `buildUmsDomModel` và nâng cấp `extractUmsFormRows` phân biệt rõ `dom_malformed`, `dom_duplicate_msv` với dòng khóa (`locked`) và hàng tiêu đề/phân cách không phải sinh viên; chặn ghi đè âm thầm `msvMap.set()` lúc khởi tạo DOM và áp dụng cùng bước xác thực DOM trực tiếp cho nhánh lưu 1 cột (`teaching_LuuDiemQTHT`).

Toàn bộ **`14/14` bài test** (bao gồm 12 tình huống hồi quy bắt buộc của AUD-20), **`npm run build`** (tái tạo bit-for-bit) và **`npm run verify`** đều **PASS**. Tuy nhiên, hai luồng ghi `CourseList` và `MiddleCourseMarkInput` **vẫn giữ nguyên phán quyết `NO-GO`** do `P0-04` (CSRF Contract) chưa được xác minh từ request gốc của UMS.

---

## 2. Baseline và phạm vi thay đổi

### Baseline trước khi sửa
- **Version:** `v2026.12.24.1630`
- **Test baseline:** `11/11 PASS` (`6/6` Preview + `5/5` Pha 0)
- **Bookmarklet baseline:** `64,130` ký tự (SHA-256 `2125665a5c91bf1a3014ed1aa838c7374ff178708aeab2501b23028238c1e757`)
- **Verify baseline:** `PASS`

### Danh sách file thay đổi trong AUD-20
| File | Loại thay đổi | Mô tả ngắn |
| :--- | :--- | :--- |
| `src/core/ums-grade-helper.js` | Chỉnh sửa có kiểm soát | Vá `AUD19-P1-01`, `AUD19-P1-02`, `AUD19-P1-03` (không sửa P2/P3, không đổi endpoint/CSRF/manifest/version) |
| `tests/p05-remediation.test.mjs` | Tạo mới | Bộ test hồi quy cho 12 kịch bản bắt buộc của AUD-20 bằng mock `fetch` và mock DOM fixture |
| `docs/audit/AUD-20-REPORT.md` | Tạo mới | Báo cáo thẩm định & kết quả Pha 0.5 |
| `dist/*` & `docs/latest.json` | Artifact sinh từ `npm run build` | Kết quả build kiểm định (`docs/latest.json` bị cập nhật tự động theo `AUD19-P2-03` chưa nằm trong phạm vi đợt này) |

---

## 3. AUD19-P1-01 — Save Workflow Concurrency

- **Nguyên nhân:** `bSave.onclick` trước đây chỉ đặt `bSave.disabled = true` sau bước kiểm tra đầu vào mà không có guard ở tầng nghiệp vụ, đồng thời các control `mapBar` (`select`), `onlyEmptyChk`, `noMsvChk`, `bBack`, `bCancel` vẫn mở tương tác trong lúc vòng lặp POST nhiều cột đang chạy. Nếu người dùng thao tác giữa chừng, `rebuildPreview()` chạy lại và ghi đè `currentPlan` / reset `saveSession`.
- **Giải pháp đã triển khai:**
  1. Tạo helper thuần `createSaveGuard()` (`isSaving()`, `tryEnter()`, `exit()`) độc lập với trạng thái DOM button.
  2. Chặn re-entrancy ngay đầu `bSave.onclick` bằng `if (!currentPlan || !saveGuard.tryEnter()) return;` và snapshot `plan = currentPlan`, `session = saveSession`.
  3. Bổ sung `setSaveControlsLocked(locked)` khóa đồng bộ `vm`, `onlyEmptyChk`, `noMsvChk`, toàn bộ `select` trong `mapBar`, `bBack`, `bCancel`; đồng thời đặt guard `if (saveGuard.isSaving()) return;` ở đầu `rebuildPreview()` và tất cả `onchange`/`onclick` liên quan.
  4. Bọc cả nhánh lưu 1 cột và nhánh lưu nhiều cột trong `try { ... } finally { saveGuard.exit(); setSaveControlsLocked(false); ... }` đảm bảo khóa không bị giải phóng sớm khi request đang chạy và luôn khôi phục UI kể cả khi xảy ra ngoại lệ.
  5. Giữ nguyên state machine `pending` / `running` / `succeeded` / `failed` / `unknown` và tuyệt đối không tự retry các cột ở trạng thái `unknown`.
- **Kiểm thử xác nhận:** `tests/p05-remediation.test.mjs` — các kịch bản `[1, 2, 3, 4, 12]` đều PASS.

---

## 4. AUD19-P1-02 — Fetch Timeout Toàn Vòng & `scanSingleClass`

- **Nguyên nhân:** `fetchWithTimeout` trước đây gọi `clearTimeout(timer)` ngay khi `fetch()` nhận response headers, để hở hoàn toàn thời gian đọc body stream (`res.text()`), gộp chung `timeout` với `network_error`, và `scanSingleClass` vẫn còn 2 lời gọi `fetch()` thô không có timeout.
- **Giải pháp đã triển khai:**
  1. Viết lại `fetchWithTimeout(url, opts = {}, timeoutMs = 20000, expectJson = null)` dùng `Promise.race` kết hợp `AbortController` bao trùm cả `await fetch(...)` lẫn `res.text()`, và gọi `classifyHttpResponse(res, text, expectJson)` trong cùng khối `try`. Timer chỉ được hủy trong `finally` sau khi toàn bộ vòng đời hoàn tất.
  2. Giữ nguyên cú pháp `await fetch(` bên trong IIFE async để tương thích 100% với `instrumentCoreForPreview` của Preview Studio (`preview/preview-logic.test.mjs` PASS).
  3. Phân tách rõ thuộc tính lỗi: `kind: "timeout"` (`isTimeout: true`, `isNetworkError: false`, `isNetworkOrTimeout: true`) so với `kind: "network_error"` (`isTimeout: false`, `isNetworkError: true`, `isNetworkOrTimeout: true`), kết hợp phân loại `http_4xx`, `http_5xx`, `json_parse_error`, `invalid_schema`, `business_error`, `session_expired` từ `classifyHttpResponse`.
  4. Thay cả 2 lời gọi `fetch()` thô trong `scanSingleClass` (`/giangvien/Course/Details/...` và `/giangvien/Teaching/MiddleCourseMark/...`) bằng `fetchWithTimeout(..., { credentials: "include" }, 20000, false)`. Giữ nguyên method, headers, payload và không thêm bất kỳ header/token CSRF nào.
  5. Giữ nguyên quy tắc an toàn: POST gặp `timeout` hoặc `network_error` sau khi gửi (`posted === true`) được đánh dấu `unknown` và không tự động gửi lại.
- **Kiểm thử xác nhận:** `tests/p05-remediation.test.mjs` — các kịch bản `[5, 6, 7]` đều PASS; kiểm tra tĩnh xác nhận toàn bộ core chỉ còn duy nhất 1 lời gọi `fetch(` nằm bên trong `fetchWithTimeout`.

---

## 5. AUD19-P1-03 — Duplicate MSSV trong DOM & Bảo vệ Nhánh 1 Cột

- **Nguyên nhân:** Khởi tạo DOM ban đầu ở `MiddleCourseMarkInput` duyệt `scoreInputs` và gọi `msvMap.set(r.msv, r)` mà không kiểm tra trùng khóa, dẫn tới ghi đè âm thầm nếu bảng UMS có 2 dòng trùng MSSV; nhánh lưu 1 cột (`teaching_LuuDiemQTHT`) cũng không chạy `extractUmsFormRows` trước khi điền điểm.
- **Giải pháp đã triển khai:**
  1. Nâng cấp `extractUmsFormRows(formEl, normMsvFn)` trả về mã phân loại tường minh: `code: "dom_malformed"` (thiếu form, lệch số lượng `sinhvien[]`/`diem[]`, thiếu/dư input trong `<tr>`, MSSV trống, input nằm ngoài `<tr>`), `code: "dom_duplicate_msv"` (liệt kê đầy đủ `duplicates` kèm vị trí hàng, không tự chọn dòng đầu/cuối hay tự gộp), và `code: "ok"` kèm cờ `locked` cho từng cặp hợp lệ.
  2. Các hàng tiêu đề/phân cách không có cặp input (`!svs.length && !ds.length`) được bỏ qua hợp lệ; các dòng sinh viên bị khóa (`disabled` hoặc `readOnly`) được giữ với `locked: true` và không bao giờ bị biến thành lỗi `dom_malformed`.
  3. Tạo `buildUmsDomModel(formEl, normMsvFn)` để dựng `rows` và `msvMap` với kiểm tra chống ghi đè `if (msvMap.has(p.msv))` ở tầng nạp trang `MiddleCourseMarkInput`; nếu lỗi, hiển thị thông báo rõ ràng và dừng ngay trước khi mở modal nhập điểm.
  4. Nhánh lưu 1 cột (`plan.isSingleCurCol`) thực hiện xác thực DOM trực tiếp qua `extractUmsFormRows(form, normMsvKey)` trước khi điền điểm và trước khi gọi `teaching_LuuDiemQTHT()`; nếu DOM lỗi hoặc trùng MSSV, hiển thị lỗi trong `errBox` và hủy lưu.
- **Kiểm thử xác nhận:** `tests/p05-remediation.test.mjs` — các kịch bản `[8, 9, 10, 11]` đều PASS.

---

## 6. Regression Test Matrix

| # | Kịch bản kiểm thử bắt buộc (AUD-20) | Test file | Kết quả |
| :--- | :--- | :--- | :--- |
| 1 | Bấm Save liên tục khi request đầu tiên đang chạy | `tests/p05-remediation.test.mjs` | **PASS** |
| 2 | Thay đổi mapping (`mapBar`) trong lúc đang lưu | `tests/p05-remediation.test.mjs` | **PASS** |
| 3 | Thay đổi `onlyEmptyChk` trong lúc đang lưu | `tests/p05-remediation.test.mjs` | **PASS** |
| 4 | Cột 1 thành công, cột 2 thất bại; retry không gửi lại cột 1 | `tests/p05-remediation.test.mjs` | **PASS** |
| 5 | POST timeout khi chờ response headers | `tests/p05-remediation.test.mjs` | **PASS** |
| 6 | Response headers đã nhận nhưng body stream (`res.text()`) bị treo | `tests/p05-remediation.test.mjs` | **PASS** |
| 7 | `scanSingleClass` không còn `fetch()` thô và có timeout + phân loại lỗi | `tests/p05-remediation.test.mjs` | **PASS** |
| 8 | Bảng UMS có hai dòng cùng MSSV (chặn ghi đè `msvMap`) | `tests/p05-remediation.test.mjs` | **PASS** |
| 9 | Nhánh lưu một cột (`teaching_LuuDiemQTHT`) gặp MSSV trùng trong DOM | `tests/p05-remediation.test.mjs` | **PASS** |
| 10 | DOM có input thiếu, dư cặp trong `<tr>`, hoặc nằm ngoài `<tr>` | `tests/p05-remediation.test.mjs` | **PASS** |
| 11 | Dòng hợp lệ bị khóa (`disabled`/`readOnly`) và hàng tiêu đề/phân cách | `tests/p05-remediation.test.mjs` | **PASS** |
| 12 | Ngoại lệ giữa workflow vẫn khôi phục UI và nhả khóa trong `finally` | `tests/p05-remediation.test.mjs` | **PASS** |
| — | Bộ test Pha 0 (`AUD-12`..`AUD-18`) | `tests/p0-remediation.test.mjs` (`5/5`) | **PASS** |
| — | Bộ test Preview Studio (`computeDesktopPreviewScale`, `instrumentCoreForPreview`, ...) | `preview/preview-logic.test.mjs` (`6/6`) | **PASS** |

**Tổng kết test:** Trước sửa `11/11 PASS` -> Sau sửa **`14/14 PASS`** (`0` fail, `0` skipped).

---

## 7. Build / Verify / Bundle Metrics

| Chỉ số kiểm định | Trước Pha 0.5 | Sau Pha 0.5 | Trạng thái |
| :--- | :--- | :--- | :--- |
| Bookmarklet length (`dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js`) | `64,130` ký tự | **`65,375` ký tự** (dư `161` ký tự dưới trần `65,536`) | **PASS** (`ascii_only=true` giữ nguyên) |
| Bookmarklet SHA-256 (Build #1 == Build #2) | `2125665a...c1e757` | **`e190a57782d4ff2a951cdc7be74ec2ba432f6576721b5f4aefc6f41bcbb6bf82`** | **REPRODUCIBLE (YES)** |
| Chrome Extension ZIP (`dist/TdyTools-UMS-Grade-Helper-v2026.12.24.1630.zip`) | — | `57,973` bytes (`content.js`: `129,748` ký tự) | **PASS** |
| `npm run verify` (4 bộ audit: MV3, Bookmarklet, Security, Privacy) | `PASS` | **`PASS`** (`0 %XX`, `0` non-ASCII, `0` leaks) | **PASS** |
| Raw `fetch(` ngoài `fetchWithTimeout` | `2` (trong `scanSingleClass`) | **`0`** (`1` duy nhất bên trong `fetchWithTimeout`) | **PASS** |
| AST flags (`__TDY_ENABLE_*`) | Bookmarklet bỏ MarkView/handler DeptSync; Ext giữ đủ | **Không đổi — Ext & Preview giữ đủ, 0 flag sót** | **PASS** |
| `drop_console=true` | `0` `console.*` trong Bookmarklet, `1` trong core | **`0` trong Bookmarklet, `1` trong core (`L2754`)** | **PASS** |

*Lưu ý về khoảng trống kích thước Bookmarklet:* Hiện còn `161` ký tự dưới trần `65,536` do chưa dọn dead DOM `syncBar` (`AUD19-P2-01` để dành cho AUD-21 theo đúng phạm vi). Khi xử lý `AUD19-P2-01` ở AUD-21, Bookmarklet sẽ giảm ngay khoảng `1,500–1,800` ký tự về mức `~63,600–63,900` ký tự.

---

## 8. Security và Data Integrity Review

- **Invariant bảo toàn 100%:** Không thay đổi endpoint UMS, không thay đổi method/payload/headers, không tự thêm CSRF token suy đoán, không sửa manifest permissions, không sửa schema lưu trữ, không sửa version, không gửi request tới UMS production.
- **CSRF (`P0-04`):** Tiếp tục giữ nguyên trạng thái **`NOT VERIFIED`** trong `docs/audit/CSRF-CONTRACT.md`.
- **Idempotency & Safe Failure:** Request POST gặp timeout (cả ở pha header lẫn pha đọc body `res.text()`) hoặc lỗi mạng đều chuyển sang trạng thái `unknown`, chặn tự động gửi lại và yêu cầu đối chiếu trực tiếp trên UMS.
- **Privacy:** `npm run verify` xác nhận `0` rò rỉ dữ liệu cá nhân/MSSV thật trong mã nguồn và test.

---

## 9. Những finding chưa xử lý (chuyển sang P0-04 & AUD-21)

| ID | Mức độ | Trạng thái | Ghi chú |
| :--- | :--- | :--- | :--- |
| **`P0-04`** | **P0 (Blocker)** | **`NOT VERIFIED`** | Chờ bằng chứng DevTools Network từ request gốc của UMS cho `CourseList` và `MiddleCourseMarkInput`. |
| `AUD19-P2-01` | P2 | Chưa xử lý (để AUD-21) | Còn sót DOM `syncBar` trong Bookmarklet (`~1.5–1.8 KB` mã chết). |
| `AUD19-P2-02` | P2 | Chưa xử lý (để AUD-21) | Chuẩn hóa `fingerprint` bằng `JSON.stringify` và đưa `let saveSession = null` lên đầu scope. |
| `AUD19-P2-03` | P2 | Chưa xử lý (để AUD-21) | Tách ghi đè `docs/latest.json` khỏi dev `npm run build`. |
| `AUD19-P3-01` | P3 | Chưa xử lý (để AUD-21) | Sửa shorthand `font:700 13.5px/1.3 inherit` tại `dzTitle` và `pTitle`. |
| E2E thật trên trình duyệt | Coverage gap | Chưa thực hiện | Hiện mới xác minh bằng unit/mock harness; cần chạy kiểm thử tích hợp trên môi trường an toàn sau khi xong `P0-04` và `AUD-21`. |

---

## 10. Release Gate Decision

| Gate | Phán quyết | Lý do |
| :--- | :--- | :--- |
| **Pha 0.5 Technical Remediation** | **PASS** | Cả 3 finding `AUD19-P1-01..03` đã được vá đúng phạm vi; `14/14` test PASS, build tái tạo bit-for-bit, `npm run verify` PASS. |
| **CourseList Write** | **NO-GO** | `P0-04` (CSRF Contract) vẫn `NOT VERIFIED`; chưa có bằng chứng request gốc từ UMS. |
| **MiddleCourseMarkInput Write** | **NO-GO** | `P0-04` (CSRF Contract) vẫn `NOT VERIFIED`; chưa kiểm thử tích hợp trên môi trường an toàn sau khi chốt CSRF. |
| **Bookmarklet LTS** | **CONDITIONAL GO (chưa đóng băng)** | Đã sạch P1 nhưng vẫn bị chặn bởi `P0-04` (CSRF) và cần hoàn tất AUD-21 (đặc biệt dọn `AUD19-P2-01` để nới headroom trên `161` ký tự hiện tại) trước khi đóng băng. |
| **Extension v2.0** | **CONDITIONAL GO (chỉ UI / read-only)** | Có thể triển khai thiết kế Side Panel và module đọc/parse; tầng write adapter bắt buộc chờ chốt `P0-04`. |
