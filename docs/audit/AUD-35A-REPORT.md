# AUD-35A Audit Report — Isolated Playwright Harness, Repository Hygiene & Telemetry Integrity

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Branch**: `main` (main-only workflow; không tạo branch, không rewrite lịch sử, không push)
- **Predecessor Commit (`origin/main`)**: `1b1d02f85cb9ee974c9efe5305b791ed65d53175`
- **Product Version**: `v2026.12.27.0554` (bất biến; không thay đổi `src/`, `version.json`, root `package.json`, root `package-lock.json`, root `.gitignore`, `scripts/` hay `.github/workflows/`)
- **Audit Scope**: Khép Phase 1 (`AUD-35A`) + xử lý hậu kỳ (`AUD-35A-CLEANUP v2`): loại runtime artifacts khỏi Git tracking, xác minh nguồn gốc (provenance) Chromium profile, chuẩn hóa telemetry không có giá trị `0` giả định trên cả 3 file harness, tách bạch bằng chứng CI lịch sử vs xác minh cục bộ, và chốt ranh giới Phase 1 / Phase 2 trước khi sang Phase 2 thủ công.

---

## 1. Lịch sử Git & Phạm vi Corrective Cleanup

### 1.1. Chuỗi commit lịch sử liên quan

| Commit | Vai trò / Ghi nhận |
| --- | --- |
| `db720349c41e91d74055bcf74e97fc67436c8b48` | Baseline lịch sử AUD-34 (CI Run #12 `52096571811` — `SUCCESS`, `85/85` tests PASS). |
| `d5ddce75` | Commit trung gian sau baseline `db720349` trên `main`. |
| `1b1d02f85cb9ee974c9efe5305b791ed65d53175` | Consolidated commit (`167` file thay đổi), bao gồm: cập nhật `docs/audit/AUD-34-REPORT.md`, harness `tools/aud35-harness/**`, các thay đổi Preview không thuộc phạm vi AUD-35A (thêm test `parseStoredBool` đưa tổng test lên `86`), và **vô tình track `142` profile files dưới `tools/aud35-harness/.profile/` + `5` runtime report files dưới `tools/aud35-harness/reports/`**. |

### 1.2. Phạm vi Corrective Cleanup Commit

Corrective commit (`fix(audit): remove generated harness state and correct telemetry`) chỉ thực hiện:

1. Loại khỏi Git index (`git rm -r --cached`) toàn bộ `tools/aud35-harness/.profile/` và `tools/aud35-harness/reports/` (không xóa dữ liệu cục bộ, giữ nguyên `tools/aud35-harness/.gitignore`).
2. Sửa đồng bộ telemetry integrity trên đúng 3 file harness:
   - `tools/aud35-harness/scenarios/routing.mjs`
   - `tools/aud35-harness/scenarios/phase1-probe.mjs`
   - `tools/aud35-harness/scenarios/phase2-runner.mjs`
3. Bổ sung báo cáo `docs/audit/AUD-35A-REPORT.md`.

**Không** sửa thay đổi Preview đã có trong commit tiền nhiệm, **không** sửa product source hay cấu hình root/CI, và **không** rewrite lịch sử Git đã công bố.

> **Lưu ý môi trường sandbox**: Container AI Studio Build không có thư mục `.git` (`fatal: not a git repository`). Các thao tác trên chỉ mục Git (`git fetch`, `git ls-files`, `git rm -r --cached`, `git check-ignore`, `git commit`) ở trạng thái **`BLOCKED`** trong sandbox và cần chạy trực tiếp trên bản checkout Git cục bộ của người dùng bằng lệnh chuẩn trong mục báo cáo cuối phiên.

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

### 2.2. Kết quả kiểm tra tổng hợp (Metadata & Aggregate Check — không in dữ liệu nhạy cảm)

1. **Số profile files từng bị tracking trong `1b1d02f8`**: `142` files dưới `tools/aud35-harness/.profile/` (cùng `5` runtime report files dưới `tools/aud35-harness/reports/`).
2. **Thư mục profile xác minh được trên đĩa cục bộ của workspace**:
   - Chỉ tồn tại duy nhất thư mục `tools/aud35-harness/.profile/phase1-chromium/` (`152` file cục bộ trên đĩa, gồm cả các file lock/journal/cache sinh lúc chạy).
   - **0** thư mục `phase2-scenario-*` tồn tại trên đĩa (tức nhánh `clean: false` chưa từng được chạy tạo profile trong workspace này).
   - Thời điểm tạo/sửa file của `phase1-chromium/`: từ `2026-12-27T14:14:47.488Z` đến `2026-12-27T14:14:48.150Z` (khoảng `0.66` giây — khớp chính xác lượt chạy Phase 1 `chromium-1260` / `161.0.8219.4`).
3. **Kết quả kiểm tra dữ liệu nhạy cảm ở mức tổng hợp trên `phase1-chromium/` cục bộ**:
   - `Default/Cookies` (`SELECT COUNT(*) FROM cookies`): **`0`** bản ghi.
   - `Default/Login Data` (`SELECT COUNT(*) FROM logins`): **`0`** bản ghi.
   - `Default/Login Data For Account` (`SELECT COUNT(*) FROM logins`): **`0`** bản ghi.
   - `Default/Web Data` (`autofill`: **`0`**, `credit_cards`: **`0`**).
   - `Default/History` (`SELECT COUNT(*) FROM urls`): **`2`** bản ghi; tập origin phân biệt chỉ gồm `https://cd.huemed-univ.edu.vn` và `https://example.com` (hai lượt điều hướng synthetic in-memory của Phase 1).
   - `Default/Preferences`: `account_info` không tồn tại (`undefined`), `net.network_prediction_options = 2`, số extension cài đặt = `2` (unpacked `/app/applet/dist/extension` và Chromium built-in PDF viewer `resources/pdf`).
   - `Default/Extension State` (`332` bytes), `Default/Local Storage` (`292` bytes), `Default/Session Storage` (`286` bytes): chỉ là cấu trúc LevelDB rỗng mới khởi tạo.
   - Không phát hiện dấu hiệu cookie thật, mật khẩu, tài khoản Google/UMS, MSSV thật hay dữ liệu cá nhân trong bản profile `phase1-chromium/` cục bộ.
4. **Phần không thể xác minh (`NOT VERIFIED`)**:
   - Vì container sandbox không chứa `.git`, việc kiểm tra từng blob Git của đúng `142` file nằm bên trong commit `1b1d02f8` trên `origin/main` (để khẳng định 100% tập 142 blob trong Git chỉ chứa đúng `phase1-chromium/` và không có file từ `phase2-scenario-*` hay phiên chạy khác) có trạng thái **`NOT VERIFIED`** trong sandbox. Cần xác minh nhanh bằng `git ls-files tools/aud35-harness/.profile` trên bản checkout Git cục bộ trước khi tạo corrective commit.
5. **Lý do không thực hiện history rewrite**:
   - Commit `1b1d02f8` đã được công bố trên `origin/main`.
   - Quy tắc vận hành cấm `reset`, `rebase`, `amend` và `force-push` đối với lịch sử đã công bố.
   - Kiểm tra tổng hợp trên profile cục bộ `phase1-chromium/` không phát hiện dữ liệu nhạy cảm thật; việc loại khỏi Git tracking bằng `git rm -r --cached` trong một corrective commit tiến về phía trước giúp làm sạch index mà vẫn giữ nguyên tính truy vết kiểm toán. *(Nếu kiểm tra blob Git trực tiếp trên máy cục bộ phát hiện dữ liệu nhạy cảm thật trong `1b1d02f8`, cần dừng và xử lý như sự cố lộ dữ liệu riêng thay vì tự ý rewrite lịch sử.)*

---

## 3. Telemetry Integrity & Chromium Network Hardening

### 3.1. Chuẩn hóa Telemetry Schema (Đồng bộ `routing.mjs`, `phase1-probe.mjs`, `phase2-runner.mjs`)

- **Trước cleanup (`v1`)**: `routing.mjs` hardcode `successfulExternalHttpRequests: 0` và `successfulProductionRequests: 0`; `phase1-probe.mjs` có nhánh fallback trả toàn bộ số `0` ngay cả khi `routingController` chưa khởi tạo (ví dụ trình duyệt không mở được).
- **Sau cleanup (`v2`)**:
  - Xóa hoàn toàn mọi số `0` hardcode không có quan sát.
  - Chuẩn hóa từng chỉ số theo schema `{ value, status, scope }` với `status` thuộc `OBSERVED` / `NOT OBSERVED` / `NOT VERIFIED`.
  - Bổ sung listener sự kiện `BrowserContext` (`request`, `response`, `requestfailed`) trong `routing.mjs` kết hợp đối chiếu `WeakSet` các request đã được `route.fulfill()` từ bộ nhớ (cùng header `X-AUD35-Fixture`) và log của local deny-all proxy để tính toán thực nghiệm số response ngoài phạm vi synthetic.
  - Tách bạch 7 chỉ số dùng chung qua `buildTelemetryMetrics()` cho cả Phase 1 và Phase 2:
    1. `syntheticFulfilledCount`
    2. `blockedRequestCount`
    3. `postAttemptCount`
    4. `proxyDeniedHttpCount`
    5. `proxyDeniedConnectCount`
    6. `successfulExternalHttpRequests`
    7. `successfulProductionRequests`
  - Khi trình duyệt không khởi tạo được (`routingController === null`), cả 7 chỉ số phụ thuộc phiên trình duyệt trả `{ value: null, status: "NOT OBSERVED", scope: "..." }` — không giả định `0`; trong khi `proxySelfProbe` vẫn báo cáo độc lập.

### 3.2. Bảo toàn hai lớp phòng thủ HTTP(S)

- **Lớp 1 (`scenarios/routing.mjs`)**: `context.route("**/*")` đăng ký trước navigation, không có nhánh `route.continue()`, allowlist tường minh chỉ `GET`, Scenario D `GET https://example.com/` fulfill từ bộ nhớ (HTML trắng tối giản), `https://blocked.invalid/` và subresource ngoài allowlist bị abort, chính sách 0-POST chủ động chặn và đánh dấu mọi `POST`.
- **Lớp 2 (`proxy/deny-all-proxy.mjs`)**: Chỉ bind `127.0.0.1`, không có code path forward upstream, từ chối mọi HTTP và HTTPS `CONNECT` với `403 Forbidden`, tách log HTTP và CONNECT.
- **Chromium Hardening (`scenarios/browser-config.mjs`)**: Giữ nguyên `net.network_prediction_options: 2`, `autofill.*: false`, `--disable-background-networking`, và danh sách `--disable-features=...` (gồm `NetworkTimeServiceQuerying`, `PreconnectToSearch`, `AutofillServerCommunication`, `NavigationPredictor`, `LoadingPreconnect`, `SpeculationRulesPrefetchProxy`, `SearchEnginePreconnector`) mà **không** nới lỏng hay tắt deny-all proxy.

### 3.3. Giới hạn phạm vi instrumentation

- `Playwright context.route()` và `context` events (`request`/`response`/`requestfailed`) chỉ quan sát được các yêu cầu HTTP(S) thuộc `BrowserContext`.
- Local loopback deny-all proxy (`127.0.0.1`) chỉ quan sát/từ chối được lưu lượng HTTP và `CONNECT` đi qua cấu hình `--proxy-server` của Chromium.
- **Không** coi proxy cục bộ hay `context.route()` là OS-level packet firewall và **không** suy diễn `0` toàn bộ raw packet cấp hệ điều hành ngoài phạm vi instrumentation.

---

## 4. Kết quả Kiểm chứng Mạng & Trình duyệt (Phase 1 vs Phase 2)

### 4.1. Proxy Self-Probe (Độc lập, chỉ loopback `.invalid`)

- **HTTP self-probe** (`GET http://probe-http.invalid/aud35-self-probe`): **`PASS`** (`HTTP/1.1 403 Forbidden`, ghi vào `httpLog`).
- **CONNECT self-probe** (`CONNECT probe-connect.invalid:443`): **`PASS`** (`HTTP/1.1 403 Forbidden`, ghi vào `connectLog`).
- **Static forwarding audit** (`proxy/deny-all-proxy.mjs`): **`PASS`** (`0` code path forwarding).

### 4.2. Kết quả theo môi trường trình duyệt

| Môi trường | Chế độ | Trạng thái Phase 1 | Chi tiết quan sát |
| --- | --- | --- | --- |
| Playwright bundled Chromium `161.0.8219.4` | `channel: "chromium"`, `--headless-new` | **`PASS`** (routing/proxy/CONNECT) | Synthetic UMS HTTPS (`200`) & Scenario D `https://example.com/` (`200`) fulfill từ bộ nhớ; `0` `CONNECT` / `0` HTTP chạm proxy khi fulfill; negative probe `https://blocked.invalid/` bị abort (`net::ERR_BLOCKED_BY_CLIENT`); `observedServiceWorkersInContext: 1`. |
| Playwright bundled Chromium `161.0.8219.4` | Default headed (`headless: false`) | **`BLOCKED`** (trong container không có `$DISPLAY`) | Lỗi `Missing X server or $DISPLAY` (exit code `2`); toàn bộ 7 chỉ số runtime trả `{ value: null, status: "NOT OBSERVED" }`, `proxySelfProbe` độc lập vẫn `PASS`. Cần chạy lại trên máy trạm có GUI cho Phase 2. |
| Google Chrome branded | Manual Load unpacked smoke | **`NOT TESTED`** | Thuộc phạm vi Phase 2 thủ công. |

### 4.3. Số liệu mạng thực tế quan sát được (`--headless-new`, Chromium `161.0.8219.4`)

| Chỉ số | Giá trị | Trạng thái | Phạm vi quan sát |
| --- | --- | --- | --- |
| `syntheticFulfilledCount` | `2` | `OBSERVED` | `Playwright context.route()` (không tính là network egress) |
| `blockedRequestCount` | `1` | `OBSERVED` | `Playwright context.route()` (`https://blocked.invalid/` bị abort) |
| `postAttemptCount` | `0` | `OBSERVED` | `Playwright context.route() + context request/response/requestfailed events` |
| `proxyDeniedHttpCount` | `0` | `OBSERVED` | Local loopback deny-all proxy (`127.0.0.1`, runtime session) |
| `proxyDeniedConnectCount` | `0` | `OBSERVED` | Local loopback deny-all proxy (`127.0.0.1`, runtime session) |
| `successfulExternalHttpRequests` | `0` | `OBSERVED` | Playwright route + `context.on("response")` (`externalResponses: 0`) + local deny-all proxy |
| `successfulProductionRequests` | `0` | `OBSERVED` | Playwright route + `context.on("response")` (`productionResponses: 0`) + local deny-all proxy |

### 4.4. Hạng mục Phase 2 — Giữ nguyên `NOT TESTED`

- Toolbar click thật (`chrome.action.onClicked`) Scenarios A / B / C / D: **`NOT TESTED`**
- MV3 Service Worker `idle → inactive → wake-up`: **`NOT TESTED`**
- `DOMParser.parseFromString` call site `1170` (`application/xml`, XLSX): **`NOT TESTED`**
- `DOMParser.parseFromString` call site `1408` (`text/html`, `scanSingleClass`): **`NOT TESTED`**
- `DOMParser.parseFromString` call site `2479` (`text/html`, `prefetchColumn`): **`NOT TESTED`**
- Trusted Types theo MIME (`application/xml`, `text/html`): **`NOT TESTED`**
- Google Chrome branded manual smoke: **`NOT TESTED`**
- `DOMParser.parseFromString` call site `3166` (`text/html`, pre-save): **`NOT TESTED`** *(giữ nguyên chính sách 0-POST trong toàn bộ AUD-35)*

---

## 5. CI Lịch sử vs Xác minh Cục bộ (Tách biệt bắt buộc)

### 5.1. Historical CI Evidence (Thuộc commit tiền nhiệm `1b1d02f8` — KHÔNG gán cho corrective commit)

- **Commit**: `1b1d02f85cb9ee974c9efe5305b791ed65d53175`
- **CI Run ID**: `52123709615`
- **Kết quả ghi nhận**: `86/86 PASS`, `0 vulnerabilities`, Build/Verify `PASS`, Deterministic Build `PASS`.

### 5.2. Corrective Cleanup Local Verification (Chưa push, chưa có CI run riêng)

Chạy tại repository root sau khi cập nhật telemetry:

- `npm ci --no-audit --no-fund`: **`PASS`** (root `package-lock.json` SHA-256 trước và sau không đổi).
- `npm test`: **`86/86 PASS`** (`0` fail, `0` skip; giữ nguyên test Preview bổ sung trên nền `1b1d02f8`; `0` file harness bị Node auto-discover).
- `npm audit --omit=dev`: **`PASS`** (`found 0 vulnerabilities`).
- `npm run build` & `npm run verify`: **`PASS`**.
- **Deterministic Build #2** (`TDY_DIST_DIR=.tmp_build2 npm run build` so khớp byte-for-byte với `dist/`): **`PASS`**.
- **Harness `npm ci` & `npm run probe:proxy`**: **`PASS`** (HTTP `403`, CONNECT `403`, `0` forwarding code path).
- **Harness browser checks**: `--headless-new` (`161.0.8219.4`): **`PASS`**; default headed (`headless: false`): **`BLOCKED`** do thiếu `$DISPLAY` trong container.

### 5.3. Tính toàn vẹn Artifact Baseline `v2026.12.27.0554`

| Artifact | Kích thước | SHA-256 xác minh cục bộ | So với baseline `0554` |
| --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` (và `docs/...`) | `64,834` chars (headroom `702`) | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` | **MATCH 100%** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` | `66,462` bytes | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` | **MATCH 100%** |
| `package-lock.json` (root) | `19,388` bytes | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | **MATCH 100%** |

---

## 6. Trạng thái Release Gates (Bảo toàn nguyên vẹn)

| Gate / Hạng mục | Trạng thái |
| --- | --- |
| `P0-04 Source + DOM` & Global AJAX Hooks inventory | **VERIFIED** |
| `P0-04 Live POST Write — Wire Capture` | **NOT VERIFIED** |
| `CourseList Write` / `MiddleCourseMarkInput Write` | **NO-GO** |
| `Bookmarklet LTS` / `Extension v2.0 Write Adapter` | **NO-GO** |
| Phase 2 Full Chrome MV3 E2E & Trusted Types (`AUD-35B` / `AUD-35C`) | **NOT TESTED** / **NOT VERIFIED** |
