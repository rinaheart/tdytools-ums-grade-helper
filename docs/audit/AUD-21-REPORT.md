# AUD-21 — Contract Alignment & Final Pre-LTS Cleanup Report

**Dự án:** `rinaheart/tdytools-ums-grade-helper` (TdyTools - UMS Grade Helper)  
**Baseline:** `v2026.12.24.1630` (giữ nguyên version, không tạo tag/release)  
**Ngày hoàn tất:** 2026-12-25 (UTC+7)  
**Phạm vi:** Sửa có kiểm soát `AUD20-P0-01`, `AUD19-P2-01`, `AUD19-P2-02`, `AUD19-P2-03`, `AUD19-P3-01` và cập nhật phân tách trạng thái xác minh trong `docs/audit/CSRF-CONTRACT.md`.

---

## 1. Executive Summary

Đợt **AUD-21** đã đồng bộ chính xác contract serialization của luồng lưu nhiều cột `MiddleCourseMarkInput` với cấu trúc DOM và hàm JS gốc của UMS (`AUD20-P0-01`), loại bỏ token giả `preview-demo-token` khỏi Preview Studio, đồng thời xử lý dứt điểm toàn bộ 3 finding P2 và 1 finding P3 còn lại từ AUD-19 (`AUD19-P2-01..03`, `AUD19-P3-01`).

- Toàn bộ **`18/18` bài test** (Preview + AUD-19/Pha 0 + AUD-20/Pha 0.5 + AUD-21) **PASS**.
- `npm run build` tái tạo **bit-for-bit** (SHA-256 `3cd21c15c83de3397a3662a972a1b9a21c6515dd33acccca93f5228b5fddb2f5`) và **không ghi đè `docs/latest.json`**.
- Kích thước Bookmarklet giảm ròng **`694` ký tự** (từ `65,375` xuống **`64,681` ký tự**, còn dư **`855` ký tự** dưới trần `65,536`, giữ nguyên `ascii_only=true`).
- `npm run verify` **PASS** toàn bộ 4 nhóm audit (MV3, Bookmarklet, Security, Privacy).
- Trạng thái CSRF trong `docs/audit/CSRF-CONTRACT.md` được tách rõ thành **`SOURCE + DOM VERIFIED`** và **`LIVE REQUEST NOT VERIFIED`** — hai luồng ghi thực tế vẫn **chưa** được tự nâng lên `GO` khi chưa có bằng chứng kiểm tra wire Network và global AJAX hooks (`$.ajaxSetup` / `$.ajaxPrefilter` / `ajaxSend`).

---

## 2. Baseline và phạm vi thay đổi

### Baseline trước AUD-21
- **Version:** `v2026.12.24.1630`
- **Test baseline:** `14/14 PASS`
- **Bookmarklet baseline:** `65,375` ký tự (SHA-256 `e190a57782d4ff2a951cdc7be74ec2ba432f6576721b5f4aefc6f41bcbb6bf82`)
- **`docs/latest.json` SHA-256 baseline:** `2dee2f26123983494e16e6b87c76cf972978f9208d423652b8ad761f9c9df7e9`

### Danh sách file thay đổi trong AUD-21
| File | Thay đổi | Mục đích |
| :--- | :--- | :--- |
| `src/core/ums-grade-helper.js` | Chỉnh sửa có kiểm soát | Vá `AUD20-P0-01`, `AUD19-P2-01`, `AUD19-P2-02`, `AUD19-P3-01` |
| `preview/mock-ums.js` | Chỉnh sửa có kiểm soát | Xóa `preview-demo-token` giả khỏi `#formDiemQTHT` (`AUD20-P0-01`) |
| `scripts/build.mjs` | Chỉnh sửa có kiểm soát | Chỉ ghi `docs/latest.json` khi có cờ `--sync-latest` (`AUD19-P2-03`) |
| `package.json` | Chỉnh sửa script `release` | Chuyển `release` sang `node scripts/build.mjs --sync-latest && npm run verify` (giữ nguyên `version`) |
| `docs/audit/CSRF-CONTRACT.md` | Cập nhật tài liệu | Ghi rõ `SOURCE + DOM VERIFIED` và `LIVE REQUEST NOT VERIFIED`, nêu giới hạn global AJAX hooks |
| `tests/p21-remediation.test.mjs` | Tạo mới | Bộ test hồi quy đầy đủ cho toàn bộ finding AUD-21 |
| `docs/audit/AUD-21-REPORT.md` | Tạo mới | Báo cáo kiểm định & phán quyết cổng phát hành AUD-21 |

---

## 3. AUD20-P0-01 — Contract Alignment (`MiddleCourseMarkInput` & Preview)

- **Nguyên nhân:** Luồng lưu nhiều cột trước đây bắt buộc tìm `input[name="__RequestVerificationToken"]` bên trong `#formDiemQTHT` và ném lỗi khi không tìm thấy. Kiểm tra trực tiếp DOM & JS gốc trên UMS (`teaching_LuuDiemQTHT`) xác nhận `#formDiemQTHT` có `0` thẻ `__RequestVerificationToken` (thẻ duy nhất trên trang thuộc về `<form id="formThietLapHocKy">`), trong khi `preview/mock-ums.js` tự chèn token giả `preview-demo-token` làm che khuất lỗi.
- **Giải pháp:**
  1. Tạo helper thuần `buildMarkInputPayload(formEl, lopHP, colCode, assign, onlyEmpty, normMsvFn, isEmptyFn)` chỉ tìm `input[name="__RequestVerificationToken"]` **bên trong chính `formEl`** (`#formDiemQTHT`).
  2. Nếu có token hợp lệ bên trong `#formDiemQTHT`, serialize và append như bình thường; nếu không có, **không** chặn lưu, **không** tự tạo field rỗng, và **tuyệt đối không** truy vấn toàn `document`/`doc` để lấy nhầm token từ `#formThietLapHocKy` hay `#formNopDiemQTHT`.
  3. Giữ nguyên thứ tự và quan hệ cặp `sinhvien[]`, `diem[]`, `lophocphan`, `cotdiem` khớp hành vi `$("#formDiemQTHT").serializeArray()`.
  4. Xóa `<input type="hidden" name="__RequestVerificationToken" value="preview-demo-token" />` khỏi `preview/mock-ums.js:175`.
  5. Không thay đổi `CourseList` (`SaveMiddleCoureMarkConfig`).
- **Bằng chứng kiểm định:** `tests/p21-remediation.test.mjs` (`AUD20-P0-01`) PASS cả 5 nhóm: form không token, form có token nội bộ, không đọc token toàn document, `preview/mock-ums.js` sạch token giả, và `Code !== 1` vẫn phân loại `business_error`.

---

## 4. AUD19-P2-01 — Loại bỏ Dead DOM `syncBar` khỏi Bookmarklet

- **Nguyên nhân:** Ở Pha 0, chỉ khối gán sự kiện `.onclick` của `Dept Sync` được bọc trong `if (__TDY_ENABLE_DEPT_SYNC__)`, còn toàn bộ phần dựng cây DOM `syncBar` (`toolbarTop`, `filterPills`, `bExpAll`, `bExpTsv`, `bExpZalo`, `bImpToggle`, `syncMsg`, `impBox`, `impTa`, `bImpApply`, `bImpCancel`) vẫn nằm ngoài khối điều kiện và chỉ bị ẩn bằng `display = "none"`.
- **Giải pháp:**
  1. Bọc toàn bộ phần khởi tạo DOM `syncBar`, cập nhật nhãn `pillAll`/`pillUnset`/`pillSet` trong `syncAllStates()`, và câu lệnh chèn `syncBar` vào `m.body` trong `if (__TDY_ENABLE_DEPT_SYNC__)`.
  2. Giữ nguyên hàm dùng chung `copyToClipboard` (còn được nút `bCopyLog` sử dụng ở `L1517`); khi `__TDY_ENABLE_DEPT_SYNC__` tắt, `showSyncMsg` fallback sạch về `appendLog(txt)`.
- **Bằng chứng kiểm định trên artifact thực tế:**
  - **Bookmarklet (`dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js`):** Không còn `Copy Excel`, `Copy Zalo`, `Dán quy định chung`, `Điền theo Mã môn`, `Quy định hệ số QTHT`; kích thước giảm ròng **`694` ký tự** (từ `65,375` -> **`64,681` ký tự**, dù đã thêm 2 helper `buildSavePlanFingerprint` và `buildMarkInputPayload` trong cùng đợt).
  - **Chrome Extension (`dist/extension/content.js`):** Giữ nguyên đầy đủ Department Sync và Mark View.
  - **Preview Studio (`instrumentCoreForPreview`):** Giữ nguyên đầy đủ Department Sync và Mark View.

---

## 5. AUD19-P2-02 — Chuẩn hóa `fingerprint` và Vòng đời `saveSession`

- **Nguyên nhân:** `fingerprint` cũ nối chuỗi thô bằng `,` và `|` và thiếu `SEM_LABEL`, `st.hasMsv`, `startRowIdx`, `st.colMapping` và `srcIdx`; biến `let saveSession = null` khai báo sau closure `rebuildPreview`.
- **Giải pháp:**
  1. Tạo `buildSavePlanFingerprint` dùng cấu trúc canonical sắp xếp ổn định theo MSSV và serialize bằng `JSON.stringify`, bao phủ đầy đủ `semLabel`, `lopHP`, `hasMsv`, `startRowIdx`, `onlyEmpty`, `colMapping`, `activeCols` (`colCode` + `srcIdx`) và bảng điểm đã chuẩn hóa. Tuyệt đối không đưa token/cookie/session ID vào fingerprint.
  2. Đưa `let saveSession = null;` lên ngay cạnh `let currentPlan = null;` trước `rebuildPreview`.
  3. Chỉ tạo/thay thế `saveSession` khi kế hoạch hợp lệ (`!errors.length && changedCols.length > 0`) và `!saveGuard.isSaving()`; khi có lỗi thì đặt `currentPlan = null`.
  4. Bảo toàn cơ chế khóa của `AUD19-P1-01`, không retry `unknown` và bỏ qua cột đã `succeeded`.
- **Bằng chứng kiểm định:** `tests/p21-remediation.test.mjs` (`AUD19-P2-02`) xác nhận fingerprint là JSON hợp lệ, bất biến khi đổi thứ tự Map đầu vào, thay đổi nhạy cảm với từng trường ảnh hưởng kế hoạch, và `saveSession` khai báo trước `rebuildPreview`.

---

## 6. AUD19-P2-03 — Tách cập nhật `docs/latest.json` khỏi Dev Build

- **Nguyên nhân:** `scripts/build.mjs` luôn ghi đè `docs/latest.json` trong mọi lần chạy `npm run build`.
- **Giải pháp:**
  1. Trong `scripts/build.mjs`, chỉ ghi `docs/latest.json` khi truyền cờ tường minh `--sync-latest`.
  2. Cập nhật script `"release"` trong `package.json` thành `node scripts/build.mjs --sync-latest && npm run verify`.
- **Bằng chứng kiểm định:** Hash SHA-256 của `docs/latest.json` trước và sau khi chạy `npm run build` giữ nguyên tuyệt đối (`2dee2f26123983494e16e6b87c76cf972978f9208d423652b8ad761f9c9df7e9`).

---

## 7. AUD19-P3-01 — Sửa CSS `font` Shorthand trên `dzTitle` và `pTitle`

- **Nguyên nhân:** `font:700 13.5px/1.3 inherit` không hợp lệ theo cú pháp CSS shorthand `font`.
- **Giải pháp:** Đổi cả `dzTitle` và `pTitle` sang khai báo tường minh `font:inherit;font-weight:700;font-size:13.5px;line-height:1.3;color:#0f172a`.
- **Bằng chứng kiểm định:** `tests/p21-remediation.test.mjs` (`AUD19-P3-01`) PASS.

---

## 8. Regression Test Matrix

| Suite | Số bài test | Nội dung phủ | Kết quả |
| :--- | :---: | :--- | :---: |
| `preview/preview-logic.test.mjs` | `6/6` | Scale desktop/mobile, CSS tokens, route mapping, `instrumentCoreForPreview` | **PASS** |
| `tests/p0-remediation.test.mjs` | `5/5` | Duplicate MSSV nguồn, `extractUmsFormRows`, `classifyHttpResponse`, `createMultiColSaveSession`, CSRF doc & version sync | **PASS** |
| `tests/p05-remediation.test.mjs` | `3/3` (12 kịch bản) | Concurrency guard, UI lock, `finally` recovery, timeout header/body stream, `scanSingleClass` 0 raw fetch, DOM duplicate MSSV & single-col guard | **PASS** |
| `tests/p21-remediation.test.mjs` | `4/4` | `AUD20-P0-01` token absent/present/isolation + Preview sạch token giả; `AUD19-P2-02` canonical JSON fingerprint + hoist; `AUD19-P3-01` CSS font; `AUD19-P2-01` & `P2-03` artifact isolation + `docs/latest.json` bất biến | **PASS** |
| **Tổng cộng** | **`18/18`** | **Toàn bộ chuỗi hồi quy AUD-19 -> AUD-20 -> AUD-21** | **PASS** |

---

## 9. Build / Verify / Artifact Metrics

| Chỉ số | Trước AUD-21 | Sau AUD-21 | Ghi chú |
| :--- | :--- | :--- | :--- |
| Bookmarklet size (`dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js`) | `65,375` ký tự | **`64,681` ký tự** | Giảm ròng **`694` ký tự**; dư **`855` ký tự** dưới trần `65,536`; giữ `ascii_only=true` |
| Bookmarklet SHA-256 (Build #1 == Build #2) | `e190a577...bb6bf82` | **`3cd21c15c83de3397a3662a972a1b9a21c6515dd33acccca93f5228b5fddb2f5`** | **REPRODUCIBLE (YES)** |
| Extension ZIP (`dist/TdyTools-UMS-Grade-Helper-v2026.12.24.1630.zip`) | `57,973` bytes | `58,512` bytes (`content.js`: `131,112` bytes) | Giữ nguyên đủ tính năng |
| `docs/latest.json` khi chạy `npm run build` | Bị ghi đè | **Không thay đổi** (`2dee2f26...9df7e9`) | Chỉ cập nhật khi có `--sync-latest` |
| `npm run verify` | `PASS` | **`PASS`** (4/4 audit) | `0 %XX`, `0` non-ASCII, `0` privacy leaks |
| `drop_console=true` & AST flags | Sạch | **`0` `console.*` trong Bookmarklet, `0` flag sót** | `syncBar` bị loại sạch ở Bookmarklet, giữ nguyên ở Ext & Preview |

---

## 10. Security và Data Integrity Review

- **Bảo toàn invariant:** Không gửi POST lên UMS production, không thay đổi endpoint/method/headers/manifest/version/schema, không dùng dữ liệu sinh viên thật trong fixture/test, không đưa token/cookie/session ID vào log hay fingerprint.
- **Số lần xuất hiện `__RequestVerificationToken` trong core:** giữ đúng `2` lần (chỉ đọc bên trong `#formDiemQTHT` và chỉ append khi thực sự tồn tại bên trong form đó), không can thiệp vào `SaveMiddleCoureMarkConfig`.
- **Phân tách trung thực về CSRF (`docs/audit/CSRF-CONTRACT.md`):** ghi rõ `SOURCE + DOM VERIFIED` và `LIVE REQUEST NOT VERIFIED`.

---

## 11. Những vấn đề còn tồn tại

1. **`P0-04` Live Wire Request (`LIVE REQUEST NOT VERIFIED`):** Chưa có bằng chứng bắt gói tin Network thực tế khi bấm Lưu gốc trên UMS và chưa rà soát hết toàn bộ script ngoài xem có `$.ajaxSetup` / `$.ajaxPrefilter` / `ajaxSend` gắn header toàn cục hay không.
2. **Hai vị trí `font:700 13px/1.3 inherit` phụ ngoài phạm vi AUD-21:** `titleEl` (`CourseList` card) và `mapTitle` (`MiddleCourseMarkInput` mapBar) vẫn còn cú pháp cũ (mức P3 rất nhỏ, có thể xử lý khi mở đợt polish UI hoặc Extension v2.0).
3. **Kiểm thử tích hợp trên môi trường an toàn:** Cần chạy 1 vòng smoke test thực tế trên 1 lớp thử nghiệm hợp lệ sau khi đối chiếu xong Network wire.

---

## 12. Release Gate Decision

| Gate | Phán quyết | Lý do |
| :--- | :--- | :--- |
| **AUD-21 Technical Remediation** | **PASS** | Toàn bộ 5 finding trong phạm vi (`AUD20-P0-01`, `AUD19-P2-01..03`, `AUD19-P3-01`) đã sửa, `18/18` test PASS, build tái tạo bit-for-bit, `npm run verify` PASS. |
| **P0-04 Source + DOM Contract** | **VERIFIED** | Có bằng chứng trực tiếp từ DOM và hàm JS gốc (`teaching_GhiCauHinhDiemQTHT`, `teaching_LuuDiemQTHT`, `#formThietLapHocKy`). |
| **P0-04 Live Request (Wire)** | **NOT VERIFIED** | Chưa có bản chụp Network thực tế của request POST và chưa rà soát hết global AJAX hooks (`$.ajaxSetup`/`$.ajaxPrefilter`). |
| **CourseList Write** | **CONDITIONAL / NO-GO (chờ wire)** | Không tự nâng `GO` chỉ dựa trên source/DOM; cần xác nhận live wire request. |
| **MiddleCourseMarkInput Write** | **CONDITIONAL / NO-GO (chờ wire)** | Đã vá `AUD20-P0-01`, nhưng không tự nâng `GO` cho đến khi xác nhận live wire request & smoke test an toàn. |
| **Bookmarklet LTS** | **CONDITIONAL GO (chưa đóng băng)** | Đã sạch P0/P1/P2 kỹ thuật và nới headroom lên `855` ký tự (`64,681` / `65,536`), nhưng chưa đóng băng trước khi chốt `P0-04 Live Request`. |
| **Extension v2.0 Read-only/UI** | **GO** | Có thể triển khai độc lập thiết kế Side Panel và các module đọc/parse. |
| **Extension v2.0 Write Adapter** | **NO-GO (chờ wire & gate)** | Chờ hoàn tất `P0-04 Live Request` và cổng kiểm soát ghi dữ liệu. |
