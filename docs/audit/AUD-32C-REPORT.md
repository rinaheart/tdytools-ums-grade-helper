# AUD-32C — Legacy Bookmarklet Runtime & Release Closeout Audit Report

- **Repository:** `rinaheart/tdytools-ums-grade-helper` (`main`)
- **Baseline Commit:** `94ebcf45599ea593bcf6b640af5c1c9c22502e46` (`v2026.12.27.0554`)
- **Comparison Base (UI/Scope Drift):** `706399e3748c14f4914adaf5f110583c70025069` → `94ebcf45599ea593bcf6b640af5c1c9c22502e46`
- **Baseline CI Reference:** GitHub Actions CI Run #9 — `52055113078` (`SUCCESS`)
- **Audit Scope:** Legacy Bookmarklet AST compressor hardening & tests (`AUD-32C.1`), real Chromium runtime/CSP/Trusted Types verification (`AUD-32C.2`), UI & scope drift audit (`AUD-32C.3`), request contract regression audit (`AUD-32C.4`), documentation & version closeout (`AUD-32C.5`), and full reproducible verification (`AUD-32C.6`).
- **Workspace Git Notice:** Container môi trường kiểm định không chứa thư mục `.git`; mọi đối chiếu baseline được xác thực trực tiếp bằng SHA-256 byte-for-byte khớp hoàn toàn với baseline `94ebcf4` / CI Run #9 (`0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` cho Bookmarklet và `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` cho Extension ZIP). Không commit, push, tag, tạo Release hay gửi POST tới UMS production.

---

## 1. Bảng Đánh Giá Tổng Hợp (AUD-32C.1 – AUD-32C.6 & Release Gates)

| Hạng mục / Cổng phát hành | Trạng thái | Bằng chứng & Ghi chú |
| --- | --- | --- |
| **AUD-32C.1** — Audit `scripts/bookmarklet-compress.mjs` & `tests/p32-bookmarklet-compressor.test.mjs` | **PASS** | 10/10 nhóm biên compressor đạt chuẩn; đối chiếu AST + thực thi trước/sau nén; lấp đầy toàn bộ trần 174 mục (`~X` 0..86 & `^X` 87..173); 0 bug tìm thấy trong compressor |
| **AUD-32C.2a** — Chromium E2E `0554` Bookmarklet qua `javascript:` URI dưới CSP **không có `'unsafe-eval'`** | **PASS** | Chạy thật bản `docs/NhapDiem_v2026.12.27.0554_Bookmarklet.js` (`64,834` chars) trên `HeadlessChrome/155`; `0` `pageerror`, `0` `console.error`, `0` `securitypolicyviolation`, `0` `__TDY_` placeholder |
| **AUD-32C.2b** — Chromium CSP cực chặt không có `'unsafe-inline'` (`script-src 'self'`) | **PASS (Verified Block)** | Đã phân loại chính xác: trình duyệt chặn ngay bước **bootstrap `javascript:` URI** theo `script-src 'self'` (không liên quan `'unsafe-eval'` hay lỗi JS). Extension MV3 không bị ảnh hưởng |
| **AUD-32C.2c** — Chromium **Trusted Types** (`require-trusted-types-for 'script'`) | **PARTIAL** | Phân tách rõ: (1) Bootstrap `javascript:` bị chặn bởi `TrustedScript`; (2) Lớp render DOM UI (`OTHER PAGES`) có **`0` vi phạm** (`createElement`/`textContent`/`createElementNS`); (3) Quét HTML/XML (`CourseList`, `MiddleCourseMarkInput`, XLSX) kích hoạt `TrustedHTML` trên `DOMParser.parseFromString` khi trang bật Trusted Types không có default policy |
| **AUD-32C.3** — UI Regression & Scope Drift (`706399e` → `94ebcf4`) | **PASS** | `qs`/`qsa` nằm phạm vi dùng chung trước `mkSemesterSwitcher()`; `ReferenceError: qs is not defined` đã khắc phục triệt để trên cả `CourseList` & `OTHER PAGES`; `.tdy-b-ok` & `.tdy-b-warn` có đầy đủ trong `THEME_CSS`; 0 selector bị xóa; desktop (1440×900) & mobile (390×844) không tràn khung |
| **AUD-32C.4** — Request Contract Regression (`getUms` / `postUms` trên cả 2 endpoint ghi) | **PASS** | 5/5 test mock-fetch tổng hợp trong `tests/p32-request-ui-contract.test.mjs` PASS: giữ nguyên URL, method, `credentials: "include"`, headers, body, timeout 20s + `AbortController`, phân loại `classifyHttpResponse`, `0` auto-retry POST, chuyển `unknown` khi lỗi mạng/timeout |
| **AUD-32C.5** — Documentation, Version & Artifact Consistency | **PASS** | Đồng bộ `CHANGELOG.md` (thêm `0554`, giữ nguyên lịch sử `0915`), bổ sung Mục 13 Addendum vào `docs/audit/AUD-31-REPORT.md`, lập `docs/audit/AUD-32C-REPORT.md`; `version.json`, `docs/latest.json`, `README.md`, `CWS_SUBMISSION_GUIDE.md` khớp `v2026.12.27.0554` |
| **AUD-32C.6** — Full Build, Verify, Parity, Lockfile & Security Checks | **PASS** | `npm ci` (SHA-256 `package-lock.json` bất biến), `npm audit --omit=dev` (0 vulns), `npm test` (`78/78 PASS`), `npm run build`, `npm run verify`, Build #1/#2 byte-for-byte parity, MV3 permissions `["activeTab","scripting"]` |
| `P0-04 Source + DOM` | **VERIFIED** | Theo `docs/audit/CSRF-CONTRACT.md` (kiểm tra chỉ đọc DOM & JS gốc trên UMS ngày 2026-12-25; chỉ áp dụng phạm vi source/DOM inventory) |
| `P0-04 Global AJAX Hooks — Source/DOM inventory` | **VERIFIED** | Theo `docs/audit/CSRF-CONTRACT.md` Mục 5 (rà soát 5/5 `<script src>` + inline `<script>` ngày 2026-12-26; 0 global CSRF hook; đính chính từ bản nháp AUD-32C ban đầu ở Mục 8) |
| `P0-04 Live POST Write — Wire Capture` | **NOT VERIFIED** | Không gửi POST ghi dữ liệu lên UMS production |
| `CourseList Write` | **NO-GO** | Giữ nguyên cho tới khi có wire capture thực tế |
| `MiddleCourseMarkInput Write` | **NO-GO** | Giữ nguyên cho tới khi có wire capture thực tế |
| `Bookmarklet LTS` | **NO-GO** | Giữ nguyên (headroom còn `702` chars dưới trần 64 KB; bị giới hạn bởi `script-src 'self'` & Trusted Types nếu UMS siết CSP) |
| `Extension v2.0 Write Adapter` | **NO-GO** | Giữ nguyên (ngoài phạm vi AUD-32C) |

---

## 2. AUD-32C.1 — Audit Bộ Nén Bookmarklet (`scripts/bookmarklet-compress.mjs`)

Đã rà soát toàn bộ `scripts/bookmarklet-compress.mjs` (344 dòng) và xác nhận không có lỗi logic/biên dịch nào cần vá ở mã nguồn:

- **Parser AST chuẩn ECMAScript 2024:** dùng Acorn giải trực tiếp từ dependency đã ghim (`terser`), tránh hoàn toàn lỗi heuristic regex khi phân biệt regex literal và phép chia `/`.
- **Chuẩn hóa chuỗi an toàn (ES2019+):** `canonicalizeStringBody()` dùng `JSON.stringify(value).slice(1, -1)` kết hợp `toAsciiEsc()`, bảo toàn chính xác BMP, tiếng Việt NFC/NFD, cặp surrogate (emoji/supplementary), lone surrogates (`\uD800`–`\uDFFF`), dấu ngoặc, backslash và ký tự điều khiển.
- **Tách token nguyên tử (`CANONICAL_ATOM_RX`):** không bao giờ cắt ngang chuỗi escape `\uXXXX` hay `\"`/`\\`.
- **Chống xung đột delimiter `~`/`^`:** loại cả chuỗi chứa `~`/`^` ở raw lẫn ở giá trị đã giải mã (`\u007e`, `\x7e`, `\u{7e}`, `\u005e`, `\x5e`, `\u{5e}`), và kiểm chứng tách lại `decodeCanonicalBody(joinedDict).split("~")`.
- **An toàn với replacer `$&`/`$$`/`$1`:** hàm giải nén runtime dùng callback arrow `(_,p,c)=>__TDY_D[...]`, miễn nhiễm hoàn toàn với chuỗi thay thế đặc biệt của `String.prototype.replace`.
- **Giới hạn từ điển & điểm chèn:** tối đa `MAX_DICT_WORDS = 174` (`CODES.length = 87`, `~X` cho `0..86` và `^X` cho `87..173`); từ chối xung đột định danh `__TDY_D`/`__TDY_S`, từ chối nguồn có `> 1` top-level async arrow block (`Ambiguous Bookmarklet entry point`), giữ nguyên mã khi không có điểm chèn hợp lệ, và không biến đổi non-computed object/class keys hay directive prologues (`"use strict"`).

### Bộ kiểm thử mới `tests/p32-bookmarklet-compressor.test.mjs` (10/10 PASS)
1. Unicode BMP, tiếng Việt NFC/NFD, supplementary surrogate pairs (`🎯`, `𠀀`) và lone surrogates (`\uD800`, `\uDC00`, `\uDFFF`).
2. Dấu ngoặc `"`/`'`, backslash `\\`, control chars (`\0\b\f\n\r\t\v\x01\x1f`), `\u2028`/`\u2029` và replacer traps (`$&`, `$$`, `` $` ``, `$'`, `$1`, `$99`).
3. Escape `\uXXXX`/`\xXX`/`\u{...}` cho delimiter (`~`/`^`) và chuỗi chứa raw `~`/`^`.
4. Regex literal vs phép chia (`/`, `/=`) trong `return /.../`, arrow `=> /.../`, `if (...) /.../` và chuỗi chia liên tiếp.
5. Template literal, nội suy lồng nhau `${`...`}`, tagged template và comment `//`, `/* ... */`.
6. Non-computed object/class keys (kể cả có comment trước `:`), computed keys và directive prologues `"use strict"`.
7. Lấp đầy trọn vẹn trần **174 mục** (`182` token phân biệt lặp lại → xác nhận `dictEntries.length === 174`, xuất hiện cả `~X` và `^X`, phần dư không tràn mã và đầu ra runtime khớp 100%).
8. Xung đột định danh `__TDY_D`/`__TDY_S` ném lỗi; nguồn không có điểm chèn hợp lệ (sync IIFE, `void`-wrapped IIFE, plain script) giữ nguyên.
9. Nguồn sai cú pháp (`SyntaxError`) và nguồn mơ hồ (`2` async arrow IIFE cùng cấp) bị từ chối rõ ràng.
10. So sánh đầu ra thực thi độc lập trước/sau nén trên fixture đa tính năng + kiểm tra toàn bộ bất biến tĩnh trên tệp build thật `docs/NhapDiem_v2026.12.27.0554_Bookmarklet.js`.

---

## 3. AUD-32C.2 — Xác Minh Thực Thi Thực Tế Trên Headless Chromium (`0554` Bookmarklet)

- **Môi trường:** `HeadlessChrome/155` qua `playwright-cli` (`--browser=chromium`).
- **Đối tượng kiểm thử:** tệp build chính thức `docs/NhapDiem_v2026.12.27.0554_Bookmarklet.js` (`64,834` chars, SHA-256 `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465`).
- **An toàn mạng:** toàn bộ yêu cầu tới `https://cd.huemed-univ.edu.vn/**` được chặn hoàn toàn tại cục bộ bằng `page.route()` với HTML tổng hợp; `postHits === 0` (0 POST ra ngoài).

### Ma trận kết quả thực nghiệm (phân tách rõ bootstrap, runtime API, CSP, Trusted Types và lỗi JS)

| Kịch bản Chromium | Cơ chế thực thi | Chính sách CSP / Trusted Types | Kết quả Bootstrap | Runtime API / DOM | Vi phạm CSP / Trusted Types | Lỗi JS (`pageerror` / `console.error`) | Phân loại |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **A — `CourseList`** (+ `#formThietLapHocKy`) | Click thật `<a href="javascript:...">` | `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:` (**KHÔNG có `'unsafe-eval'`**) | **Thực thi thành công** | `#tdy-nhapdiem-overlay` mở đầy đủ; quét 2 lớp mẫu; bật/tắt `Đổi HK:` (`Đang chọn` → `Áp dụng`); bật/tắt `Sửa hệ số` → `Ẩn sửa hệ số`; nút `Nhập →`; badge `.t-b-warn` (`Chưa cài HS`) hiển thị đúng nền `#fffbeb` | **`0`** | **`0`** (`0` `__TDY_` chưa thay thế) | **PASS** |
| **B — `OTHER PAGES`** (`/giangvien/Home/Index` + `#formThietLapHocKy`) | Click thật `<a href="javascript:...">` | Như Kịch bản A (**KHÔNG có `'unsafe-eval'`**) | **Thực thi thành công** | `mkSemesterSwitcher()` hiển thị trực tiếp (`Đổi HK:` + 2 `<select>` + `Áp dụng`) + nút `Mở Danh sách lớp HP →`; **0 `ReferenceError: qs is not defined`** | **`0`** | **`0`** | **PASS** |
| **C — `MiddleCourseMarkInput`** | Click thật `<a href="javascript:...">` | Như Kịch bản A (**KHÔNG có `'unsafe-eval'`**) | **Thực thi thành công** | Dán TSV tổng hợp 3 dòng (`SV000001..003`), bấm `Xem trước →`; stepper bước 2, cột `MSSV (File)` & `MSSV (UMS)`, `Điền mới: 2`, `Ghi đè: 1`, `Lưu 1 cột (3 ô) lên UMS` | **`0`** | **`0`** | **PASS** |
| **D — CSP chặn inline** | Click thật `<a href="javascript:...">` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'` | **Bị CSP chặn** | Không chạy | `Running the JavaScript URL violates 'script-src 'self''` | `0` lỗi cú pháp/runtime JS | **CSP Bootstrap Block** *(không phải `'unsafe-eval'`)* |
| **E1 — Trusted Types (`javascript:` URI)** | Click thật `<a href="javascript:...">` | `require-trusted-types-for 'script'` (không default policy) | **Bị Trusted Types chặn** | Không chạy | `Navigating to a javascript:-URL is equivalent to a 'TrustedScript' assignment` | `0` lỗi cú pháp/runtime JS | **Trusted Types Bootstrap Block** |
| **E2 — Trusted Types (DOM UI runtime trên `OTHER PAGES`)** | Tiêm script qua policy đặt tên `trusted-types aud-boot` (không có default policy) | `require-trusted-types-for 'script'; trusted-types aud-boot` | Vượt qua bootstrap có chủ đích để kiểm tra riêng runtime | `window.trustedTypes` khả dụng; `#tdy-nhapdiem-overlay` + `Đổi HK:` hiển thị bình thường | **`0` vi phạm** (xác nhận lớp UI chỉ dùng `createElement`/`textContent`/`createElementNS`) | **`0`** | **Runtime UI Safe under TT** |
| **E3 — Trusted Types (Quét HTML `CourseList`)** | Như E2 | `require-trusted-types-for 'script'; trusted-types aud-boot` | Vượt qua bootstrap | Modal vẫn mở nhưng các lệnh `DOMParser.parseFromString(html, "text/html")` bị chặn | **2 vi phạm:** `require-trusted-types-for: DOMParser parseFromString` (`TrustedHTML` sink) | `0` uncaught `pageerror` (được bắt trong `try/catch`) | **PARTIAL — Giới hạn đã biết dưới Trusted Types** |

### Hướng dẫn tái lập kiểm thử trình duyệt thủ công (dành cho maintainer trên Chrome/Edge thực)
1. Mở Chrome/Edge → tạo bookmark mới, dán nguyên văn toàn bộ nội dung tệp `docs/NhapDiem_v2026.12.27.0554_Bookmarklet.js` (`64,834` chars) vào trường URL.
2. Đăng nhập UMS (`https://cd.huemed-univ.edu.vn`), mở DevTools → Console (giữ log sạch).
3. Kiểm tra **read-only** trên 3 trang:
   - `/giangvien/Home/Index` (có `#formThietLapHocKy`): bấm bookmark → xác nhận modal mở, thanh `Đổi HK:` hiển thị, `0` lỗi Console.
   - `/giangvien/Teaching/CourseList`: bấm bookmark → xác nhận quét lớp hoàn tất, bấm badge học kỳ ở góc trên phải để ẩn/hiện `Đổi HK:`, bấm `Sửa hệ số` / `Ẩn sửa hệ số`, `0` lỗi Console (**không** bấm `Áp dụng hệ số`).
   - `/giangvien/Teaching/MiddleCourseMarkInput/<maLop>/`: bấm bookmark → dán dữ liệu thử hoặc nạp tệp `.xlsx` mẫu → bấm `Xem trước →` → xác nhận bảng đối chiếu `MSSV (File)` / `MSSV (UMS)` hiển thị đúng (**không** bấm `Lưu ... lên UMS`).

---

## 4. AUD-32C.3 — Rà Soát Hồi Quy UI & Phạm Vi Thay Đổi (`706399e` → `94ebcf4`)

Đã đối chiếu toàn bộ diff của `src/core/ums-grade-helper.js` giữa `706399e` và `94ebcf4`:
- **`qs` / `qsa` & `mkSemesterSwitcher()`:** `qs` (dòng 392) và `qsa` (dòng 393) được khai báo ở phạm vi đầu core trước `mkSemesterSwitcher()` (dòng 443). Cả hai nhánh gọi `mkSemesterSwitcher()` (`CourseList` dòng 1468 và `OTHER PAGES` dòng 3363) đều chạy an toàn không còn `ReferenceError: qs is not defined`, đã kiểm chứng trực tiếp bằng Chromium ở Kịch bản A & B và unit test `tests/p32-request-ui-contract.test.mjs`.
- **CSS `THEME_CSS`:** đối chiếu tự động toàn bộ tập selector sau mở rộng giữa `706399e` và `94ebcf4`:
  - Số selector bị xóa: **`0`**.
  - Selector bổ sung: `#tdy-nhapdiem-overlay .tdy-b-ok` (`#ecfdf5` / `#a7f3d0` / `#15803d`) và `#tdy-nhapdiem-overlay .tdy-b-warn` (`#fffbeb` / `#fde68a` / `#b45309`).
  - Thay đổi duy nhất trên thuộc tính cũ: `--f` chuẩn hóa thành font stack hệ thống an toàn CSP `system-ui,-apple-system,"Segoe UI",Arial,sans-serif`; `@media` đã không tồn tại ở cả hai mốc (`oldHasMedia: false`, `curHasMedia: false`).
- **Bố cục Desktop (1440×900) & Mobile (390×844):** đã kiểm tra ảnh chụp thực tế Chromium trên `CourseList` và `MiddleCourseMarkInput`; hộp thoại co giãn vừa khung nhìn, bảng cuộn ngang/dọc bên trong `.t-tbl-wrap`, không che khuất nút hành động chính.

---

## 5. AUD-32C.4 — Rà Soát Hợp Đồng Request (`getUms` & `postUms`)

Đã đối chiếu mã nguồn (`src/core/ums-grade-helper.js` dòng 85–177, 2269–2290, 3164–3201) và kiểm chứng bằng 4 bộ test mock-`fetch` tổng hợp trong `tests/p32-request-ui-contract.test.mjs`:

1. **`SaveMiddleCoureMarkConfig/<enc>/`:**
   - URL, method `POST`, `credentials: "include"`, `Content-Type: application/x-www-form-urlencoded; charset=UTF-8`, `X-Requested-With: XMLHttpRequest`, body `hsDiemKT1..5`, timeout `20000ms` kèm `AbortController.signal` khớp 100% hợp đồng cũ.
   - `0` tự động retry POST (`calls.length === 1`); chỉ báo thành công khi `pChk.ok === true` (`Code === 1`).
2. **`MiddleCourseMarkInput/`:**
   - URL, method `POST`, `credentials: "include"`, headers và body (`__RequestVerificationToken` chỉ lấy từ đúng `#formDiemQTHT` của cột đích nếu có, `lophocphan`, `cotdiem`, `sinhvien[]`, `diem[]`) khớp 100% hợp đồng cũ.
   - Đã kiểm thử đủ 8 trạng thái phản hồi (`Code: 1`, `Code: 0`, thiếu `Code`, non-JSON HTML, HTTP 403, HTTP 500, redirect `/Account/Login`, HTML form `/Account/Login`), cùng lỗi mạng và timeout (`AbortController.abort()` → `kind: "timeout"`).
   - Xác nhận **`0` tự động retry POST**, không bao giờ đánh dấu thành công nếu chưa có phản hồi xác nhận `Code === 1`, và cột đã gửi (`posted = true`) gặp lỗi mạng/timeout chuyển sang trạng thái `"unknown"` (bị loại khỏi `getRunnableCols()`, buộc kiểm tra UMS trước khi thử lại).
3. **`getUms(url)`:** giữ nguyên `credentials: "include"`, timeout `20000ms`, ném lỗi phân loại từ `classifyHttpResponse` khi `session_expired` hoặc HTTP lỗi, `0` auto-retry.

---

## 6. AUD-32C.5 & AUD-32C.6 — Đồng Bộ Phiên Bản, Artifact & Xác Minh Toàn Diện

### Ma trận đồng bộ phiên bản & liên kết (`v2026.12.27.0554`)
- `version.json`: `version="2026.12.27.554"`, `version_name="2026.12.27.0554"`, `file_tag="v2026.12.27.0554"`.
- `docs/latest.json`: khớp `version`, `version_name`, `file_tag`, `artifacts.bookmarklet_js="NhapDiem_v2026.12.27.0554_Bookmarklet.js"`, `artifacts.extension_zip="TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip"`.
- `README.md` & `store-assets/CWS_SUBMISSION_GUIDE.md`: đồng bộ `v2026.12.27.0554`.
- `CHANGELOG.md`: đã bổ sung mục `v2026.12.27.0554` ở đầu file và giữ nguyên nguyên vẹn lịch sử candidate `v2026.12.26.0915`.
- `docs/audit/AUD-31-REPORT.md`: đã bổ sung Mục 13 Addendum ghi nhận commits `706399e`, `94ebcf4`, CI Run #8 & #9 (`52055113078`) và phân tách CI tự động vs kiểm thử trình duyệt.
- `dist/extension/manifest.json`: `manifest_version=3`, `permissions=["activeTab", "scripting"]`, `host_permissions=undefined`.

### Artifact Hashes & Reproducible Parity (Build #1 === Build #2 === `docs/` === CI Run #9)
| Artifact | Kích thước | SHA-256 | Parity |
| --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` | **`64,834` chars** (`< 65,536`, headroom `702`) | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` | `dist/` === `docs/` === Build #2 === CI Run #9 |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` | **`66,462` bytes** | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` | Build #1 === Build #2 === CI Run #9 |

---

## 7. Danh Sách Tệp Thay Đổi & Vấn Đề Còn Mở

### Tệp tạo mới / cập nhật trong AUD-32C
- **Tạo mới:** `tests/p32-bookmarklet-compressor.test.mjs`, `tests/p32-request-ui-contract.test.mjs`, `docs/audit/AUD-32C-REPORT.md`.
- **Cập nhật:** `CHANGELOG.md`, `docs/audit/AUD-31-REPORT.md`.
- **Không sửa đổi:** `src/core/ums-grade-helper.js`, `scripts/bookmarklet-compress.mjs`, `scripts/build.mjs`, `scripts/verify.mjs`, `package.json`, `package-lock.json`, `version.json`, `docs/latest.json`, `docs/NhapDiem_v2026.12.27.0554_Bookmarklet.js` (không có lỗi thực tế nào trong mã nguồn lõi/build cần vá; giữ nguyên 100% hash artifact baseline `0554`).

### Hạng mục chưa đóng / Giới hạn còn mở (giữ minh bạch)
1. **`P0-04 Live POST Write — Wire Capture`:** vẫn **`NOT VERIFIED`** vì không gửi yêu cầu ghi lên UMS production trong quá trình audit. *(Ghi chú đính chính AUD-33.1: `P0-04 Source + DOM` và `P0-04 Global AJAX Hooks — Source/DOM inventory` đã đạt **`VERIFIED`** trong `docs/audit/CSRF-CONTRACT.md` Mục 1–5; phạm vi `VERIFIED` chỉ áp dụng cho source/DOM inventory, không nâng Live POST Wire Capture.)*
2. **Release Gates giữ `NO-GO`:** `CourseList Write`, `MiddleCourseMarkInput Write`, `Bookmarklet LTS`, `Extension v2.0 Write Adapter`.
3. **Trusted Types (`require-trusted-types-for 'script'`):** ghi nhận trạng thái **`PARTIAL`** — lớp render UI đạt 0 vi phạm, nhưng `javascript:` bootstrap và `DOMParser.parseFromString` bị Chromium chặn nếu trang bật Trusted Types không có default policy.
4. **Headroom Bookmarklet còn `702` ký tự** dưới trần `65,536` ký tự; mọi thay đổi lớn trong tương lai nên ưu tiên kênh **Chrome Extension MV3**.
5. **Tồn dư AUD-31 ngoài phạm vi AUD-32C:** `preview/mock-ums.js` (`createDemoXlsxFile()`) chưa có `xl/workbook.xml` + `xl/_rels/workbook.xml.rels`; trạng thái workspace tại thời điểm lập báo cáo gốc không có `.git` (đã đối soát push & CI Run #10 ở Mục 8 Addendum bên dưới).

---

## 8. Addendum — GitHub Closeout & P0-04 Reconciliation (AUD-33.1)

Phần bổ sung này giữ nguyên toàn bộ ghi nhận về trạng thái workspace tại thời điểm lập báo cáo AUD-32C ban đầu và bổ sung kết quả thực tế sau khi đẩy lên nhánh `main` của GitHub:

- **Commit trên `main`:** [`7f81d22c53645f86b04b8fa8675ac5616e0d5796`](https://github.com/rinaheart/tdytools-ums-grade-helper/commit/7f81d22c53645f86b04b8fa8675ac5616e0d5796)
- **GitHub Actions CI Run #10:** [`52062172842`](https://github.com/rinaheart/tdytools-ums-grade-helper/actions/runs/52062172842) — **`SUCCESS`**
- **Kết quả kiểm thử trên CI Run #10:** `78/78` tests **PASS**, `0` fail, `0` skip.
- **Bảo mật dependency (`npm audit --omit=dev`):** `0 vulnerabilities`.
- **Tính bất biến lockfile (`package-lock.json`):** SHA-256 bất biến (`119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82`).
- **Tính tái lập Build #1 / #2:** SHA-256 trùng khớp byte-for-byte với baseline `v2026.12.27.0554`:
  - `NhapDiem_v2026.12.27.0554_Bookmarklet.js`: `64,834` chars, SHA-256 `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465`.
  - `TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip`: `66,462` bytes, SHA-256 `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189`.
- **Đối soát phân loại P0-04 với `docs/audit/CSRF-CONTRACT.md` (Mục 1–5):**
  - Bản nháp ban đầu của bảng Mục 1 từng gom `P0-04 Global AJAX Hooks` là `NOT VERIFIED`. Căn cứ trực tiếp `docs/audit/CSRF-CONTRACT.md` Mục 1–5 (đã rà soát 5/5 tệp `<script src>` và toàn bộ inline `<script>` trên `CourseList` & `MiddleCourseMarkInput` ngày 2026-12-26), phân loại chính xác là:
    - `P0-04 Source + DOM`: **`VERIFIED`** (chỉ phạm vi source/DOM inventory)
    - `P0-04 Global AJAX Hooks — Source/DOM inventory`: **`VERIFIED`** (chỉ phạm vi source/DOM inventory)
    - `P0-04 Live POST Write — Wire Capture`: **`NOT VERIFIED`** (giữ nguyên; chưa từng bắn POST ghi lên UMS production).

