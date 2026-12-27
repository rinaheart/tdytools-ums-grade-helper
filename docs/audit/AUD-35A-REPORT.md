# AUD-35A Audit Report — Isolated Playwright Harness, Repository Hygiene & Telemetry Integrity

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Branch**: `main` (main-only workflow; không tạo branch, không rewrite lịch sử, không push)
- **Verified Published Head (`origin/main`)**: `24ad7a9a0b7e421081674166dce017017025efea` (`feat(harness): enhance telemetry metrics and instrumentation reporting`)
- **Predecessor Consolidated Commit**: `1b1d02f85cb9ee974c9efe5305b791ed65d53175`
- **Product Version**: `v2026.12.27.0554` (bất biến; không thay đổi `src/`, `version.json`, root `package.json`, root `package-lock.json`, root `.gitignore`, `scripts/`, `preview/` hay `.github/workflows/`)
- **Audit Scope**: Hoàn thiện hậu kỳ Phase 1 (`AUD-35A-CLEANUP v3`): ghi nhận chính xác lịch sử commit và trạng thái tracking Git thực tế của `tools/aud35-harness/.profile/` và `tools/aud35-harness/reports/`, chuẩn hóa ngữ nghĩa telemetry tách biệt toàn bộ HTTP response ngoài synthetic vs HTTP `2xx` thành công cùng `evaluateEgressSafetyGate`, bổ sung bộ tự kiểm chứng telemetry `8` ca độc lập (`telemetry-selfcheck.mjs`), tách bạch bằng chứng CI lịch sử vs xác minh cục bộ, và chốt ranh giới Phase 1 / Phase 2 trước khi sang Phase 2 thủ công.

---

## 1. Lịch sử Git Thực tế & Trạng thái Cleanup Tracking

### 1.1. Chuỗi commit lịch sử liên quan trên `main`

| Commit | Trạng thái CI GitHub (đã xác minh) | Vai trò / Ghi nhận |
| --- | --- | --- |
| `db720349c41e91d74055bcf74e97fc67436c8b48` | Run #12 (`52096571811`) — `SUCCESS` (`85/85` tests) | Baseline lịch sử AUD-34 trước Phase 1. |
| `d5ddce75` | *(commit trung gian)* | Commit trung gian sau baseline `db720349` trên `main`. |
| `1b1d02f85cb9ee974c9efe5305b791ed65d53175` | Run `52123709615` — `SUCCESS` (`86/86` tests) | Consolidated commit (`167` file thay đổi), bao gồm: cập nhật `docs/audit/AUD-34-REPORT.md`, harness `tools/aud35-harness/**`, thay đổi Preview có thêm test `parseStoredBool` (`86` tests), và **đã đưa vào Git tracking `142` profile files dưới `tools/aud35-harness/.profile/` + `5` runtime report files dưới `tools/aud35-harness/reports/`**. |
| `24ad7a9a0b7e421081674166dce017017025efea` | Run `52130798073` — `SUCCESS` (`86/86` tests) | `feat(harness): enhance telemetry metrics and instrumentation reporting` — bổ sung telemetry v2 và bản thảo đầu của `AUD-35A-REPORT.md`, **nhưng vẫn CHƯA gỡ tracking `tools/aud35-harness/.profile/` và `tools/aud35-harness/reports/` khỏi Git index**. |
| *(Pending local corrective commit — CHƯA tạo trong Git)* | **Chưa có CI run** (chưa commit / chưa push) | Đề xuất commit `fix(audit): finalize harness cleanup and egress telemetry` trên checkout Git thật: (1) chạy `git rm -r --cached` gỡ tracking `.profile/` và `reports/`, (2) hoàn thiện ngữ nghĩa telemetry v3 + `telemetry-selfcheck.mjs`, (3) cập nhật `docs/audit/AUD-35A-REPORT.md`. |

### 1.2. Trạng thái Git Tracking thực tế của Runtime Artifacts

- Tại `HEAD` đã công bố (`24ad7a9a0b7e421081674166dce017017025efea`), **`tools/aud35-harness/.profile/` và `tools/aud35-harness/reports/` VẪN ĐANG ĐƯỢC GIT TRACKING** (từ commit `1b1d02f8`: `142` profile files + `5` runtime report files; cần đếm lại thực tế trên checkout Git bằng `git ls-files`).
- **Lý do chưa hoàn tất untrack trong phiên sandbox**: Môi trường AI Studio Build không có thư mục `.git` (`fatal: not a git repository`). Theo quy tắc trung thực kiểm toán, **không** giả lập commit, **không** kết luận tracking đã được gỡ khi chưa có bằng chứng `git ls-files` rỗng, và trạng thái thao tác Git trong sandbox là **`BLOCKED`**.
- **Điều kiện hoàn tất trên checkout Git thật**:
  1. Xác minh `git ls-files tools/aud35-harness/.profile` và `git ls-files tools/aud35-harness/reports`.
  2. Chạy `git rm -r --cached tools/aud35-harness/.profile` và `git rm -r --cached tools/aud35-harness/reports` (chỉ gỡ khỏi index, giữ nguyên dữ liệu cục bộ và `tools/aud35-harness/.gitignore`).
  3. Xác nhận cả hai lệnh `git ls-files` sau thao tác đều trả về `0` file, `git check-ignore -v` khớp `.gitignore` của harness, và tạo duy nhất `1` corrective commit local (không push, không rewrite lịch sử).

### 1.3. Phạm vi thay đổi source trong gói hoàn thiện v3

Chỉ thay đổi đúng `6` file trong phạm vi kiểm toán và harness:

1. `tools/aud35-harness/scenarios/routing.mjs`
2. `tools/aud35-harness/scenarios/phase1-probe.mjs`
3. `tools/aud35-harness/scenarios/phase2-runner.mjs`
4. `tools/aud35-harness/scenarios/telemetry-selfcheck.mjs` *(mới — 8 ca tự kiểm chứng telemetry, tên file tránh auto-discovery của root `node --test`)*
5. `tools/aud35-harness/package.json` *(thêm script `probe:telemetry`)*
6. `docs/audit/AUD-35A-REPORT.md`

*(Không chạm `src/`, `version.json`, root `package.json`, root `package-lock.json`, root `.gitignore`, `scripts/`, `preview/` hay `.github/workflows/`.)*

---

## 2. Xác minh Nguồn gốc (Provenance) Chromium Profile

### 2.1. Đối chiếu hai call sites khởi tạo profile

- `tools/aud35-harness/scenarios/phase1-probe.mjs`:
  ```js
  prepareHardenedProfile(profileDir, { clean: true });
  ```
  Trỏ tới `tools/aud35-harness/.profile/phase1-chromium/` và luôn xóa trắng trước mỗi lượt chạy Phase 1.
- `tools/aud35-harness/scenarios/phase2-runner.mjs`:
  ```js
  prepareHardenedProfile(profileDir, { clean: false });
  ```
  Trỏ tới `tools/aud35-harness/.profile/phase2-scenario-<A|B|C|D>/` và tái sử dụng thư mục nếu đã tồn tại.

### 2.2. Kết quả kiểm tra tổng hợp trên đĩa cục bộ vs phạm vi chưa xác minh trong Git

1. **Tệp đang bị track từ lịch sử `1b1d02f8` / `24ad7a9`**: `142` files dưới `tools/aud35-harness/.profile/` và `5` files dưới `tools/aud35-harness/reports/` *(cần đếm lại bằng `git ls-files` trên checkout Git thật)*.
2. **Quan sát tổng hợp trên bản profile cục bộ trong workspace** (không in nội dung nhạy cảm):
   - Chỉ tồn tại thư mục `tools/aud35-harness/.profile/phase1-chromium/` (`152` file cục bộ, gồm các file lock/journal/cache sinh lúc chạy); **0** thư mục `phase2-scenario-*`.
   - Mốc thời gian tạo/sửa `phase1-chromium/`: `2026-12-27T14:14:47.488Z` – `2026-12-27T14:14:48.150Z` (~`0.66s`, khớp lượt chạy Phase 1 `chromium-1260` / `161.0.8219.4`).
   - Kiểm tra bảng tổng hợp SQLite & Preferences trên `phase1-chromium/` cục bộ: `Cookies` = `0`, `Login Data` = `0`, `Login Data For Account` = `0`, `Web Data` (`autofill` = `0`, `credit_cards` = `0`), `History` = `2` URL chỉ gồm `https://cd.huemed-univ.edu.vn` và `https://example.com` (synthetic Phase 1), `Preferences` không có `account_info` và chỉ ghi nhận `2` extension (unpacked `dist/extension` + PDF viewer tích hợp), LevelDB `Extension State` / `Local Storage` / `Session Storage` rỗng mới khởi tạo.
3. **Nguồn gốc các blob lịch sử trong Git (`1b1d02f8` / `24ad7a9`) — `NOT VERIFIED`**:
   - Do sandbox không có `.git`, việc kiểm tra trực tiếp từng Git blob trong lịch sử commit `1b1d02f8` và `24ad7a9` có trạng thái **`NOT VERIFIED`**.
   - **Không** khẳng định "không có dữ liệu nhạy cảm trong toàn bộ lịch sử Git" cho đến khi chủ repo kiểm tra trực tiếp danh sách blob và metadata trên checkout Git thật.
4. **Chính sách lịch sử Git**:
   - Không `reset`, không `rebase`, không `amend`, không `force-push` đối với lịch sử đã công bố trên `origin/main`.
   - Khắc phục tiến về phía trước bằng `git rm -r --cached` trong corrective commit local. *(Nếu kiểm tra Git blob trực tiếp trên máy người dùng phát hiện dữ liệu nhạy cảm thật trong lịch sử, dừng và xử lý như sự cố lộ dữ liệu riêng thay vì tự ý rewrite lịch sử.)*

---

## 3. Ngữ nghĩa Telemetry v3 & Egress Safety Gate

### 3.1. Tách bạch toàn bộ HTTP Response vs HTTP `2xx` Thành công

Trên cả `tools/aud35-harness/scenarios/routing.mjs`, `phase1-probe.mjs` (`aud35a-phase1-report-v3`) và `phase2-runner.mjs` (`aud35a-phase2-session-v3`), bộ chỉ số chia sẻ qua `buildTelemetryMetrics()` gồm `9` chỉ số theo schema `{ value, status, scope }` (`status` ∈ `OBSERVED` | `NOT OBSERVED` | `NOT VERIFIED`):

1. `syntheticFulfilledCount` — số request được `context.route()` fulfill từ bộ nhớ (không tính là external hay Production response; xác thực chéo bằng `WeakSet` Request + header `X-AUD35-Fixture`).
2. `blockedRequestCount` — số request bị `context.route()` abort (`ABORTED` hoặc `POST_BLOCKED`).
3. `postAttemptCount` — tổng số yêu cầu `POST` bị phát hiện qua `context.route()` và `context.on("request")`.
4. `proxyDeniedHttpCount` — số yêu cầu HTTP bị local loopback deny-all proxy từ chối với `403 Forbidden`.
5. `proxyDeniedConnectCount` — số yêu cầu `CONNECT` bị local loopback deny-all proxy từ chối với `403 Forbidden`.
6. `observedExternalHttpResponseCount` — **mọi** HTTP(S) response không thuộc synthetic fulfill (bất kể status code `2xx`/`3xx`/`4xx`/`5xx`).
7. `observedProductionHttpResponseCount` — **mọi** HTTP(S) response không thuộc synthetic fulfill tới đúng hostname `cd.huemed-univ.edu.vn` (bất kể status code `2xx`/`3xx`/`4xx`/`5xx`).
8. `successfulExternalHttpRequests` — **chỉ** HTTP `2xx` (`200 <= status < 300`) không thuộc synthetic fulfill.
9. `successfulProductionRequests` — **chỉ** HTTP `2xx` (`200 <= status < 300`) không thuộc synthetic fulfill tới đúng hostname `cd.huemed-univ.edu.vn`.

### 3.2. Chính sách `NOT OBSERVED`, `NOT VERIFIED` và `evaluateEgressSafetyGate`

- **Khi trình duyệt chưa mở hoặc `routingController` chưa khởi tạo**: tất cả `9` chỉ số trả `{ value: null, status: "NOT OBSERVED" }`, tuyệt đối không hardcode `0`.
- **Khi thiếu runtime logs của Layer 2 proxy** (hoặc proxy có nhánh không phải `DENIED_403` / có code path forwarding): `proxyDeniedHttpCount` và `proxyDeniedConnectCount` trả `NOT OBSERVED` (khi thiếu log); các chỉ số tổng hợp `observedExternalHttpResponseCount`, `observedProductionHttpResponseCount`, `successfulExternalHttpRequests`, `successfulProductionRequests` chuyển sang **`NOT VERIFIED`** với `value: null` khi chưa có rò rỉ (không suy diễn `0` trên toàn phạm vi 2 lớp), đồng thời vẫn giữ nguyên giá trị dương nếu Playwright đã quan sát thấy response thực để không che giấu rò rỉ.
- **`evaluateEgressSafetyGate(metrics)`**: yêu cầu đồng thời `observedExternalHttpResponseCount === 0` (`OBSERVED`), `observedProductionHttpResponseCount === 0` (`OBSERVED`), `postAttemptCount === 0` (`OBSERVED`), và lớp proxy có quan sát thực (`proxyDeniedHttpCount.status === "OBSERVED"` & `proxyDeniedConnectCount.status === "OBSERVED"`). Một external response `403` hoặc Production response `500` **vẫn làm FAIL gate** dù số request `2xx` bằng `0`.

### 3.3. Tự kiểm chứng Telemetry độc lập (`probe:telemetry`)

Chạy qua `npm --prefix tools/aud35-harness run probe:telemetry` (`scenarios/telemetry-selfcheck.mjs`, dùng `node:assert/strict`, không gửi request mạng, không bị root `node --test` tự phát hiện): **`8/8 PASS`**:

| Ca kiểm chứng | Kết quả kỳ vọng | Trạng thái |
| --- | --- | --- |
| 1. Trình duyệt không khởi chạy | 9/9 chỉ số `NOT OBSERVED` (`value: null`), gate `FAIL` | **`PASS`** |
| 2. Synthetic fulfillment (`WeakSet` + `X-AUD35-Fixture`) | `syntheticFulfilledCount = 1`, external/production `0` (`OBSERVED`), gate `PASS` | **`PASS`** |
| 3. External HTTP `200` | `observedExternal = 1`, `successfulExternal = 1`, production `0`, gate `FAIL` | **`PASS`** |
| 4. External HTTP `403` | `observedExternal = 1`, `successfulExternal = 0`, gate `FAIL` | **`PASS`** |
| 5. Production HTTP `200` (không có trong `WeakSet`) | `observedExternal = 1`, `observedProduction = 1`, cả hai `2xx = 1`, gate `FAIL` | **`PASS`** |
| 6. Production HTTP `500` (non-synthetic) | `observedExternal = 1`, `observedProduction = 1`, cả hai `2xx = 0`, gate `FAIL` | **`PASS`** |
| 7. Yêu cầu `POST` | `route.abort("blockedbyclient")`, `onPostDetected` kích hoạt, `postAttemptCount = 1`, `blockedRequestCount = 1`, gate `FAIL` | **`PASS`** |
| 8. Proxy thiếu runtime logs (`proxy: null`) | Proxy `NOT OBSERVED`, các chỉ số kết hợp `NOT VERIFIED` (`null` khi 0, không che rò rỉ dương), gate `FAIL` | **`PASS`** |

### 3.4. Giới hạn phạm vi instrumentation

- `Playwright context.route()` và `BrowserContext` events chỉ quan sát lưu lượng HTTP(S) trong ngữ cảnh trình duyệt Playwright.
- Local loopback deny-all proxy (`127.0.0.1`) chỉ quan sát/từ chối lưu lượng HTTP và `CONNECT` đi qua `--proxy-server` của Chromium.
- Hai lớp này **không** phải OS-level packet firewall và không chứng minh `0` gói tin raw socket ngoài phạm vi ứng dụng.

---

## 4. Kết quả Kiểm chứng Mạng & Trình duyệt (Phase 1 vs Phase 2)

### 4.1. Proxy Self-Probe (Độc lập, chỉ loopback `.invalid`)

Chạy qua `npm --prefix tools/aud35-harness run probe:proxy`:

- **HTTP self-probe** (`GET http://probe-http.invalid/aud35-self-probe`): **`PASS`** (`HTTP/1.1 403 Forbidden`, ghi `httpLog`).
- **CONNECT self-probe** (`CONNECT probe-connect.invalid:443`): **`PASS`** (`HTTP/1.1 403 Forbidden`, ghi `connectLog`).
- **Static forwarding audit** (`proxy/deny-all-proxy.mjs`): **`PASS`** (`noForwardingCodePath: true`).

### 4.2. Kết quả trình duyệt Phase 1 đã ghi nhận trước đó

| Môi trường | Chế độ | Trạng thái Phase 1 | Ghi nhận |
| --- | --- | --- | --- |
| Playwright bundled Chromium `161.0.8219.4` | `channel: "chromium"`, `--headless-new` | **`PASS`** (routing/proxy/CONNECT) | Synthetic UMS HTTPS (`200`) & Scenario D `https://example.com/` (`200`) fulfill từ bộ nhớ; `0` `CONNECT` / `0` HTTP chạm proxy; negative probe `https://blocked.invalid/` bị abort (`net::ERR_BLOCKED_BY_CLIENT`); `observedServiceWorkersInContext: 1`. *(Ghi nhận ở phiên kiểm chứng Phase 1; chưa chạy lại trình duyệt trong v3 do chỉ sửa logic phân loại telemetry đã kiểm chứng qua 8 ca self-check.)* |
| Playwright bundled Chromium `161.0.8219.4` | Default headed (`headless: false`) | **`BLOCKED`** (container không có `$DISPLAY`) | `Missing X server or $DISPLAY` (exit code `2`); mọi chỉ số phiên trình duyệt trả `NOT OBSERVED` (`null`). Cần chạy trên máy trạm có GUI cho Phase 2. |
| Google Chrome branded | Manual Load unpacked smoke | **`NOT TESTED`** | Thuộc phạm vi Phase 2 thủ công. |

### 4.3. Hạng mục Phase 2 (`AUD-35B`) — Giữ nguyên `NOT TESTED`

- Click thật nút toolbar (`chrome.action.onClicked`) Scenarios A / B / C / D: **`NOT TESTED`**
- MV3 Service Worker `idle → inactive → wake-up`: **`NOT TESTED`**
- `DOMParser.parseFromString` call site `1170` (`application/xml`, XLSX): **`NOT TESTED`**
- `DOMParser.parseFromString` call site `1408` (`text/html`, `scanSingleClass`): **`NOT TESTED`**
- `DOMParser.parseFromString` call site `2479` (`text/html`, `prefetchColumn`): **`NOT TESTED`**
- Trusted Types theo MIME (`application/xml`, `text/html`): **`NOT TESTED`**
- Google Chrome branded manual smoke: **`NOT TESTED`**
- `DOMParser.parseFromString` call site `3166` (`text/html`, pre-save): **`NOT TESTED`** *(chính sách 0-POST xuyên suốt AUD-35)*

---

## 5. CI Lịch sử vs Xác minh Cục bộ v3 (Tách biệt bắt buộc)

### 5.1. Historical CI Evidence (Chỉ thuộc các commit đã công bố — KHÔNG gán cho gói v3 chưa commit)

| Commit | CI Run ID | Kết quả GitHub Actions |
| --- | --- | --- |
| `db720349c41e91d74055bcf74e97fc67436c8b48` | `52096571811` (Run #12) | `SUCCESS` — `85/85` tests |
| `1b1d02f85cb9ee974c9efe5305b791ed65d53175` | `52123709615` | `SUCCESS` — `86/86` tests |
| `24ad7a9a0b7e421081674166dce017017025efea` | `52130798073` | `SUCCESS` — `86/86` tests |

### 5.2. Local Verification của gói v3 (Chưa commit trong Git, chưa push, chưa có CI run riêng)

Chạy tại repository root và harness sau toàn bộ chỉnh sửa v3:

- `npm ci --no-audit --no-fund`: **`PASS`** (SHA-256 `package-lock.json` giữ nguyên tuyệt đối).
- `npm test`: **`86/86 PASS`** (`0` fail, `0` skip; `0` file dưới `tools/aud35-harness/` bị Node.js auto-discover).
- `npm audit --omit=dev`: **`PASS`** (`found 0 vulnerabilities`).
- `npm run build` & `npm run verify`: **`PASS`**.
- **Deterministic Build #2** (`TDY_DIST_DIR=.tmp_build2 npm run build` so sánh với `dist/`): **`PASS`**.
- `npm --prefix tools/aud35-harness run probe:proxy`: **`PASS`** (HTTP `403`, CONNECT `403`, `0` forwarding code path).
- `npm --prefix tools/aud35-harness run probe:telemetry`: **`PASS`** (`8/8` cases).

### 5.3. Tính toàn vẹn Artifact Baseline `v2026.12.27.0554`

| Artifact | Kích thước | SHA-256 xác minh cục bộ | So với baseline `0554` |
| --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` (và `docs/...`) | `64,834` chars (headroom `702`) | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` | **MATCH 100%** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` | `66,462` bytes | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` | **MATCH 100%** |
| `package-lock.json` (root) | `19,388` bytes | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | **MATCH 100%** |

---

## 6. Trạng thái Release Gates & Kết luận Tách biệt

### 6.1. Release Gates (Bảo toàn nguyên vẹn)

| Gate / Hạng mục | Trạng thái |
| --- | --- |
| `P0-04 Source + DOM` & Global AJAX Hooks inventory | **VERIFIED** |
| `P0-04 Live POST Write — Wire Capture` | **NOT VERIFIED** |
| `CourseList Write` / `MiddleCourseMarkInput Write` | **NO-GO** |
| `Bookmarklet LTS` / `Extension v2.0 Write Adapter` | **NO-GO** |
| Phase 2 Full Chrome MV3 E2E & Trusted Types (`AUD-35B` / `AUD-35C`) | **NOT TESTED** / **NOT VERIFIED** |

### 6.2. Kết luận tách biệt

- **`AUD-35A-Cleanup`**: **`PARTIAL`** — Toàn bộ mã nguồn telemetry v3, bộ tự kiểm chứng `8/8` ca (`probe:telemetry`), `probe:proxy`, báo cáo `AUD-35A-REPORT.md`, và bộ kiểm thử/build/verify/SHA-256 gốc (`86/86`) đều **`PASS`**; tuy nhiên các thao tác Git (`git ls-files`, `git rm -r --cached` gỡ tracking `.profile/` và `reports/`, `git check-ignore`, kiểm tra provenance blob Git trong `1b1d02f8`/`24ad7a9`, và tạo corrective commit local) đang **`BLOCKED`** do môi trường sandbox không có `.git` và cần chạy trực tiếp trên checkout Git cục bộ trước khi kết luận `AUD-35A-Cleanup: PASS`.
- **`AUD-35B Phase 2`**: **`NOT TESTED`** — Chưa thực hiện click toolbar thật, MV3 SW lifecycle hay kiểm chứng runtime `DOMParser` / Trusted Types trên trình duyệt có GUI.
