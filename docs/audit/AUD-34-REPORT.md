# AUD-34 Audit Report — Full Chrome MV3 E2E & Trusted Types Compatibility

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Branch**: `main` (main-only workflow; không tạo branch, không commit/push/tag/release/deploy trong sandbox)
- **Baseline Commit**: `82470d06c94a18162bc524409419ae7c7f5ea6a7` (AUD-33)
- **Baseline CI**: GitHub Actions Run #11 `52088824482` — `SUCCESS` (`81/81` tests PASS)
- **Product Version**: `v2026.12.27.0554` (immutable; không thay đổi source runtime và không thay đổi artifact `0554`)
- **Audit Scope**: Khép lệch CI Run #10/#11 trong `AUD-33-REPORT.md`, khảo sát khả dụng Full Chrome MV3 trên môi trường chạy, đánh giá MV3 E2E Scenarios A/B/C/D & Trusted Types, kiểm chứng hồi quy UI XLSX + responsive + cô lập mạng, tái hiện thực nghiệm form DOM clobbering (`AUD-34.6`), và xác minh cuối kỳ (`AUD-34.7`).

---

## 1. Bảng phân loại kết quả AUD-34

| Hạng mục | Nội dung kiểm chứng | Trạng thái | Ghi chú / Căn cứ |
| --- | --- | --- | --- |
| AUD-34.1 | Chuẩn hóa số liệu CI Run #10 (`78/78`, AUD-32C) vs Run #11 (`81/81`, AUD-33) trong `docs/audit/AUD-33-REPORT.md` | **PASS** | Đã tách rõ Run #10 (`52062172842`, `7f81d22`) và Run #11 (`52088824482`, `82470d06`), bổ sung mục `8. Addendum` giữ nguyên lịch sử cũ |
| AUD-34.2 | Khảo sát khả dụng Full Chrome / Chromium có subsystem `//extensions/` | **NOT TESTED** (Blocker môi trường đã xác nhận) | Không tồn tại binary Full Chrome/Chromium trong container; chỉ có `chrome-headless-shell 155.0.8059.12` (không biên dịch `//extensions/`) |
| AUD-34.3 | Full Chrome MV3 Extension E2E (Install ZIP `0554`, `chrome://extensions`, `background.js` SW, click `chrome.action.onClicked`, Scenarios A/B/C/D) | **NOT TESTED** | Chưa thể thực thi trong container do thiếu Full Chrome; **không** dùng `chrome-headless-shell` hay `Page.createIsolatedWorld` để kết luận `PASS` |
| AUD-34.4 | Synthetic Fixture UI Regression (XLSX import & preview, desktop `1440×900` & mobile `390×844`, network isolation `0` POST / `0` external) | **PARTIAL** | UI XLSX import/preview + responsive + cô lập mạng: **PASS** (trong Blink Isolated World bằng `content.js` giải nén từ ZIP `0554`, `0` POST, `0` external); phần kích hoạt qua `chrome.action.onClicked` trên Full Chrome: **NOT TESTED** |
| AUD-34.5 | Quyết định xử lý Trusted Types (`DOMParser`) | **NOT VERIFIED** | Hoãn quyết định refactor cho đến khi chạy thực tế Scenarios B/C trên Full Chrome MV3 thật; không thêm `MAIN` world, không tạo default policy, không mở rộng quyền MV3 |
| AUD-34.6 | Kiểm chứng thực nghiệm Form DOM Clobbering (`src/core/ums-grade-helper.js:461`) | **PASS** | Đã tái hiện lỗi `TypeError: f.requestSubmit is not a function` trên Chromium `155.0.8059.12` khi `<form>` có `<input name="requestSubmit">`; đã xác minh fix `HTMLFormElement.prototype`; hoãn sửa core sang bản tăng version kế tiếp để bảo toàn bất biến artifact `0554` |
| AUD-34.7 | Xác minh cuối kỳ (`npm ci`, lockfile invariance, `npm audit --omit=dev`, `npm test`, `npm run build`, `npm run verify`, Build #1/#2 parity, MV3 static scan) | **PASS** | `85/85` tests PASS (`0` fail, `0` skip); `0 vulnerabilities`; Build #1 = Build #2 = `docs/` byte-for-byte; artifact `0554` bất biến |

---

## 2. AUD-34.1 — Đối chiếu & Chuẩn hóa `AUD-33-REPORT.md`

- Trong `docs/audit/AUD-33-REPORT.md` (trước AUD-34), mục `AUD-33.6` và Mục 7 ghi nhận CI Run #10 (`52062172842`, `78/78` tests của baseline AUD-32C commit `7f81d22c53645f86b04b8fa8675ac5616e0d5796`) cạnh kết quả chạy cục bộ `81/81` tests của AUD-33.
- AUD-34.1 đã cập nhật `docs/audit/AUD-33-REPORT.md`:
  - Phân tách rõ **CI Run #10 (`52062172842`)** = `78/78` tests (baseline AUD-32C `7f81d22c53645f86b04b8fa8675ac5616e0d5796`) và **CI Run #11 (`52088824482`)** = `81/81` tests (commit AUD-33 `82470d06c94a18162bc524409419ae7c7f5ea6a7`, `SUCCESS`).
  - Bổ sung **Mục 8 — Addendum: GitHub Closeout CI Run #11 & Phân Tách Run #10 / Run #11 (AUD-34.1)** mà không xóa hoặc ghi đè nhận định lịch sử trước đó.

---

## 3. AUD-34.2 & AUD-34.3 — Khảo sát Full Chrome & MV3 Extension E2E

### 3.1. Bằng chứng khảo sát trình duyệt trên môi trường chạy (`AUD-34.2`)

- **Lệnh kiểm tra đã chạy**:
  - Kiểm tra `PATH`: `command -v google-chrome google-chrome-stable google-chrome-beta chromium chromium-browser chrome`
  - Quét thư mục hệ thống: `/opt`, `/usr/bin`, `/usr/local/bin`, `/ms-playwright`
  - Kiểm tra phiên bản runtime: `playwright-cli --version`, `node -v`, `/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell --version`
- **Kết quả quan sát thực tế**:
  - `google-chrome`, `google-chrome-stable`, `google-chrome-beta`, `chromium`, `chromium-browser`, `chrome`: **Tất cả đều `MISSING`**.
  - `/opt`, `/usr/bin`, `/usr/local/bin`: **0 binary Chrome/Chromium/Edge**.
  - `/ms-playwright/` chỉ chứa:
    - `/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell` (`Google Chrome for Testing 155.0.8059.12`)
    - `/ms-playwright/ffmpeg-1011`
    - `/ms-playwright/skill`
  - `playwright-cli`: `0.1.22`; `node`: `v22.24.0`.
- **Xác nhận hạn chế kỹ thuật**: `chrome-headless-shell` không biên dịch subsystem `//extensions/` của Chrome (đã kiểm chứng ở AUD-33 với `--load-extension=<unpacked 0554 ZIP>`: `serviceWorkers: []`, `cdpTargets` chỉ có `page` `about:blank`).

### 3.2. Trạng thái Full Chrome MV3 E2E (`AUD-34.3`)

- **Extension installation evidence (Full Chrome `chrome://extensions`)**: **`NOT TESTED`**
- **Service Worker (`background.js`) registration & lifecycle**: **`NOT TESTED`**
- **Actual `chrome.action.onClicked` click & `chrome.scripting.executeScript` injection**: **`NOT TESTED`**
- **Execution world (`ISOLATED`) runtime verification on Full Chrome**: **`NOT TESTED`** (chỉ xác minh tĩnh ở `src/adapters/extension/background.js`: không có `world: "MAIN"`, dùng default `ISOLATED` world của Chrome MV3)
- **Ma trận Scenarios A / B / C / D trên Full Chrome MV3 thật**:

| Scenario | Chính sách phản hồi mục tiêu | Trạng thái Full Chrome MV3 | Ghi chú |
| --- | --- | --- | --- |
| **A** — CSP Strict | `default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'` | **NOT TESTED** | Chưa có Full Chrome có `//extensions/` trong container |
| **B** — Trusted Types (HTML + XML) | `require-trusted-types-for 'script'` (kiểm chứng UI DOM + `DOMParser().parseFromString(..., "text/html")` & `"application/xml"`) | **NOT TESTED** | Cần chạy trực tiếp trên Full Chrome MV3; không suy diễn từ `Page.createIsolatedWorld` |
| **C** — Trusted Types + DOMParser | Xác nhận thực tế trên Extension isolated world liệu `DOMParser.parseFromString` có bị chặn hoặc miễn trừ theo Chrome MV3 content script | **NOT TESTED** | Quyết định AUD-34.5 phụ thuộc trực tiếp vào bằng chứng này |
| **D** — Non-UMS Origin Rejection | Click action trên origin khác `https://cd.huemed-univ.edu.vn` (`http://`, subdomain giả, `example.com`) | **NOT TESTED** (runtime); **PASS** (unit test `isAllowedTabUrl` trong `tests/p33-mv3-boundary.test.mjs`) | Cần xác nhận badge/no-injection thực tế trên Full Chrome |

### 3.3. Quy trình tái lập trên máy Maintainer / CI có Full Chrome

```bash
# 1. Xác minh SHA-256 của bản phát hành 0554 và giải nén
sha256sum dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip
# Kỳ vọng: 36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189
mkdir -p /tmp/tdy-ext-0554 && unzip -q dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip -d /tmp/tdy-ext-0554

# 2. Mở Full Chrome (có //extensions/) với Extension unpacked và profile sạch
google-chrome \
  --user-data-dir=/tmp/tdy-chrome-profile \
  --no-first-run --no-default-browser-check \
  --disable-extensions-except=/tmp/tdy-ext-0554 \
  --load-extension=/tmp/tdy-ext-0554 \
  chrome://extensions/
```

Sau khi xác nhận Extension ID và Service Worker `background.js` ở trạng thái `active` trên `chrome://extensions/`, dùng local synthetic HTTPS/proxy (hoặc Playwright persistent context trỏ `executablePath` tới Full Chrome với `--headless=new` / headed) để chạy Scenarios A/B/C/D với `0` POST tới UMS production.

---

## 4. AUD-34.4 — Synthetic Fixture UI Regression, XLSX Preview & Network Isolation

> **Phạm vi trung thực**: Kiểm chứng dưới đây chạy trên `Google Chrome for Testing 155.0.8059.12` (`chrome-headless-shell`) bằng chính tệp `content.js` (154,679 bytes) trích xuất từ `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` trong Blink Isolated World trên fixture HTML tổng hợp được chặn hoàn toàn ngoại tuyến (`page.route` fulfill in-memory; mọi request khác đều bị `route.abort("blockedbyclient")`). Kết quả này xác minh UI/XLSX/responsive/cô lập mạng nhưng **không** thay thế cho kiểm chứng Full Chrome MV3 `chrome.action.onClicked` (`AUD-34.3`).

- **Trang fixture tổng hợp**: `https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/2026-2027.1.DEMO01.001/` (fulfill 100% offline in-memory, `0` gói tin ra mạng thật)
- **Header CSP áp dụng**: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'`
- **Fixture XLSX tổng hợp**: `synthetic-demo.xlsx` (3 sinh viên giả `26DEMO0001`–`26DEMO0003`, cột `KT1` với giá trị `8.5`, `9.0`, `7.5`; trên DOM UMS tổng hợp `26DEMO0002` có sẵn điểm `7.0`)
- **Kết quả nạp & xem trước (Bước 2 — Xem trước & Đối chiếu)**:
  - Tiêu đề modal: `TdyTools - UMS Grade Helper | v2026.12.27.0554`
  - Khớp MSSV: `Khớp MSSV: 3/3 dòng (cột 1)`
  - Ghép cột tự động: `MSSV: MSSV`, `KT1: KT1`
  - Thống kê thay đổi: `Tất cả (3)`, `Thay đổi (3)`, `Ghi đè (1)`, `Lỗi (0)`, `Điền mới: 2`, `Ghi đè: 1`
  - Bảng đối chiếu: hiển thị đầy đủ `MSSV (File)`, `MSSV (UMS)`, `Họ tên`, `KT1` (`8.5`, `7.0 → 9.0`, `7.5`)
  - Nút hành động: `Lưu 1 cột (3 ô) lên UMS` (**KHÔNG bấm nút lưu**)
- **Kiểm chứng hiển thị Responsive (đã rà soát ảnh chụp trực tiếp)**:
  - **Desktop `1440×900`**: `docOverflowX: false`, modal căn giữa rõ ràng, bảng xem trước không tràn ngang, nút hành động dễ đọc.
  - **Mobile `390×844`**: `docOverflowX: false`, header/stepper/panel ghép cột/nút chân trang xếp gọn dọc không cắt chữ hay tràn viewport.
- **Cô lập mạng & lỗi runtime**:
  - `totalInterceptedRequests`: `1` (`GET https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/2026-2027.1.DEMO01.001/` — fulfill offline in-memory)
  - **`POST` requests**: **`0`**
  - **External requests**: **`0`**
  - `consoleErrors`: **`0`** (`[]`)
  - `pageErrors`: **`0`** (`[]`)

---

## 5. AUD-34.5 — Quyết định xử lý Trusted Types (`DOMParser`)

- **Trạng thái**: **`NOT VERIFIED` (Hoãn thay đổi mã nguồn)**
- **Lý do**: Theo ràng buộc AUD-34.5, chỉ quyết định refactor `DOMParser` sau khi có bằng chứng thực nghiệm trên Full Chrome MV3 Extension (Scenarios B/C). Vì môi trường hiện tại không có Full Chrome có `//extensions/`, mọi kết luận từ `Page.createIsolatedWorld` trên `chrome-headless-shell` đều không đủ căn cứ để kết luận Extension isolated world thực sự miễn trừ hay bị chặn `DOMParser.parseFromString`.
- **Định hướng kiến trúc sẵn sàng nếu Full Chrome MV3 xác nhận `DOMParser` bị chặn bởi `require-trusted-types-for 'script'`**:
  - **Không** chạy trong `MAIN` world.
  - **Không** tạo Trusted Types `default` policy.
  - **Không** thêm quyền MV3 (`host_permissions`, `<all_urls>`, v.v.).
  - Ưu tiên đánh giá **Option B**: trình phân tích OOXML thuần JS gọn nhẹ cho phần đọc XLSX (và/hoặc phương án trích xuất HTML chỉ dùng các thành phần tối thiểu không vi phạm Trusted Types) trong bản tăng version kế tiếp, kiểm soát ngân sách kích thước Bookmarklet `< 65,536` ký tự.

---

## 6. AUD-34.6 — Kiểm chứng thực nghiệm Form DOM Clobbering

- **Vị trí nguồn**: `src/core/ums-grade-helper.js:461` trong `mkSemesterSwitcher()`:
  ```js
  f.requestSubmit ? f.requestSubmit(sb || undefined) : f.submit();
  ```
- **Môi trường kiểm chứng**: `Google Chrome for Testing 155.0.8059.12` trên 4 `<form>` tổng hợp có lắng nghe sự kiện `submit` (`e.preventDefault()`, ghi nhận `e.submitter.id`).

### Kết quả thực nghiệm trên Chromium `155.0.8059.12`

| Trường hợp synthetic `<form>` | `typeof f.requestSubmit` | `typeof f.submit` | Mã hiện tại (`f.requestSubmit ? ... : f.submit()`) | Fix prototype (`HTMLFormElement.prototype.*`) |
| --- | --- | --- | --- | --- |
| `<input name="requestSubmit">` | `"object"` (`INPUT`) | `"function"` | **FAIL** — Throws `TypeError: f.requestSubmit is not a function` (`submitted: false`) | **PASS** — `submitted: true`, `e.submitter.id === "sb-req"`, `error: null` |
| `<input name="submit">` | `"function"` | `"object"` (`INPUT`) | **PASS trên Chromium hiện đại** (`submitted: true`, `submitter: "sb-sub"`, nhưng sẽ ném `TypeError` nếu rơi vào nhánh fallback `f.submit()`) | **PASS** — `submitted: true`, `e.submitter.id === "sb-sub"`, `error: null` |
| `<input name="requestSubmit">` + `<input name="submit">` | `"object"` (`INPUT`) | `"object"` (`INPUT`) | **FAIL** — Throws `TypeError: f.requestSubmit is not a function` (`submitted: false`) | **PASS** — `submitted: true`, `e.submitter.id === "sb-both"`, `error: null` |
| Form sạch giống UMS (`namhoc`, `hocky`, `__RequestVerificationToken`) | `"function"` | `"function"` | **PASS** — `submitted: true`, `e.submitter.id === "sb-clean"`, `error: null` | **PASS** — `submitted: true`, `e.submitter.id === "sb-clean"`, `error: null` |

### Đánh giá & Quyết định

1. **Xác nhận lỗi thật (Low severity, phòng thủ DOM clobbering)**: Khi `<form>` chứa control có `name="requestSubmit"` (hoặc `name="submit"` ở nhánh fallback), thuộc tính trùng tên trên `HTMLFormElement` che khuất method gốc, khiến `f.requestSubmit` truthy nhưng không gọi được (`TypeError`).
2. **Xác nhận fix an toàn giữ nguyên submit semantics**:
   ```js
   const fp = HTMLFormElement.prototype;
   if (typeof fp.requestSubmit === "function") fp.requestSubmit.call(f, sb || undefined);
   else fp.submit.call(f);
   ```
   Đã chứng minh thực nghiệm trên cả 4 form: sự kiện `submit` và `e.submitter` (`sb`) được bảo toàn 100% và hoàn toàn tương đương trên form UMS sạch.
3. **Lý do giữ bất biến `src/core/ums-grade-helper.js` trong AUD-34**: Trên UMS thực tế `#formThietLapHocKy` chỉ có `namhoc`, `hocky`, `__RequestVerificationToken` (không có control `requestSubmit`/`submit`). Việc sửa core lúc này sẽ làm đổi SHA-256 của cả hai artifact phát hành `v2026.12.27.0554` dù chưa có kết quả Full Chrome MV3 (`AUD-34.3`/`AUD-34.5`). Do đó, fix này được **xác nhận & đưa vào hàng đợi cho bản tăng version kế tiếp** để bảo toàn bất biến artifact `0554` đúng quy định AUD-34.7.

---

## 7. AUD-34.7 — Xác minh cuối kỳ, Hashes & Release Gates

### 7.1. Kết quả chuỗi kiểm tra tự động

- `npm ci --no-audit --no-fund`: **PASS**
  - `package-lock.json` SHA-256 trước và sau `npm ci`: `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` (**không đổi**)
- `npm audit --omit=dev`: **PASS** (`found 0 vulnerabilities`)
- `npm test`: **PASS** — **`85/85` tests PASS** (`0` fail, `0` skip; gồm `81` test baseline + `4` test mới trong `tests/p34-aud34-reconciliation.test.mjs`)
- `npm run build` & `npm run verify`: **PASS**
- **Build #1 vs Build #2 Deterministic Parity** (`TDY_DIST_DIR=.tmp_build2 npm run build`): **PASS** (`cmp` trùng khớp byte-for-byte giữa `dist/`, `.tmp_build2/` và `docs/`)
- **Quét tĩnh MV3 & bảo mật**:
  - `manifest.template.json`: `manifest_version: 3`, `permissions: ["activeTab", "scripting"]`, không `host_permissions`, không `<all_urls>`, không `content_scripts`.
  - `background.js` & `src/core/ums-grade-helper.js`: `0` `world: "MAIN"`, `0` `eval(`, `0` `new Function(`, `0` `trustedTypes.createPolicy`.

### 7.2. Tính toàn vẹn Artifact `v2026.12.27.0554` (Bất biến so với CI Run #11)

| Artifact | Kích thước | SHA-256 | So với baseline CI Run #11 |
| --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` (và `docs/...`) | `64,834` chars (headroom `702` / `65,536`) | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` | **MATCH 100%** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` | `66,462` bytes | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` | **MATCH 100%** |

### 7.3. Trạng thái Release Gates & P0-04 (Bảo toàn nghiêm ngặt)

| Gate / Hạng mục | Trạng thái |
| --- | --- |
| `P0-04 Source + DOM` | **VERIFIED** |
| `P0-04 Global AJAX Hooks — Source/DOM inventory` | **VERIFIED** |
| `P0-04 Live POST Write — Wire Capture` | **NOT VERIFIED** |
| `CourseList Write` | **NO-GO** |
| `MiddleCourseMarkInput Write` | **NO-GO** |
| `Bookmarklet LTS` | **NO-GO** |
| `Extension v2.0 Write Adapter` | **NO-GO** |
| Full Chrome MV3 E2E (`AUD-34.3`) & Trusted Types Decision (`AUD-34.5`) | **NOT TESTED** / **NOT VERIFIED** (cần chạy trên máy/runner có Full Chrome) |

---

## 8. Addendum: AUD-34.8 — Đóng đối chiếu CI Run #12 & Hiệu chỉnh Môi trường Kiểm thử Chrome

> **Phạm vi**: Tài liệu closeout (`docs/audit/AUD-34-REPORT.md`). AUD-34.8 **không** thay đổi mã nguồn runtime sản phẩm, **không** thay đổi cấu hình root/CI và giữ nguyên bất biến bản phát hành `v2026.12.27.0554`.

### 8.1. Xác nhận CI Run #12 (Baseline AUD-34)

- **Commit**: `db720349c41e91d74055bcf74e97fc67436c8b48`
- **CI Run**: Run #12 — `52096571811`
- **Status**: `SUCCESS`
- **Tests**: `85/85 PASS`, `0` failed, `0` skipped
- **`npm audit --omit=dev`**: `0 vulnerabilities`
- **Build & Verify**: Thành công (`npm run build`, `npm run verify`)
- **Deterministic Build Parity**: Build #1 và Build #2 khớp 100% (deterministic)
- **Root `package-lock.json`**: Không thay đổi
- **Product artifacts**: Không thay đổi

| Artifact | Giá trị xác nhận (Baseline `v2026.12.27.0554`) |
| --- | --- |
| Bookmarklet (`NhapDiem_v2026.12.27.0554_Bookmarklet.js`) | `64,834` chars |
| Bookmarklet headroom | `702` chars dưới `65,536` |
| Bookmarklet SHA-256 | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` |
| Extension ZIP (`TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip`) | `66,462` bytes |
| Extension ZIP SHA-256 | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` |
| Root `package-lock.json` SHA-256 | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` |

### 8.2. Hiệu chỉnh mô tả kiểm thử Chrome (Phân tách hai môi trường)

Để tránh nhầm lẫn với lệnh minh họa ở Mục 3.3, kiểm thử trình duyệt MV3 cho các pha tiếp theo (AUD-35+) được phân tách rạch ròi thành hai môi trường:

**A. Automated MV3 E2E — Playwright Chromium**

- Sử dụng **Chromium bundled** đi kèm Playwright (không dùng `chrome-headless-shell`).
- Khởi chạy bằng `chromium.launchPersistentContext()` với `headless: false`.
- Nạp unpacked extension từ artifact baseline `0554` bằng cơ chế hỗ trợ của Playwright Chromium.
- Sử dụng đúng origin synthetic `https://cd.huemed-univ.edu.vn/`.
- Toàn bộ HTML, headers và responses được fulfill từ fixture trong bộ nhớ; **không** truy cập UMS Production và **không** thực hiện POST.
- Thao tác kích hoạt toolbar ở Phase 2 phải là **click thật của người dùng** trong cửa sổ headed; không gọi trực tiếp handler nội bộ và không thay thế bằng synthetic event.

**B. Google Chrome branded — Manual Smoke**

- Cài extension thủ công qua `chrome://extensions` → bật **Developer mode** → **Load unpacked** trỏ tới thư mục unpacked của bản `0554`.
- **Không** dựa vào cờ `--load-extension` để tự động cài extension trên Google Chrome branded.
- Không nhầm lẫn môi trường Google Chrome branded với Playwright Chromium.
- Không chạy thử trên UMS Production.
- Sử dụng trang loopback cục bộ (ví dụ `http://127.0.0.1:<port>/`) để kiểm tra hành vi wrong-origin trong manual smoke test, tránh mở trang external thật.

### 8.3. Bảo toàn kết quả lịch sử AUD-34

Toàn bộ kết quả đã xác minh của AUD-34 được giữ nguyên trạng thái trung thực:

- **Full Chrome availability (`AUD-34.2`)**: **`NOT TESTED`**
- **Full Chrome MV3 E2E (`AUD-34.3`)**: **`NOT TESTED`** (không nâng thành `PASS` dựa trên CDP `Page.createIsolatedWorld`)
- **XLSX preview/import & responsive UI trong Blink Isolated World (`AUD-34.4`)**: **`PARTIAL`**
- **Trusted Types / `DOMParser` architecture decision (`AUD-34.5`)**: **`NOT VERIFIED`**
- **DOM clobber reproduction & fix proposal (`AUD-34.6`)**: **`PASS`** ở mức tái hiện và đề xuất; product fix chưa được triển khai
- **CI/build/hash reconciliation (`AUD-34.7`)**: **`PASS`**

