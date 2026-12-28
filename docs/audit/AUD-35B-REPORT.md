# AUD-35B Audit Report — Extended Phase 2 Preflight, Hardened Telemetry/Runtime Isolation, Trusted Types Matrix, MV3 Lifecycle Soak & Stress Campaign

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Product Baseline**: `v2026.12.27.0554` *(bất biến — không sửa `src/`, `version.json`, root `package.json`, root `package-lock.json`, root `.gitignore`, `scripts/`, `.github/workflows/`, `preview/` hay artifact phân phối)*
- **Runtime Toolchain**: Node.js `v22.24.0`, Playwright `1.66.1`, bundled Chrome for Testing `161.0.8219.4` (`--headless-new`, `channel: "chromium"`)
- **0-POST Safety Policy**: **ENFORCED & VERIFIED (`0` POST attempts across all real-Chromium campaigns; `DOMParser` call site `3166` permanently `NOT TESTED`)**
- **Campaign Verdict**:
  - **Harness Hardening (P0 Runtime Path Isolation + Fail-Closed Egress Gate + 1-to-1 Proxy Correlation)**: **`PASS`**
  - **Phase 2 Automated Read-Only Preflight (Scenarios A/B/C/D)**: **`PASS`** *(automated `--headless-new` preflight)*
  - **DOMParser & Trusted Types Real-Chromium Matrix (Main World vs Extension Isolated World)**: **`PASS`** *(with major empirical finding distinguishing Main World Bookmarklet vs MV3 Isolated World)*
  - **5-Cycle MV3 Service Worker Idle Soak (`5 x 42s`, 0 keep-alive)**: **`PASS (OBSERVED)`** *(with critical CDP auto-attach finding; uninstrumented idle stop & toolbar wake-up remain `BLOCKED / NOT TESTED`)*
  - **Long-Run Stress, 10k-Event Benchmark, Fault Injection & Responsive/A11y Audit**: **`PASS`**
  - **Full Human Headed Phase 2 (`chrome.action.onClicked` toolbar click + Branded Chrome smoke)**: **`BLOCKED`** *(container has no X11/Wayland `$DISPLAY` — never faked)*

---

## M1. Phân loại Bằng chứng (Evidence Taxonomy)

Để bảo toàn tính trung thực tuyệt đối của báo cáo audit, toàn bộ kết quả dưới đây được tách rạch ròi thành 5 lớp bằng chứng không trộn lẫn:

| Lớp bằng chứng | Phạm vi & Công cụ | Những gì chứng minh được | Những gì **KHÔNG** chứng minh được |
| --- | --- | --- | --- |
| **1. Unit / In-Memory Self-Check** | `probe:telemetry` (`44/44`), `H4` 10k-event benchmark | Hợp đồng metric, fail-closed gate, 1-to-1 correlation, path isolation, hiệu năng phân loại | Hành vi trình duyệt Chromium thật hoặc MV3 runtime |
| **2. Real Loopback Proxy Probe** | `probe:proxy`, `fault-02` port conflict | Reject HTTP `403` & CONNECT `403` trên `127.0.0.1`, header `X-AUD35-Proxy-Request-Id`, `0` forwarding code path | Tường lửa gói tin tầng OS (chỉ application-layer) |
| **3. Real Chromium Integration (`--headless-new`)** | Chrome `161.0.8219.4`: `phase1`, `sw-canary`, `phase2-preflight`, `domparser-tt`, `mv3-soak`, `soak-stress` | Thực thi thật trong Blink/V8/MV3, CSP/Trusted Types, Layer 1+2 isolation, 1-to-1 E2E proxy ID, DOM clobbering, responsive/A11y | Click thật nút toolbar có GUI (`chrome.action.onClicked`), Branded Chrome, idle stop không gắn CDP |
| **4. Static Security & Baseline Verification** | `src/` grep audit, `npm test` (`86/86`), `npm run verify`, `npm audit --omit=dev`, 2x deterministic build, SHA-256 | Không có `eval`/`innerHTML`, quyền MV3 tối giản, bất biến artifact `0554` | Tương tác UMS Production thật |
| **5. `BLOCKED` / `NOT TESTED`** | Headed GUI (`headless: false`), `chrome.action.onClicked`, `DOMParser` call site `3166`, Branded Google Chrome manual smoke, Live UMS Production POST | Ghi nhận thẳng thắn các rào cản môi trường & chính sách 0-POST | Không được suy diễn là `PASS` |

---

## M2. Khắc phục P0 — Cách ly Runtime Artifacts ngoài Repository (`runtime-paths.mjs`)

### M2.1. Kiến trúc triển khai

- Tạo module trung tâm `tools/aud35-harness/runtime-paths.mjs`:
  - Thư mục gốc mặc định: `<os.tmpdir()>/tdytools-aud35-runtime` (hỗ trợ tùy biến qua `AUD35_RUNTIME_DIR`).
  - `assertPathOutsideRepo()` phân giải symlink (`fs.realpathSync`) và **ném lỗi cưỡng bức** nếu đường dẫn nằm trong hoặc trùng `REPO_ROOT`, `HARNESS_ROOT`, `.profile/`, `reports/` hay `dist/`. Không bao giờ fallback âm thầm vào trong repo.
  - `createCampaignRuntime({ campaign, runId, runtimeDir })` cấp `runId` duy nhất mỗi lần chạy và tách riêng `profiles/`, `reports/`, `fixtures/`, `traces/` theo chiến dịch (`phase1`, `phase2/A..D`, `sw-canary/probe-a`, `sw-canary/probe-b`, `domparser-tt`, `mv3-soak`, `soak-stress`).
  - `cleanupProfileDir()` dọn thư mục Chromium profile sau `context.close()` (bảo toàn `reports/` & `fixtures/`) và từ chối xóa mọi đường dẫn ngoài `profilesRoot`.
- Di chuyển toàn bộ caller sang `runtime-paths.mjs`: `phase1-probe.mjs`, `phase2-runner.mjs`, `sw-proxy-canary.mjs`, `phase2-preflight-campaign.mjs`, `domparser-tt-matrix.mjs`, `mv3-lifecycle-soak.mjs`, `soak-stress-campaign.mjs`.

### M2.2. Kiểm chứng bất biến thư mục legacy trong repo (`0` byte bị ghi thêm/sửa/xóa)

Snapshot trước và sau toàn bộ chiến dịch `AUD-35B-MEGA-SOAK` (hơn 30 lượt mở/đóng Chromium thật):
- `tools/aud35-harness/.profile/`: **`432` files**, digest SHA-256 **`4f46c3dbc1e30a3771e4ac670710d656b9aacad50e350cd26ecd2034f13e4b1a`** — **khớp 100%, `0` file thêm/sửa/xóa**.
- `tools/aud35-harness/reports/`: **`6` files** — **khớp 100% SHA-256 & kích thước, `0` byte thay đổi**.
- Tự kiểm chứng độc lập trong `telemetry-selfcheck.mjs` (`case-38` → `case-44`, `7/7 PASS`).

---

## M3. Khắc phục P0 — Fail-Closed Egress Gate, Proxy Lifecycle & 1-to-1 Request-Id Correlation

### M3.1. Các lỗ hổng đã đóng

1. **Fail-Closed `evaluateEgressSafetyGate(metrics, options)`**:
   - Chỉ khi `options && options.proxyForwardingCodePath === false` (boolean strict) thì `noProxyForwardingPath` mới `true`.
   - Bỏ sót `options`, truyền `{}`, `undefined`, `null`, `true`, `"false"`, hoặc `0` đều **FAIL** ngay lập tức.
2. **Trạng thái Lifecycle Proxy bắt buộc (`PROXY_STATES`)**:
   - `proxy/deny-all-proxy.mjs` cung cấp `getState()` (`NOT_STARTED | STARTED | STOPPED | START_FAILED | LOGS_UNAVAILABLE`) và `getRuntimeSnapshot()` (`{ instanceId, state, host, port, boundLoopback, hasForwardingCodePath: false, startError }`).
   - `inspectProxyRuntimeState(proxy)` trong `routing.mjs` không bao giờ suy diễn mảng log rỗng (`[]`) là proxy đang hoạt động nếu trạng thái là `NOT_STARTED` / `START_FAILED`, `boundLoopback !== true`, hoặc thiếu metadata `hasForwardingCodePath` (`NOT_VERIFIED`, không ép sang `false`).
3. **Tương quan 1-đối-1 bằng `X-AUD35-Proxy-Request-Id`**:
   - Mỗi yêu cầu HTTP hoặc CONNECT bị `deny-all-proxy.mjs` từ chối sinh một mã duy nhất `aud35-<instanceId>-<http|connect>-<seq>`, ghi vào bản ghi log (`entry.requestId`) và trả trong header `X-AUD35-Proxy-Request-Id`.
   - `classifyNonSyntheticResponses()` kiểm tra tập `usedProxyLogIndices` và tính duy nhất của `requestId` trong `proxyHttpLog`. Mỗi bản ghi proxy `DENIED_403` chỉ được xác thực **tối đa 1 response** (phải khớp đồng thời `status === 403`, `X-AUD35-Proxy: deny-all`, `requestId` duy nhất, `method`, `URL`, và `hasForwardingCodePath === false`). Mọi tái sử dụng, thiếu ID, sai ID, sai URL/method, hoặc trùng ID đều rơi vào `ambiguousProxyResponses` → `NOT VERIFIED` & gate `FAIL`.

### M3.2. Kết quả kiểm chứng

- `npm --prefix tools/aud35-harness run probe:proxy`: **`PASS`** (HTTP `403` + `aud35-...-http-1`, CONNECT `403` + `aud35-...-connect-2`, `uniqueRequestIds: true`, `runtimeSnapshotValid: true`, `noForwardingCodePath: true`).
- `npm --prefix tools/aud35-harness run probe:telemetry`: **`44/44 PASS`** (`aud35a-telemetry-selfcheck-v4`: `21` ca nền + `16` ca adversarial gate/lifecycle/1-to-1 correlation + `7` ca runtime path isolation).
- Real Chromium E2E (`fault-01-real-chromium-e2e-proxy-1to1`): 2 lượt điều hướng liên tiếp tới cùng URL `http://e2e-proxy-corr.invalid/step-1` trả hai `requestId` khác biệt (`aud35-...-http-1` và `aud35-...-http-3`), `corroboratedCount: 2`, `ambiguousCount: 0`, `remoteNonProductionResponses: 0` → **`PASS`**.

---

## M4. Phase 2 Scenario A / B / C / D — Automated Read-Only Preflight (`probe:phase2-preflight`)

Chạy trên Chromium `161.0.8219.4` (`--headless-new`), unpacked extension `dist/extension` (`v2026.12.27.0554`), mỗi kịch bản mở context & profile cô lập ngoài repo, Layer 1 allowlist + Layer 2 deny-all proxy + `--host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"`:

| Kịch bản | Entry URL & CSP Policy | Preflight (`--headless-new`) | Sub-fetch GET allowlist | Negative probe (`blocked.invalid`) | Proxy hits & POST | Egress Gate | Human Toolbar Click (`chrome.action.onClicked`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **A** | `MiddleCourseMarkInput/...` — Strict CSP (No TT) | **`PASS`** | `5/5` (`200`, fixture khớp) | `ABORTED` | `0` HTTP / `0` CONNECT / `0` POST | **`PASS`** | **`BLOCKED`** *(thiếu `$DISPLAY`)* |
| **B** | `MiddleCourseMarkInput/...` — `require-trusted-types-for 'script'` | **`PASS`** | `5/5` (`200`, fixture khớp) | `ABORTED` | `0` HTTP / `0` CONNECT / `0` POST | **`PASS`** | **`BLOCKED`** *(thiếu `$DISPLAY`)* |
| **C** | `CourseList` — `require-trusted-types-for 'script'; trusted-types 'none'` | **`PASS`** | `5/5` (`200`, fixture khớp) | `ABORTED` | `0` HTTP / `0` CONNECT / `0` POST | **`PASS`** | **`BLOCKED`** *(thiếu `$DISPLAY`)* |
| **D** | `https://example.com/` — `default-src 'none'; base-uri 'none'` | **`PASS`** | `0` *(blank origin)* | `ABORTED` | `0` HTTP / `0` CONNECT / `0` POST | **`PASS`** | **`BLOCKED`** *(thiếu `$DISPLAY`)* |

- Synthetic read-only XLSX (`synthetic-aud35-read-only.xlsx`) được tạo trong `runtime.fixturesDir` ngoài repo, xác nhận ZIP magic `504b0304`.
- Toàn bộ 4/4 kịch bản đạt `0` console error, `0` page error, `0` remote response, và đăng ký thành công `chrome-extension://acpmpdjhdhppehjfcofhdeicbhiphlml/background.js`.

---

## M5. Ma trận thực nghiệm `DOMParser` & Trusted Types trên Chromium `161.0.8219.4` (`probe:domparser-tt`)

Sử dụng dữ liệu XML thật giải nén từ `writeSyntheticXlsxFixture()` (`xl/workbook.xml`, `xl/worksheets/sheet1.xml`, `xl/sharedStrings.xml`), HTML tổng hợp cho `MiddleCourseMark` & `MiddleCourseMarkInput`, và một **test-only isolated-world MV3 probe extension** tạo tạm ngoài repo (không sửa product extension `0554`, **tuyệt đối không tạo Trusted Types `default` policy**).

### M5.1. Ma trận thực nghiệm Main World (Bookmarklet) vs Extension Isolated World (MV3 Extension)

| Call site & MIME | Bối cảnh | Scenario A (No TT) | Scenario B (`require-trusted-types-for 'script'`) | Scenario C (`...; trusted-types 'none'`) |
| --- | --- | --- | --- | --- |
| **`1170` (`application/xml`, XLSX)** | **Page Main World** — raw string | **`OK`** (`workbook`, `sheet1`, `sharedStrings`, BOM) | **`TypeError`** (`This document requires 'TrustedHTML' assignment.`) | **`TypeError`** (`This document requires 'TrustedHTML' assignment.`) |
| **`1170` (`application/xml`, XLSX)** | **Page Main World** — named test `TrustedHTML` | **`OK`** | **`OK`** (`rootTag: workbook`) | **`TypeError`** (`createPolicy` bị chặn bởi `trusted-types 'none'`) |
| **`1170` (`application/xml`, XLSX)** | **Extension Isolated World** — raw string | **`OK`** | **`OK`** *(miễn trừ page CSP)* | **`OK`** *(miễn trừ page CSP)* |
| **`1408` (`text/html`, `scanSingleClass`)** | **Page Main World** — raw string | **`OK`** (`5` rows, `5` weight inputs) | **`TypeError`** (`TrustedHTML` required) | **`TypeError`** (`TrustedHTML` required) |
| **`1408` (`text/html`, `scanSingleClass`)** | **Page Main World** — named test `TrustedHTML` | **`OK`** | **`OK`** | **`TypeError`** (`createPolicy` bị chặn) |
| **`1408` (`text/html`, `scanSingleClass`)** | **Extension Isolated World** — raw string | **`OK`** | **`OK`** *(miễn trừ page CSP)* | **`OK`** *(miễn trừ page CSP)* |
| **`2479` (`text/html`, `prefetchColumn`)** | **Page Main World** — raw string | **`OK`** (`5` sinhvien, `5` `.input-diem`) | **`TypeError`** (`TrustedHTML` required) | **`TypeError`** (`TrustedHTML` required) |
| **`2479` (`text/html`, `prefetchColumn`)** | **Page Main World** — named test `TrustedHTML` | **`OK`** | **`OK`** | **`TypeError`** (`createPolicy` bị chặn) |
| **`2479` (`text/html`, `prefetchColumn`)** | **Extension Isolated World** — raw string | **`OK`** | **`OK`** *(miễn trừ page CSP)* | **`OK`** *(miễn trừ page CSP)* |
| **`3166` (`text/html`, pre-save)** | Tất cả | **`NOT TESTED`** *(0-POST policy)* | **`NOT TESTED`** *(0-POST policy)* | **`NOT TESTED`** *(0-POST policy)* |

### M5.2. Các phát hiện kỹ thuật quan trọng từ Ma trận F

1. **Khác biệt bản chất giữa Bookmarklet (Main World) và MV3 Extension (Isolated World)**:
   - Trên Chromium `161.0.8219.4`, `DOMParser.parseFromString()` trong **Page Main World** yêu cầu `TrustedHTML` cho **cả `application/xml` lẫn `text/html`** khi trang bật `require-trusted-types-for 'script'`. Do đó **Bookmarklet v1 có nguy cơ không tương thích tại các callsite `DOMParser` sử dụng raw string khi trang áp dụng Trusted Types enforcement và không có default policy phù hợp** (trên UMS Production thực tế: `NOT VERIFIED`). Không tạo default policy để lách CSP và không hạ thấp enforcement để làm test PASS.
   - Ngược lại, **MV3 Extension content script chạy trong `ISOLATED` world** (đúng cách `background.js:41` inject `content.js` mà không đặt `world: "MAIN"`) **vượt qua an toàn cả Scenario B lẫn Scenario C (`trusted-types 'none'`) với raw string mà không cần bất kỳ Trusted Types default policy nào**.
2. **Phân loại lỗi rõ ràng**: Malformed XML trả `<parsererror>` (`XML_PARSERERROR`), invalid MIME trả `INVALID_MIME_TYPE_ERROR`, DTD/`<!ENTITY` bị chặn trước khi parse (`dtdEntityPrecheckRejected: true`), và **0 yêu cầu mạng subresource rò rỉ** (`inertSubresourceLeakAttemptCount: 0`) ngay cả khi HTML đưa vào `DOMParser` chứa `<img src="https://inert-parse-*.invalid/leak.png">`.

---

## M6. MV3 Service Worker 5-Cycle Idle Soak (`probe:mv3-soak`) & Đánh giá Bảo mật Sản phẩm

### M6.1. Kết quả 5 chu kỳ Idle Soak độc lập (`5 x 42,000ms`, tổng `~210s`)

Mỗi chu kỳ mở một Chromium context độc lập với profile ngoài repo, xác nhận `chrome-extension://acpmpdjhdhppehjfcofhdeicbhiphlml/background.js`, điều hướng tới synthetic UMS, sau đó dừng **100%** mọi tương tác (`0` `worker.evaluate()`, `0` DevTools, `0` extension API) và lắng nghe thụ động `42,000ms` (gỡ listener `sw.off("close")` nghiêm ngặt trước `context.close()` để tránh dương tính giả khi teardown):

| Chu kỳ | Thời lượng quan sát (`ms`) | Keep-alive | `terminatedDuringIdle` | `activeSwCountAtEndOfIdle` | `respawnedDuringIdle` | Egress Gate | Toolbar Wake-up |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Cycle 1 | `42,001` | `0` | `false` | `1` | `false` | **`PASS`** | **`BLOCKED / NOT TESTED`** |
| Cycle 2 | `42,002` | `0` | `false` | `1` | `false` | **`PASS`** | **`BLOCKED / NOT TESTED`** |
| Cycle 3 | `42,001` | `0` | `false` | `1` | `false` | **`PASS`** | **`BLOCKED / NOT TESTED`** |
| Cycle 4 | `42,001` | `0` | `false` | `1` | `false` | **`PASS`** | **`BLOCKED / NOT TESTED`** |
| Cycle 5 | `42,001` | `0` | `false` | `1` | `false` | **`PASS`** | **`BLOCKED / NOT TESTED`** |

- **Phát hiện quan trọng về CDP Instrumentation**: Mặc dù harness gọi `0` lệnh giữ sống, cả 5/5 chu kỳ đều ghi nhận `activeSwCountAtEndOfIdle === 1` sau `42s` vì **Playwright `BrowserContext` tự động gắn CDP (`Target.setAutoAttach`) lên target Service Worker**, và trong Chromium một phiên CDP đang gắn sẽ tạm hoãn bộ đếm 30s idle-stop của MV3 Service Worker.
- **Hệ quả trung thực**: Không thể và **không được** tuyên bố MV3 idle-stop / cold wake-up là `PASS` chỉ từ Playwright CDP; hạng mục này phải được xác minh thủ công trên **Branded Google Chrome có GUI mà không mở DevTools/CDP**.

### M6.2. Kiểm toán Bảo mật Sản phẩm & Các Open Findings (`v2026.12.27.0554` bất biến)

Kiểm toán tĩnh toàn bộ `src/core/ums-grade-helper.js`, `src/adapters/extension/background.js`, và `dist/extension/manifest.json`:
- **Điểm mạnh đã xác nhận**:
  - Quyền manifest tối giản tuyệt đối: chỉ `["activeTab", "scripting"]`; `0` `host_permissions`, `0` `cookies`, `0` `tabs`, `0` `webRequest`, `0` `externally_connectable`.
  - `0` lời gọi `eval()`, `new Function()`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write()`, `postMessage()`.
  - Kiểm tra exact origin `ALLOWED_ORIGIN = "https://cd.huemed-univ.edu.vn"` tại `background.js:7`, `ums-grade-helper.js:1322`, `3375`.
  - `background.js:30` đăng ký `chrome.action.onClicked.addListener` đồng bộ ở top-level, không giữ trạng thái mutable toàn cục.
- **OPEN FINDING #1 (P2 — Deferred to post-0554 release): DOM Clobbering tại `src/core/ums-grade-helper.js:461`**:
  - Mã hiện tại: `f.requestSubmit ? f.requestSubmit(sb || undefined) : f.submit();`
  - **Bằng chứng tái hiện trên Chromium thật `161.0.8219.4`** (`domparser-tt-matrix.mjs`, `e.preventDefault()`, `0` POST):
    - Khi form chứa `<input name="requestSubmit">` hoặc `<input id="requestSubmit">`: `typeof form.requestSubmit === "object"` (truthy `HTMLInputElement`) → biểu thức baseline dòng 461 ném **`TypeError: form.requestSubmit is not a function`** và không kích hoạt sự kiện submit.
    - Giải pháp đã kiểm chứng trên Chromium thật: `HTMLFormElement.prototype.requestSubmit.call(form, submitBtn)` vượt qua hoàn toàn DOM clobbering (`prototypeMitigationError: null`, `prototypeFiredSubmitEvent: true`, `prototypePreservedSubmitter: true`).
  - **Lý do chưa sửa trong AUD-35B**: `v2026.12.27.0554` là baseline bất biến và root test `tests/p34-aud34-reconciliation.test.mjs:24` cố định dòng 461; bản vá sẽ được đưa vào vòng phát hành kế tiếp sau `0554`.
- **OPEN FINDING #2 (P2 — Cosmetic UX): Ephemeral `setTimeout(4200)` trong `src/adapters/extension/background.js:21-24`**:
  - `showWrongSiteBadge(tabId)` dùng `setTimeout` 4.2s trong bộ nhớ để xóa badge `"!"`. Nếu MV3 SW bị dừng trước mốc 4.2s, badge `"!"` trên tab sai origin sẽ không tự xóa cho đến khi tab điều hướng hoặc người dùng bấm lại trên UMS. Không có rủi ro bảo mật.

---

## M7. Stress Campaign, 10k-Event Benchmark, Fault Injection & UI/A11y Audit (`probe:stress`)

Chạy một lượt toàn diện trên Node `22.24.0` + Chrome `161.0.8219.4` (`aud35b-soak-stress-v1`, **`overallStatus: "PASS"`**):

| Hạng mục | Khối lượng & Phạm vi | Kết quả | Chỉ số đo đạc |
| --- | --- | --- | --- |
| **H1 — Phase 1 Repeat 5x** | 5 lần `runPhase1Verification({ headlessNew: true })` tuần tự độc lập | **`5/5 PASS`** | 5 `runId` duy nhất, `egressGate=true`, `0` POST, `0` proxy hit |
| **H2 — SW Canary Repeat 5x** | 5 lần `runServiceWorkerProxyCanary` (Probe A + Probe B = 10 contexts) | **`5/5 PASS`** | 5/5 Probe A `PASS`, 5/5 Probe B `CONNECT`+`HTTP` `DENIED_403` |
| **H3 — Preflight Repeat 2x** | 2 vòng đầy đủ A/B/C/D (`8` isolated Chromium contexts) | **`2/2 PASS`** | `8/8` kịch bản `PASS`, `0` rò rỉ trạng thái profile |
| **H4 — 10,000-Event Telemetry Stress** | `10,000` response events (page/SW/unknown, Prod/non-Prod, 1,000 cặp redirect 2-Request, 2,000 proxy 403 trùng URL + `50` POST dedup) | **`PASS`** | **`230 ms`**, heap delta `+10.62 MB`, RSS `216.72 MB`, tổng `4,500 + 1,500 = 6,000` (0 double-counting), `2,000/2,000` 1-to-1 correlation, sub-case thiếu log & thiếu 1 dòng log đều phát hiện chính xác |
| **H5 — Fault Injection Suite** | 5 kịch bản lỗi thực tế (E2E Chromium 1-to-1 proxy ID, port conflict `EADDRINUSE` → `START_FAILED`, browser launch failure, navigation timeout + mid-session close, malformed XLSX) | **`5/5 PASS`** | `5/5` bắt lỗi đúng hợp đồng, không mask trạng thái `NOT OBSERVED` |
| **Part J — Responsive & Basic DOM A11y Smoke** | `1440x900`, `390x844`, `360x800` trên synthetic UMS MarkInput & read-only `preview/index.html` (phục vụ in-memory qua Layer 1; Google Fonts bị abort bởi Layer 1) | **`PASS (SMOKE)`** | **`0 px` horizontal overflow** trên cả `6/6` tổ hợp, `0` JS error, `0` page error, `27/27` nút có nhãn (`unlabeledButtons: 0`), `<main>` & `lang` hợp lệ *(KHÔNG phải chứng nhận WCAG 2.2 AA đầy đủ: keyboard-only, focus order, screen reader, contrast, zoom/reflow và live overlay toolbar thật vẫn `NOT TESTED / BLOCKED`)* |

---

## M8. Toàn vẹn Hồi quy, Deterministic Build & Baseline `v2026.12.27.0554`

| Kiểm tra | Lệnh thực thi | Kết quả |
| --- | --- | --- |
| Harness Proxy Probe | `npm --prefix tools/aud35-harness run probe:proxy` | **`PASS`** |
| Harness Telemetry & Isolation Self-Check | `npm --prefix tools/aud35-harness run probe:telemetry` | **`44/44 PASS`** |
| Harness SW Proxy Canary | `PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright" npm --prefix tools/aud35-harness run probe:sw-canary` | **`PASS`** |
| Harness Phase 2 Preflight | `PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright" npm --prefix tools/aud35-harness run probe:phase2-preflight` | **`PASS`** |
| Harness DOMParser & TT Matrix | `PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright" npm --prefix tools/aud35-harness run probe:domparser-tt` | **`PASS`** |
| Root Test Suite (Zero Harness Auto-Discovery) | `npm test` | **`86/86 PASS`** (`0` fail, `0` skip) |
| Production Dependency Audit | `npm audit --omit=dev` | **`0 vulnerabilities`** |
| Build, Verify & Public Privacy Audit | `npm run build && npm run verify` | **`PASS`** |
| Deterministic Build Check (2x) | `TDY_DIST_DIR=.tmp_build2` & `.tmp_build3` vs `dist/` | **`MATCH 100%`** |
| Legacy Repo Artifact Integrity | `.profile/` (`432` files) & `reports/` (`6` files) vs pre-campaign snapshot | **`0 bytes changed`** |

### Bảng đối chiếu SHA-256 Baseline `v2026.12.27.0554`

| Artifact | Kích thước | SHA-256 | Trạng thái |
| --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` | `64,834` chars (headroom `702`) | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` | **MATCH 100%** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` | `66,462` bytes | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` | **MATCH 100%** |
| `package-lock.json` (root) | `19,388` bytes | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | **MATCH 100%** |

---

## M9. Hạng mục Chặn bởi Môi trường, Release Gates & Bước Tiếp theo

### Hạng mục còn `BLOCKED` / `NOT TESTED`

1. **Click thật nút toolbar (`chrome.action.onClicked`) trên Scenarios A/B/C/D**: `BLOCKED` (thiếu X11/Wayland `$DISPLAY`).
2. **MV3 Service Worker uninstrumented idle stop & cold toolbar wake-up**: `BLOCKED / NOT TESTED` (Playwright CDP auto-attach giữ SW sống qua 42s; cần chạy trên Chrome có GUI không mở DevTools).
3. **Branded Google Chrome manual smoke**: `BLOCKED` (không có GUI).
4. **`DOMParser` call site `3166` (`text/html`, pre-save)**: `NOT TESTED` *(vĩnh viễn theo chính sách 0-POST)*.
5. **Live overlay UI/A11y trên `cd.huemed-univ.edu.vn`**: `BLOCKED` (phụ thuộc toolbar click có GUI; mới kiểm chứng trực tiếp trên synthetic UMS + `preview/index.html`).

### Release Gates (Giữ nguyên bảo toàn)

- `P0-04 Live POST Write`: **`NOT VERIFIED`**
- `CourseList Write` / `MiddleCourseMarkInput Write` / `Bookmarklet LTS` / `Extension v2.0 Write Adapter`: **`NO-GO`**
- **Đề xuất vòng sau `v2026.12.27.0554`**:
  1. Chạy phiên headed thủ công trên máy có GUI (`npm --prefix tools/aud35-harness run phase2:a|b|c|d`) và Branded Chrome không gắn DevTools để chốt toolbar click & MV3 cold wake-up.
  2. Áp dụng bản vá `HTMLFormElement.prototype.requestSubmit.call` cho `src/core/ums-grade-helper.js:461` (Open Finding #1 — P2) trong phiên bản tiếp theo và cập nhật `tests/p34-aud34-reconciliation.test.mjs`.
