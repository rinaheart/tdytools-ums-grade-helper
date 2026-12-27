# AUD-33 — MV3 Runtime, CSP/Trusted Types Compatibility & Release Gate Reconciliation

- **Repository:** `rinaheart/tdytools-ums-grade-helper` (`main`)
- **Baseline Commit:** [`7f81d22c53645f86b04b8fa8675ac5616e0d5796`](https://github.com/rinaheart/tdytools-ums-grade-helper/commit/7f81d22c53645f86b04b8fa8675ac5616e0d5796) (`v2026.12.27.0554`)
- **Baseline CI Reference:** GitHub Actions CI Run #10 — [`52062172842`](https://github.com/rinaheart/tdytools-ums-grade-helper/actions/runs/52062172842) (`SUCCESS`, `78/78` tests PASS)
- **Browser Tested:** `Google Chrome for Testing 155.0.8059.12` (`chrome-headless-shell-linux64` via `playwright-cli`)
- **Product Source & Version Change:** **Không thay đổi** mã nguồn sản phẩm (`src/core/ums-grade-helper.js`, `src/adapters/extension/*`, `scripts/*`, `version.json`, `package.json`, `package-lock.json`); toàn bộ hash artifact `v2026.12.27.0554` giữ nguyên bất biến.
- **Safety Invariants Preserved:** `0` POST tới UMS production; `0` dữ liệu sinh viên/cookie/token thật; không thêm quyền MV3 (`permissions: ["activeTab", "scripting"]`, `0` `host_permissions`, `0` `<all_urls>`, `0` `MAIN` world, `0` `eval`/`new Function`, `0` Trusted Types default policy); giữ nguyên toàn bộ Write Gates & `Bookmarklet LTS` = `NO-GO`.

---

## 1. Bảng Đánh Giá Tổng Hợp (PASS / PARTIAL / FAIL / NOT VERIFIED / NOT TESTED)

| Hạng mục / Cổng phát hành | Trạng thái | Tóm tắt bằng chứng |
| --- | --- | --- |
| **AUD-33.1** — GitHub Closeout Addendum (`7f81d22` / CI Run #10 `52062172842`) & Đối soát phân loại P0-04 | **PASS** | Đã bổ sung Addendum Mục 8 vào `docs/audit/AUD-32C-REPORT.md` (giữ nguyên thông tin workspace gốc), đồng bộ `docs/audit/AUD-31-REPORT.md` Mục 13 và `CHANGELOG.md` theo `docs/audit/CSRF-CONTRACT.md` Mục 1–5 |
| **AUD-33.2** — Audit MV3 Execution World (`background.js`, `manifest.template.json`, `build.mjs`, `verify.mjs`) | **PASS** | `executeScript()` mặc định `ISOLATED` world, 0 `MAIN` world, 0 `<script>` injection, 0 `eval`/`new Function`, chỉ tiêm khi click `chrome.action.onClicked`, `isAllowedTabUrl()` kiểm tra exact origin, `permissions: ["activeTab", "scripting"]` |
| **AUD-33.3a** — Cài đặt MV3 Extension thật (`--load-extension`) + `chrome.action.onClicked` + MV3 Service Worker | **NOT TESTED** | **Giới hạn môi trường container:** chỉ có `chrome-headless-shell` (`155.0.8059.12`), không có binary full Chrome/Chromium. Thực nghiệm khởi chạy `--persistent --load-extension=<unpacked 0554 ZIP>` trả về `serviceWorkers: []`, `cdpTargets: [page]` do `chrome-headless-shell` không biên dịch subsystem `//extensions/` |
| **AUD-33.3b** — Scenario A: Strict CSP (`script-src 'self'`, 0 `'unsafe-inline'`, 0 `'unsafe-eval'`) chạy đúng `content.js` giải nén từ ZIP `0554` trong **Blink Isolated World** (CDP `Page.createIsolatedWorld`) | **PASS** | Chạy sạch trên `/giangvien/Home/Index` & `/giangvien/Teaching/CourseList`; `0` `pageerror`, `0` `console.error`, `0` CSP violation, `worldProbe.hasPageMarker === false`; hiển thị đủ `.tdy-b-ok` & `.tdy-b-warn` |
| **AUD-33.3c** — Scenario B & C: Trusted Types (`require-trusted-types-for 'script'; trusted-types`) & Combined CSP + TT trong **Blink Isolated World** | **PARTIAL** | Lớp render UI (`createElement`/`textContent`/`createElementNS` trên `Home/Index` và mở modal `MiddleCourseMarkInput`) đạt **`0` vi phạm**. Tuy nhiên cả `DOMParser.parseFromString(..., "text/html")` lẫn `DOMParser.parseFromString(..., "application/xml")` **bị Chromium 155 chặn `TrustedHTML`** ngay cả trong Blink Isolated World (`TypeError: This document requires 'TrustedHTML' assignment`, không có uncaught `pageerror`). Lưu ý: chưa kiểm chứng liệu full Chrome MV3 extension content script có cơ chế miễn trừ riêng hay không (`NOT TESTED`) |
| **AUD-33.3d** — Scenario D: UI Regression trên 3 trang synthetic (1440×900 & 390×844, 0 thao tác lưu) | **PASS** | `Home/Index` (semester switcher), `CourseList` (2 lớp mẫu, `.tdy-b-ok` `rgb(236, 253, 245)`, `.tdy-b-warn` `rgb(255, 251, 235)`, bộ lọc bộ môn, `Nhập →`, mobile `boxWidth=362 / vw=390 / scrollWidth=390`), `MiddleCourseMarkInput` (dán TSV → `Xem trước →` hiển thị `MSSV (File)` / `MSSV (UMS)`) |
| **AUD-33.3e** — Scenario E: Network Isolation | **PASS** | `syntheticGets: 25`, **`postRequests: 0`**, **`externalRequests: 0`** |
| **AUD-33.4** — Security Boundary, DOM Clobbering & Page-World Isolation | **PASS** | Chạy trên trang cài phần tử clobber (`#qs`, `#createElement`, `#clobberForm`) và `window.__PAGE_MARKER__` / `window.teaching_NhapCauHinhDiem`: `hasPageMarker=false`, `addedPageWindowGlobals=[]`, `mainWorldFnCalled=false`, `defaultTtPolicyCreated=false`, 0 lỗi; ghi nhận 1 điểm hardening mức thấp cho bản sau (`f.requestSubmit`/`f.submit` ở `mkSemesterSwitcher`) |
| **AUD-33.6** — Final Verification (`npm ci`, `npm audit --omit=dev`, `npm test`, `build`, `verify`, Build #1/#2 parity) | **PASS** | `81/81` tests PASS (`0 fail`, `0 skip`), `0` vulnerabilities, `package-lock.json` SHA-256 bất biến, Build #1 === Build #2 === `docs/` (hash artifact khớp baseline `0554` từ CI Run #10; bộ `81/81` tests của AUD-33 đã xác nhận trên CI Run #11 `52088824482` — xem Mục 8) |
| `P0-04 Source + DOM` | **VERIFIED** | Theo `docs/audit/CSRF-CONTRACT.md` (chỉ phạm vi source/DOM inventory ngày 2026-12-25) |
| `P0-04 Global AJAX Hooks — Source/DOM inventory` | **VERIFIED** | Theo `docs/audit/CSRF-CONTRACT.md` Mục 5 (rà soát 5/5 `<script src>` + inline `<script>` ngày 2026-12-26; chỉ phạm vi source/DOM inventory) |
| `P0-04 Live POST Write — Wire Capture` | **NOT VERIFIED** | Không gửi POST ghi dữ liệu lên UMS production |
| `CourseList Write` | **NO-GO** | Giữ nguyên |
| `MiddleCourseMarkInput Write` | **NO-GO** | Giữ nguyên |
| `Bookmarklet LTS` | **NO-GO** | Giữ nguyên (headroom `702` chars; bị chặn bởi `script-src 'self'` & Trusted Types) |
| `Extension v2.0 Write Adapter` | **NO-GO** | Giữ nguyên |

---

## 2. AUD-33.1 — Documentation & Release Gate Reconciliation

Đã đọc và đối chiếu trực tiếp 4 tài liệu: `docs/audit/AUD-32C-REPORT.md`, `docs/audit/AUD-31-REPORT.md`, `docs/audit/CSRF-CONTRACT.md` (Mục 1–5) và `CHANGELOG.md`:

1. **GitHub Closeout Addendum (`docs/audit/AUD-32C-REPORT.md` Mục 8):**
   - Giữ nguyên thông báo trạng thái workspace không có `.git` ở phần đầu báo cáo gốc.
   - Bổ sung đầy đủ thông tin sau khi đẩy lên GitHub: commit `7f81d22c53645f86b04b8fa8675ac5616e0d5796`, GitHub Actions CI Run #10 `52062172842` (`SUCCESS`), `78/78` tests PASS, `npm audit --omit=dev` `0 vulnerabilities`, `package-lock.json` SHA-256 bất biến (`119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82`), Build #1/#2 parity và hash khớp artifact baseline `0554`.
2. **Sửa sai lệch phân loại `P0-04`:**
   - Căn cứ `docs/audit/CSRF-CONTRACT.md` Mục 1–5, đã thống nhất phân tách 3 trạng thái trên `AUD-32C-REPORT.md`, `AUD-31-REPORT.md` (Mục 13 Addendum, giữ nguyên lịch sử gốc Mục 11) và `CHANGELOG.md` (`v2026.12.27.0554`):
     - `P0-04 Source + DOM`: **`VERIFIED`** *(chỉ phạm vi source/DOM inventory)*
     - `P0-04 Global AJAX Hooks — Source/DOM inventory`: **`VERIFIED`** *(chỉ phạm vi source/DOM inventory)*
     - `P0-04 Live POST Write — Wire Capture`: **`NOT VERIFIED`** *(không nâng cấp)*.

---

## 3. AUD-33.2 — Audit MV3 Execution World

Rà soát trực tiếp `src/adapters/extension/background.js`, `src/adapters/extension/manifest.template.json`, `src/core/ums-grade-helper.js`, `scripts/build.mjs` và `scripts/verify.mjs`:

1. **Execution World:** `background.js:41-44` gọi `chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] })` không chỉ định `world`; theo đặc tả Chrome MV3 (`chrome.scripting.ExecutionWorld`), giá trị mặc định bắt buộc là **`"ISOLATED"`**. Không có tham chiếu `"MAIN"` ở bất kỳ tệp nào. *(Có thể cân nhắc khai báo tường minh `world: "ISOLATED"` ở một bản phát hành tính năng sau để tăng khả năng tự kiểm toán; không sửa trong AUD-33 để tránh thay đổi hash artifact `0554` khi hành vi runtime đồng nhất.)*
2. **Không phụ thuộc `MAIN` world:** `content.js` có đầy đủ fallback DOM trong `ISOLATED` world cho `teaching_LuuDiemQTHT` (`qs('button[onclick*="teaching_LuuDiemQTHT"]')`) và `teaching_NhapCauHinhDiem` (`document.querySelector('[onclick*="teaching_NhapCauHinhDiem"]')`).
3. **Không chèn `<script>` & không thực thi mã động:** 0 `createElement("script")`, 0 `eval()`, 0 `new Function()`, 0 `Function()`, 0 `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`document.write`.
4. **Quyền tối thiểu & kích hoạt chủ động:** `manifest.template.json` chỉ khai báo `permissions: ["activeTab", "scripting"]` (không có `host_permissions`, `<all_urls>`, `content_scripts`, `web_accessible_resources`); chỉ tiêm khi người dùng bấm biểu tượng (`chrome.action.onClicked`), sau khi `isAllowedTabUrl(tab.url)` xác nhận `new URL(rawUrl).origin === "https://cd.huemed-univ.edu.vn"`; không dùng `chrome.tabs.query` hay truy cập tab khác.

---

## 4. AUD-33.3 — Thực Nghiệm Trình Duyệt Với Extension Artifact `0554`, CSP & Trusted Types

### 4.1. Thăm dò khả năng tải MV3 Extension trong container (minh bạch giới hạn)
- **Tệp nguồn sử dụng:** giải nén trực tiếp `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` (SHA-256 `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189`, chứa 7 tệp gồm `background.js`, `content.js`, `manifest.json`, 4 biểu tượng PNG).
- **Thử nghiệm nạp Extension thực (`--persistent --profile=... --disable-extensions-except=... --load-extension=...`):**
  - Trình duyệt duy nhất trong container là `/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell` (`Google Chrome for Testing 155.0.8059.12`); không có binary full `chrome` / `chromium`.
  - Kết quả thăm dò CDP `Target.getTargets` và `context.serviceWorkers()`: `sws: []`, `bgPages: []`, `cdpTargets: [{ type: "page", url: "about:blank" }]`.
  - **Kết luận minh bạch:** Cơ chế `chrome.action.onClicked` → service worker `background.js` → `chrome.scripting.executeScript` **chưa thể kiểm thử trong container này (`NOT TESTED`)** do `chrome-headless-shell` không tích hợp subsystem `//extensions/`. Cần chạy lại trên **full Chrome / Chromium (`--headless=new` hoặc headed)** theo hướng dẫn ở Mục 4.3.

### 4.2. Thực nghiệm `content.js` giải nén từ ZIP `0554` trong **Chromium 155 Blink Isolated World** (CDP `Page.createIsolatedWorld`)
Thay vì chạy `page.evaluate()` trong page world, toàn bộ các kịch bản dưới đây chạy nguyên văn `content.js` trích trực tiếp từ `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` (`154,971` chars) bên trong một **Blink Isolated World thật** (`cdp.send("Page.createIsolatedWorld", { frameId, worldName: "tdytools-mv3-isolated", grantUniveralAccess: false })`, xác nhận `worldProbe.hasPageMarker === false`):

| Kịch bản | Trang synthetic (`https://cd.huemed-univ.edu.vn/...`) | Header CSP / Trusted Types | Execution World | Kết quả tiêm & UI | `pageErrors` | `consoleErrors` | Vi phạm CSP / TT | Phân loại lớp lỗi / Kết quả |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **A1 — Strict CSP** | `/giangvien/Home/Index` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'` | Blink Isolated World | Mở modal + `Đổi HK:` + `Mở Danh sách lớp HP →` | `0` | `0` | `0` | **PASS** (vượt hoàn toàn `script-src 'self'`) |
| **A2 — Strict CSP** | `/giangvien/Teaching/CourseList` | Như A1 (0 `'unsafe-inline'` script, 0 `'unsafe-eval'`, 0 `blob:`/`data:`) | Blink Isolated World | Quét 2 lớp mẫu thành công; `.tdy-b-ok` (`Đã có điểm`, `rgb(236, 253, 245)`) & `.tdy-b-warn` (`Chưa cài HS`, `rgb(255, 251, 235)`) | `0` | `0` | `0` | **PASS** |
| **B1 — Trusted Types (UI)** | `/giangvien/Home/Index` | `require-trusted-types-for 'script'; trusted-types` *(0 default policy, 0 named policy)* | Blink Isolated World | Mở modal + `Đổi HK:` bằng `createElement`/`textContent`/`createElementNS` | `0` | `0` | `0` | **PASS (UI DOM Mutation Safe)** |
| **B2 — Trusted Types (`DOMParser` HTML)** | `/giangvien/Teaching/CourseList` | Như B1 | Blink Isolated World | Modal mở, nhưng cả 2 lệnh quét `DOMParser.parseFromString(html, "text/html")` bị chặn (bắt gọn trong `try/catch`) | `0` | `2` (`TrustedHTML` blocked) | `2` (`require-trusted-types-for`: `DOMParser parseFromString`) | **PARTIAL — Lỗi tại lớp `DOMParser` (`TrustedHTML` sink gắn với Document CSP)** |
| **B3 — Trusted Types (`DOMParser` XML)** | `/giangvien/Home/Index` (probe riêng) | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; require-trusted-types-for 'script'; trusted-types` | Blink Isolated World | `safeDom = ALLOWED`; `DOMParser("text/html")` & `DOMParser("application/xml")` cùng ném `TypeError: This document requires 'TrustedHTML' assignment` | `0` | — | `2` (`DOMParser parseFromString` HTML + XML) | **PARTIAL — `parseXlsxBuffer()` XML & HTML scanning cùng chạm `TrustedHTML` sink** |
| **C1 — Combined CSP + TT** | `/giangvien/Teaching/CourseList` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; require-trusted-types-for 'script'; trusted-types` | Blink Isolated World | Injection & UI render thành công (`0` vi phạm `script-src`); `DOMParser.parseFromString` bị chặn `TrustedHTML` | `0` | `2` | `2` (`DOMParser parseFromString`) | **PARTIAL — Nguyên nhân duy nhất là `DOMParser` sink dưới Trusted Types, không phải `script-src` hay DOM mutation** |
| **C2 — Combined CSP + TT** | `/giangvien/Teaching/MiddleCourseMarkInput/2026-2027.1.DEMO01.001/` | Như C1 | Blink Isolated World | Mở modal nhập điểm bước 1 hoàn chỉnh (không gọi `DOMParser` khi khởi tạo) | `0` | `0` | `0` | **PASS (bước khởi tạo; đọc `.xlsx` & lưu đa cột vẫn gọi `DOMParser`)** |
| **D — UI Regression** | `Home/Index`, `CourseList`, `MiddleCourseMarkInput` (1440×900 & 390×844) | Như A1 | Blink Isolated World | Đầy đủ semester switcher, badge ok/warn, CourseList bộ môn, TSV → `Xem trước →` (`MSSV (File)` / `MSSV (UMS)`), mobile `vw=390 / boxWidth=362 / scrollWidth=390`, 0 lưu | `0` | `0` | `0` | **PASS** |
| **E — Network Isolation** | Toàn phiên A–D + Clobber | Toàn bộ route `**/*` | — | `syntheticGets: 25`, **`postRequests: 0`**, **`externalRequests: 0`** | — | — | — | **PASS** |

### 4.3. Hướng dẫn kiểm thử MV3 đầy đủ trên Chrome/Chromium thực (ngoài container)
Để đóng trạng thái `NOT TESTED` của vòng đời MV3 service worker + `chrome.action.onClicked` và xác nhận hành vi Trusted Types của Chrome Extension content script thật:
1. Giải nén `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` vào thư mục cục bộ (xác nhận SHA-256 ZIP trước khi giải nén).
2. Khởi chạy **full Chrome / Chromium** với `--headless=new` (hoặc cửa sổ thực) kèm `--load-extension=<dir>` và `--disable-extensions-except=<dir>`, chặn mọi POST qua proxy/interceptor cục bộ.
3. Mở trang synthetic trả về header Scenario A, B, C; bấm thật biểu tượng Extension (hoặc kích hoạt `chrome.action.onClicked` từ service worker DevTools) để xác minh cả bước `chrome.scripting.executeScript` lẫn xem full Chrome có miễn trừ `DOMParser.parseFromString` cho `chrome-extension://` isolated world dưới `require-trusted-types-for 'script'; trusted-types` hay không.

---

## 5. AUD-33.4 — Security Boundary & Page Interaction

Đã kiểm tra cả tĩnh (`tests/p33-mv3-boundary.test.mjs`) lẫn động trong Chromium 155 Blink Isolated World trên fixture đối kháng `/giangvien/Home/Clobber`:

- **Cách ly giữa Isolated World và Page World:**
  - `worldProbe.hasPageMarker === false`: biến `window.__PAGE_MARKER__` ở page world vô hình trong isolated world.
  - `addedPageWindowGlobals === []`: extension không ghi bất kỳ thuộc tính toàn cục hay dữ liệu nhạy cảm nào ra `window` của page world.
  - `mainWorldFnCalled === false`: không dựa vào hay gọi hàm JS `window.teaching_NhapCauHinhDiem` ở page world.
  - `defaultTtPolicyCreated === false`: không tạo Trusted Types default policy trên page world.
  - Truy cập `window.*` duy nhất trong toàn bộ 3,388 dòng core là `window.open(ALLOWED_ORIGIN + "/giangvien/Teaching/CourseList", "_blank", "noopener,noreferrer")`.
- **Chống DOM Clobbering & xác thực DOM dùng chung:**
  - Các helper nội bộ (`qs`, `qsa`, `ce`, `mkModal`, `extractUmsFormRows`, `buildMarkInputPayload`) đều là biến `const` trong phạm vi closure IIFE, kiểm tra sự tồn tại của form/input trước khi thao tác, và miễn nhiễm với phần tử `<a id="qs" name="qs">` hay `<img id="createElement">` trên trang.
  - **Ghi nhận hardening mức thấp (backlog cho bản phát hành kế tiếp, không sửa trong AUD-33):** tại `src/core/ums-grade-helper.js:461` (`mkSemesterSwitcher`), lời gọi `f.requestSubmit ? f.requestSubmit(sb || undefined) : f.submit()` có thể bị form-control shadowing nếu DOM `#formThietLapHocKy` chứa `<input name="requestSubmit">` hoặc `<input name="submit">`; có thể cứng hóa bằng `HTMLFormElement.prototype.requestSubmit.call(f, ...)` trong một đợt cập nhật tính năng về sau.

---

## 6. AUD-33.5 — Quyết Định Kiến Trúc Trusted Types (Tách Biệt 5 Lớp)

| Thành phần | Trạng thái dưới CSP `script-src 'self'` | Trạng thái dưới Trusted Types (`require-trusted-types-for 'script'; trusted-types`) | Kết luận kiến trúc |
| --- | --- | --- | --- |
| **1. Bookmarklet `javascript:` bootstrap** | **FAIL (CSP Block)** — bị chặn tại điều hướng `javascript:` | **FAIL (TT Block)** — Chromium yêu cầu `TrustedScript` cho `javascript:` URL | Không thể hoạt động nếu UMS bật `script-src 'self'` hoặc Trusted Types; giữ `Bookmarklet LTS = NO-GO` |
| **2. Bookmarklet `DOMParser` runtime** | **N/A** (không chạy qua bước bootstrap dưới `script-src 'self'`; PASS nếu có `'unsafe-inline'`) | **FAIL (TT Block)** — `DOMParser.parseFromString` bị chặn `TrustedHTML` (đã xác minh AUD-32C) | Cùng chịu ràng buộc `TrustedHTML` trên Document |
| **3. Extension MV3 isolated world (injection & JS runtime)** | **PASS** *(Blink Isolated World đã xác minh; vòng đời `chrome.action.onClicked` = `NOT TESTED` do `chrome-headless-shell`)* | **PASS (JS execution)** — chạy trong isolated world, không cần `'unsafe-inline'`/`'unsafe-eval'` hay default policy *(vòng đời `chrome.action.onClicked` = `NOT TESTED`)* | **Khuyến nghị Chrome Extension MV3 là kênh cài đặt chính**; giữ Bookmarklet làm kênh phụ chỉ cho môi trường CSP cho phép `javascript:` |
| **4. Extension `DOMParser` & HTML/XML parsing** | **PASS** | **PARTIAL / BLOCKED trong Blink Isolated World** — cả `parseFromString(html, "text/html")` lẫn `parseFromString(xml, "application/xml")` đều chạm `TrustedHTML` sink trên Document *(miễn trừ riêng của full Chrome MV3 nếu có = `NOT TESTED`)* | **Không** chuyển sang `MAIN` world và **không** tạo `default` Trusted Types policy trên page world. Nếu UMS bật Trusted Types trong tương lai, hướng giải pháp ít quyền nhất là parser thuần JS không dùng `DOMParser` cho 5 điểm đọc HTML/XML nội bộ (hoặc offscreen document thuộc origin extension), không thêm quyền mạng mới |
| **5. Extension UI rendering** | **PASS** | **PASS** (`0` vi phạm Trusted Types — chỉ dùng `createElement`, `textContent`, `createElementNS`) | Đạt chuẩn an toàn Trusted Types sẵn có |

---

## 7. AUD-33.6 — Kiểm Định Tổng Thể, Danh Sách Tệp & Artifact Hashes

### Danh sách tệp thay đổi trong AUD-33
- **Cập nhật tài liệu:** `docs/audit/AUD-32C-REPORT.md` (Addendum Mục 8 + sửa bảng P0-04), `docs/audit/AUD-31-REPORT.md` (cập nhật Mục 13 Addendum), `CHANGELOG.md` (đối soát P0-04 ở mục `v2026.12.27.0554`).
- **Tạo mới:** `tests/p33-mv3-boundary.test.mjs` (3 test hồi quy MV3 execution world, security boundary & đối soát P0-04), `docs/audit/AUD-33-REPORT.md`.
- **Không sửa đổi:** mã nguồn sản phẩm, `version.json`, `package.json`, `package-lock.json`, `docs/latest.json`, `docs/NhapDiem_v2026.12.27.0554_Bookmarklet.js`.

### Kết quả lệnh xác minh AUD-33.6
- `npm ci --no-audit --no-fund`: **PASS**, `package-lock.json` SHA-256 bất biến (`119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82`).
- `npm audit --omit=dev`: **`found 0 vulnerabilities`**.
- `npm test`: **`81` pass, `0` fail, `0` skip** (`78` baseline + `3` test mới trong `tests/p33-mv3-boundary.test.mjs`).
- `npm run build` & `npm run verify`: **PASS** (MV3 `["activeTab", "scripting"]`, `0` `eval`/`new Function`, ZIP extraction + CRC32 + DOS timestamps khớp 100%).
- **Build #1 === Build #2 === `docs/` (hash artifact khớp baseline `0554` đã xác nhận trên CI Run #10 `52062172842` và CI Run #11 `52088824482`):**
  - `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` (`64,834` chars, headroom `702`): `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465`
  - `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` (`66,462` bytes): `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189`

---

## 8. Addendum — GitHub Closeout CI Run #11 & Phân Tách Run #10 / Run #11 (AUD-34.1)

Phần bổ sung này giữ nguyên toàn bộ lịch sử báo cáo AUD-33 gốc (Mục 1–7) và phân tách rõ hai lần chạy GitHub Actions CI:

| Lần chạy CI | Commit trên `main` | Phạm vi | Số lượng tests | Trạng thái |
| --- | --- | --- | --- | --- |
| **CI Run #10** [`52062172842`](https://github.com/rinaheart/tdytools-ums-grade-helper/actions/runs/52062172842) | [`7f81d22c53645f86b04b8fa8675ac5616e0d5796`](https://github.com/rinaheart/tdytools-ums-grade-helper/commit/7f81d22c53645f86b04b8fa8675ac5616e0d5796) | Baseline AUD-32C (không bao gồm 3 test mới của AUD-33) | **`78/78` PASS** (`0` fail, `0` skip) | `SUCCESS` |
| **CI Run #11** [`52088824482`](https://github.com/rinaheart/tdytools-ums-grade-helper/actions/runs/52088824482) | [`82470d06c94a18162bc524409419ae7c7f5ea6a7`](https://github.com/rinaheart/tdytools-ums-grade-helper/commit/82470d06c94a18162bc524409419ae7c7f5ea6a7) | Closeout AUD-33 (bao gồm `tests/p33-mv3-boundary.test.mjs`) | **`81/81` PASS** (`0` fail, `0` skip) | `SUCCESS` |

Chi tiết xác nhận trên **CI Run #11 (`52088824482`)**:
- **Commit:** [`82470d06c94a18162bc524409419ae7c7f5ea6a7`](https://github.com/rinaheart/tdytools-ums-grade-helper/commit/82470d06c94a18162bc524409419ae7c7f5ea6a7)
- **Trạng thái:** **`SUCCESS`**
- **`npm test`:** **`81/81` PASS**, `0` fail, `0` skip
- **`npm audit --omit=dev`:** `0 vulnerabilities`
- **Lockfile (`package-lock.json`):** SHA-256 bất biến (`119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82`)
- **Build #1 / #2 deterministic:** SHA-256 trùng khớp byte-for-byte với baseline `v2026.12.27.0554`:
  - `NhapDiem_v2026.12.27.0554_Bookmarklet.js`: `64,834` chars, SHA-256 `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465`
  - `TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip`: `66,462` bytes, SHA-256 `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189`

