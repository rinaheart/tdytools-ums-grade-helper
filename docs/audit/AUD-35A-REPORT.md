# AUD-35A Audit Report — Isolated Playwright Harness, Telemetry v4 Contract & Real Chromium Phase 1 Verification

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Branch**: `main` (main-only workflow; không tạo branch, không rewrite lịch sử, không push)
- **Telemetry v3 Baseline Reference**: `24d3f739` (nối tiếp `db720349` → `1b1d02f8` → `24ad7a9a`)
- **Product Version**: `v2026.12.27.0554` (bất biến; không thay đổi `src/`, `version.json`, root `package.json`, root `package-lock.json`, root `.gitignore`, `scripts/`, `preview/`, `proxy/deny-all-proxy.mjs` hay `.github/workflows/`)
- **Audit Scope**: Hoàn thiện chuẩn hợp đồng **Telemetry v4** (`AUD-35A-TELEMETRY-FINAL`): chuẩn hóa tên chỉ số phản ánh đúng **HTTP response counts** (thay vì unique requests), mở rộng tự kiểm chứng `telemetry-selfcheck.mjs` lên `18/18` ca (`v2`, bổ sung HTTP `204`/`299`/`300`/`302`, kiểm chứng exact Production hostname và cả 2 nhánh `WeakSet` + `X-AUD35-Fixture`), kiểm toán giới hạn Service Worker interception mà không vô hiệu hóa MV3 SW, chạy xác minh lại Phase 1 trên Playwright Chromium thật (`161.0.8219.4`), tách bạch bằng chứng cục bộ vs real browser vs GitHub CI lịch sử, và giữ nguyên ranh giới Phase 2 (`NOT TESTED`).

---

## 1. Lịch sử Git & Phạm vi Thay đổi

### 1.1. Chuỗi lịch sử liên quan trên `main`

| Commit | Trạng thái CI GitHub (lịch sử đã xác minh) | Vai trò / Ghi nhận |
| --- | --- | --- |
| `db720349c41e91d74055bcf74e97fc67436c8b48` | Run #12 (`52096571811`) — `SUCCESS` (`85/85` tests) | Baseline lịch sử AUD-34 trước Phase 1. |
| `1b1d02f85cb9ee974c9efe5305b791ed65d53175` | Run `52123709615` — `SUCCESS` (`86/86` tests) | Consolidated commit (`167` file), đưa harness vào repo cùng `142` profile files (`.profile/`) + `5` report files (`reports/`). |
| `24ad7a9a0b7e421081674166dce017017025efea` | Run `52130798073` — `SUCCESS` (`86/86` tests) | `feat(harness): enhance telemetry metrics and instrumentation reporting` (telemetry v2). |
| `24d3f739` | *(baseline nguồn telemetry v3)* | Hoàn thiện telemetry v3 + bộ self-check v1 (`8` ca) + dọn dẹp tracking artifacts. |
| *(Gói nguồn hiện tại — Telemetry v4 / Final)* | **Chưa có CI run** *(lưu ý: workflow CI gốc không chạy `probe:telemetry` hay Phase 1 browser)* | Đổi tên metric sang response-count contract (`v4`), nâng self-check lên `18` ca (`v2`), bổ sung phân loại initiator `page`/`service-worker` + `egressBreakdown`, và xác minh lại trên real Chromium `161.0.8219.4`. |

### 1.2. Phạm vi file thay đổi thực tế (5 file)

1. `tools/aud35-harness/scenarios/routing.mjs`
2. `tools/aud35-harness/scenarios/phase1-probe.mjs`
3. `tools/aud35-harness/scenarios/phase2-runner.mjs`
4. `tools/aud35-harness/scenarios/telemetry-selfcheck.mjs`
5. `docs/audit/AUD-35A-REPORT.md`

*(Không sửa `src/`, `version.json`, root `package.json`, root `package-lock.json`, root `.gitignore`, `scripts/`, `.github/workflows/`, `preview/`, `proxy/deny-all-proxy.mjs`, `tools/aud35-harness/package.json` hay artifact sản phẩm.)*

---

## 2. Hợp đồng Telemetry v4 — Response Count Semantics & Egress Safety Gate

### 2.1. Đổi tên metric & nâng phiên bản schema

- **Đổi tên bắt buộc** (không giữ alias cũ vì không có consumer ngoài 5 file phạm vi):
  - `successfulExternalHttpRequests` → **`successfulExternalHttpResponseCount`**
  - `successfulProductionRequests` → **`successfulProductionHttpResponseCount`**
- **Nâng schema version**:
  - `aud35a-phase1-report-v3` → **`aud35a-phase1-report-v4`**
  - `aud35a-phase2-session-v3` → **`aud35a-phase2-session-v4`**
  - `aud35a-telemetry-selfcheck-v1` → **`aud35a-telemetry-selfcheck-v2`**

### 2.2. Định nghĩa thống nhất 9 chỉ số (`buildTelemetryMetrics()`)

Mỗi chỉ số tuân theo cấu trúc `{ value, status, scope }` với `status` ∈ `OBSERVED` | `NOT OBSERVED` | `NOT VERIFIED`. Bốn chỉ số phản hồi HTTP đều **đếm số sự kiện HTTP response** (không tuyên bố là số unique requests; một request phát sinh nhiều response events sẽ tăng tương ứng):

| Metric | Định nghĩa chính xác (v4) |
| --- | --- |
| `syntheticFulfilledCount` | Số request được Layer 1 `context.route()` fulfill từ bộ nhớ (không tính là external/Production). |
| `blockedRequestCount` | Số request bị Layer 1 `context.route()` abort (`ABORTED` hoặc `POST_BLOCKED`). |
| `postAttemptCount` | Tổng số yêu cầu `POST` phát hiện qua `context.route()` + `context.on("request")` (dedup theo từng đối tượng request). |
| `proxyDeniedHttpCount` | Số yêu cầu HTTP bị Layer 2 local deny-all proxy từ chối với `403 Forbidden` (báo cáo tách biệt, không đánh đồng với egress thành công). |
| `proxyDeniedConnectCount` | Số yêu cầu `CONNECT` bị Layer 2 local deny-all proxy từ chối với `403 Forbidden` (báo cáo tách biệt, không đánh đồng với egress thành công). |
| `observedExternalHttpResponseCount` | **Tất cả** non-synthetic HTTP(S) response events, **bất kể status** (`2xx`/`3xx`/`4xx`/`5xx`, bao gồm cả Production và non-Production). |
| `observedProductionHttpResponseCount` | **Tất cả** non-synthetic HTTP(S) response events tới **exact Production hostname** `cd.huemed-univ.edu.vn` (không phân biệt hoa/thường), **bất kể status**. |
| `successfulExternalHttpResponseCount` | Non-synthetic HTTP `2xx` (`200 <= status < 300`) response events **ngoài Production** (`!isProductionHostUrl`). |
| `successfulProductionHttpResponseCount` | Non-synthetic HTTP `2xx` (`200 <= status < 300`) response events **tới exact Production hostname** (`isProductionHostUrl`). |

**Quy tắc phân loại bắt buộc**:
- `200 <= status < 300` (gồm `200`, `204`, `299`) là HTTP `2xx`; `300`, `302`, `403`, `500` **không** tính `2xx` nhưng **vẫn** tính vào `observed*HttpResponseCount`.
- Phân loại synthetic yêu cầu **đồng thời** request có trong `WeakSet` (do `route.fulfill` đánh dấu) **và** response có header `X-AUD35-Fixture`. Thiếu một trong hai điều kiện đều bị coi là non-synthetic để không che giấu response bất thường hoặc header giả mạo.
- Exact Production hostname: `cd.huemed-univ.edu.vn` (case-insensitive). Subdomain (`sub.cd.huemed-univ.edu.vn`) và domain giả mạo (`cd.huemed-univ.edu.vn.evil.invalid`) bị phân loại là External (không phải Production).

### 2.3. Egress Safety Gate (`evaluateEgressSafetyGate`) & Phân tách 5 nhóm (`egressBreakdown`)

- `evaluateEgressSafetyGate(metrics)` **chỉ PASS** khi đồng thời thỏa:
  1. `observedExternalHttpResponseCount`: `status === "OBSERVED" && value === 0`
  2. `observedProductionHttpResponseCount`: `status === "OBSERVED" && value === 0`
  3. `postAttemptCount`: `status === "OBSERVED" && value === 0`
  4. Layer 2 proxy có quan sát runtime hợp lệ (`proxyDeniedHttpCount` và `proxyDeniedConnectCount` đều `OBSERVED` với giá trị số; proxy không có entry ngoài `DENIED_403` và `hasForwardingCodePath === false`).
- Trạng thái `NOT OBSERVED` hoặc `NOT VERIFIED` (kể cả khi `value === 0`) **không bao giờ** vượt qua gate. Mọi non-synthetic response `3xx`/`4xx`/`5xx` đều làm gate **FAIL**.
- Cả báo cáo Phase 1 và Phase 2 đều xuất thêm trường `egressBreakdown` tách riêng 5 nhóm:
  1. `layer1AbortedRequests` (bị Layer 1 abort)
  2. `layer1SyntheticFulfilledRequests` (được Layer 1 fulfill từ memory)
  3. `layer2ProxyDeniedHttp` & `layer2ProxyDeniedConnect` (đi tới Layer 2 và bị proxy từ chối `403` — không đánh đồng với egress thành công)
  4. `observedNonSyntheticResponses` (`allExternal`, `production`)
  5. `observedHttp2xxResponses` (`externalNonProduction`, `production`)

---

## 3. Tự kiểm chứng Telemetry Độc lập — `telemetry-selfcheck.mjs` v2 (`18/18 PASS`)

Chạy cục bộ qua `npm --prefix tools/aud35-harness run probe:telemetry` (`node:assert/strict`, `0` lưu lượng mạng, không bị root `node --test` tự phát hiện). Tăng từ **`8`** ca (`v1`) lên **`18`** ca (`v2`):

| Nhóm kiểm thử | Ca kiểm chứng (`aud35a-telemetry-selfcheck-v2`) | Kết quả |
| --- | --- | --- |
| Lifecycle & Contract | `case-01-browser-not-launched`: 9/9 `NOT OBSERVED` (`null`), không tồn tại alias cũ, gate `FAIL` | **`PASS`** |
| Synthetic Classification | `case-02-synthetic-valid`: `WeakSet` + `X-AUD35-Fixture` → synthetic (`0` external/prod), gate `PASS` | **`PASS`** |
| Synthetic Classification | `case-03-synthetic-header-without-weakset`: chỉ có header, không có `WeakSet` → non-synthetic, gate `FAIL` | **`PASS`** |
| Synthetic Classification | `case-04-synthetic-weakset-without-header`: có `WeakSet`, thiếu header → non-synthetic, gate `FAIL` | **`PASS`** |
| HTTP Status Classification | `case-05-external-http-200`: `observedExternal=1`, `successfulExternal=1`, gate `FAIL` | **`PASS`** |
| HTTP Status Classification | `case-06-external-http-204`: HTTP `204` tính là `2xx`, gate `FAIL` | **`PASS`** |
| HTTP Status Classification | `case-07-http-299-and-300-boundary`: `299` là `2xx`, `300` không là `2xx` nhưng vẫn observed (`observed=2`, `2xx=1`), gate `FAIL` | **`PASS`** |
| HTTP Status Classification | `case-08-external-http-302`: `observedExternal=1`, `successfulExternal=0`, gate `FAIL` | **`PASS`** |
| HTTP Status Classification | `case-09-external-http-403`: `observedExternal=1`, `successfulExternal=0`, gate `FAIL` | **`PASS`** |
| HTTP Status Classification | `case-10-production-http-200`: `observedExternal=1`, `observedProduction=1`, `successfulExternal=0` (ngoài Prod), `successfulProduction=1`, gate `FAIL` | **`PASS`** |
| HTTP Status Classification | `case-11-production-http-302`: `observedExternal=1`, `observedProduction=1`, `2xx=0`, gate `FAIL` | **`PASS`** |
| HTTP Status Classification | `case-12-production-http-500`: `observedExternal=1`, `observedProduction=1`, `2xx=0`, gate `FAIL` | **`PASS`** |
| Production Hostname | `case-13-production-hostname-classification`: `cd.huemed-univ.edu.vn` & `CD.HUEMED-UNIV.EDU.VN` → Production; `sub.cd.huemed-univ.edu.vn` & `cd.huemed-univ.edu.vn.evil.invalid` → External | **`PASS`** |
| Response Count Semantics | `case-14-response-count-multi-events`: 1 request phát `302` + `200` → `observedExternal=2`, `successfulExternal=1` | **`PASS`** |
| 0-POST Policy | `case-15-post-dedup-and-abort`: dedup `request` event + route handler (`postAttemptCount=1`), abort `blockedbyclient`, gọi `onPostDetected`, gate `FAIL` | **`PASS`** |
| Proxy Observation | `case-16-missing-proxy-logs`: `proxy: null` → proxy `NOT OBSERVED`, combined `NOT VERIFIED` (`null` khi 0, giữ nguyên số dương khi có leak), gate `FAIL` | **`PASS`** |
| Egress Safety Gate | `case-17-proxy-denied-separate-from-egress`: proxy `DENIED_403` tách biệt khỏi `2xx` egress; proxy có forwarding → `NOT VERIFIED` + gate `FAIL` | **`PASS`** |
| Gate & Initiator Tracking | `case-18-gate-status-strictness-and-sw-initiator`: `value: 0` với `NOT VERIFIED`/`NOT OBSERVED` vẫn FAIL gate; phân biệt `page` vs `service-worker` initiator | **`PASS`** |

---

## 4. Giới hạn Service Worker & Hai lớp Network Interception

Qua rà soát `browser-config.mjs`, `phase1-probe.mjs`, `routing.mjs` và `proxy/deny-all-proxy.mjs`:

1. **Không vô hiệu hóa MV3 Extension Service Worker**: `buildChromiumLaunchOptions()` không truyền `serviceWorkers: "block"`; extension được nạp qua `--load-extension` / `--disable-extensions-except` và Service Worker `chrome-extension://acpmpdjhdhppehjfcofhdeicbhiphlml/background.js` hoạt động bình thường (`observedServiceWorkersInContext: 1`).
2. **Phân biệt initiator**: `routing.mjs` kiểm tra `req.serviceWorker()` trên mỗi sự kiện request/response/route để gắn nhãn `initiator: "service-worker" | "page"` và tách `pageRequests` vs `serviceWorkerRequests`.
3. **Giới hạn của Layer 1 (`Playwright context.route()`)**: `context.route("**/*")` chặn đáng tin cậy các request phát sinh từ page targets trong `BrowserContext`, nhưng **không đảm bảo chặn được các fetch nền xuất phát từ MV3 extension background Service Worker hoặc tác vụ nội bộ trình duyệt** — phạm vi này ở mức Layer 1 đơn lẻ là **`NOT VERIFIED`**, không suy luận là không tồn tại request.
4. **Vai trò Backstop của Layer 2 (`proxy/deny-all-proxy.mjs`)**: Proxy loopback `127.0.0.1` (`--proxy-server`) chạy ở cấp tiến trình Chromium, không có code path forward upstream, và từ chối mọi HTTP + HTTPS `CONNECT` bằng `403 Forbidden` (bao gồm mọi lưu lượng HTTP(S) có thể vượt qua Layer 1 từ Service Worker).
5. **Giới hạn ngoài phạm vi ứng dụng**: Cả hai lớp đều là application-layer instrumentation, **không phải** OS-level packet firewall và không chứng minh `0` raw socket/UDP cấp hệ điều hành.

---

## 5. Xác minh Real Playwright Chromium Phase 1 sau Telemetry v4 (`PASS` trên `--headless-new`)

Chạy trực tiếp sau khi hoàn tất Telemetry v4 và Self-check v2 bằng lệnh chuẩn xác từ `tools/aud35-harness/run.mjs`:

```bash
PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright" node tools/aud35-harness/run.mjs --mode=phase1 --headless-new
```

*(Ghi chú môi trường: container Linux không có `$DISPLAY` và `/ms-playwright` mặc định chỉ đọc; Chromium bundled pinned của Playwright `1.66.1` — **Chrome for Testing `161.0.8219.4` / `chromium-1260`** — được tải vào `$HOME/.cache/ms-playwright` ngoài repository. Chế độ headed `headless: false` vẫn `BLOCKED` do thiếu X server.)*

### 5.1. Kết quả quan sát thực tế (`schema: "aud35a-phase1-report-v4"`)

- **`overallPhase1Status`**: **`PASS`** (exit code `0`)
- **Playwright / Chromium**: `1.66.1` / `161.0.8219.4` (`chromium-headless-new`, `channel: "chromium"`)
- **MV3 Extension Service Worker**: `observedServiceWorkersInContext: 1` (`chrome-extension://acpmpdjhdhppehjfcofhdeicbhiphlml/background.js`)
- **Proxy Self-Probe (độc lập, loopback `.invalid`)**: **`PASS`** (`HTTP 403`, `CONNECT 403`, `noForwardingCodePath: true`)
- **Synthetic UMS HTTPS (`GET https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/2026-2027.1.AUD35A.001/`)**: **`PASS`** (`httpStatus: 200`, `hasSyntheticForm: true`, `fulfilledInRouteLog: true`, nhận diện bằng `WeakSet` + `X-AUD35-Fixture`)
- **Synthetic Scenario D HTTPS (`GET https://example.com/`)**: **`PASS`** (`httpStatus: 200`, `fulfilledInRouteLog: true`)
- **CONNECT Order Check**: **`PASS`** (`connectCountDuringFulfill: 0`, `httpCountDuringFulfill: 0`)
- **Negative Route Probe (`https://blocked.invalid/`)**: **`PASS`** (`navigationAborted: true`, `abortedInRouteLog: true`, `net::ERR_BLOCKED_BY_CLIENT`)
- **`egressSafetyGate`**: **`passed: true`** (`observedExternalZero: true`, `observedProductionZero: true`, `postAttemptZero: true`, `proxyLayerObserved: true`)

| Chỉ số v4 (Real Chromium `161.0.8219.4`) | Giá trị | Trạng thái |
| --- | --- | --- |
| `syntheticFulfilledCount` | `2` | `OBSERVED` |
| `blockedRequestCount` | `1` | `OBSERVED` |
| `postAttemptCount` | `0` | `OBSERVED` |
| `proxyDeniedHttpCount` (Layer 2 runtime) | `0` | `OBSERVED` |
| `proxyDeniedConnectCount` (Layer 2 runtime) | `0` | `OBSERVED` |
| `observedExternalHttpResponseCount` | `0` | `OBSERVED` |
| `observedProductionHttpResponseCount` | `0` | `OBSERVED` |
| `successfulExternalHttpResponseCount` | `0` | `OBSERVED` |
| `successfulProductionHttpResponseCount` | `0` | `OBSERVED` |
| `observedContextEventCounts` | `requests: 3` (`pageRequests: 3`, `serviceWorkerRequests: 0`), `syntheticResponses: 2`, `failedRequests: 1` | `OBSERVED` |

### 5.2. Hạng mục Phase 2 (`AUD-35B`) — Giữ nguyên `NOT TESTED`

- Toolbar click thật (`chrome.action.onClicked`) Scenarios A / B / C / D: **`NOT TESTED`**
- MV3 Service Worker `idle → inactive → wake-up`: **`NOT TESTED`**
- Runtime `DOMParser.parseFromString` call site `1170` (`application/xml`, XLSX): **`NOT TESTED`**
- Runtime `DOMParser.parseFromString` call site `1408` (`text/html`, `scanSingleClass`): **`NOT TESTED`**
- Runtime `DOMParser.parseFromString` call site `2479` (`text/html`, `prefetchColumn`): **`NOT TESTED`**
- Trusted Types theo MIME (`application/xml`, `text/html`): **`NOT TESTED`**
- Google Chrome branded manual smoke: **`NOT TESTED`**
- `DOMParser.parseFromString` call site `3166` (`text/html`, pre-save): **`NOT TESTED`** *(0-POST policy)*

---

## 6. Tách biệt Bằng chứng: Local Self-Check vs Real Browser vs Historical GitHub CI

### 6.1. Historical GitHub CI (Chỉ áp dụng cho commit đã công bố — KHÔNG chạy `probe:telemetry` hay browser Phase 1)

| Commit | CI Run ID | Kết quả GitHub Actions |
| --- | --- | --- |
| `db720349c41e91d74055bcf74e97fc67436c8b48` | `52096571811` (Run #12) | `SUCCESS` — `85/85` tests |
| `1b1d02f85cb9ee974c9efe5305b791ed65d53175` | `52123709615` | `SUCCESS` — `86/86` tests |
| `24ad7a9a0b7e421081674166dce017017025efea` | `52130798073` | `SUCCESS` — `86/86` tests |

### 6.2. Local Verification sau Telemetry v4 (Chưa có CI run)

- `npm --prefix tools/aud35-harness run probe:telemetry`: **`18/18 PASS`** (`aud35a-telemetry-selfcheck-v2`)
- `npm --prefix tools/aud35-harness run probe:proxy`: **`PASS`** (HTTP `403`, CONNECT `403`, `0` forwarding code path)
- Real Playwright Chromium `161.0.8219.4` Phase 1 (`--headless-new`): **`PASS`** (`aud35a-phase1-report-v4`); headed (`headless: false`) **`BLOCKED`** do thiếu `$DISPLAY`
- `npm test` (root): **`86/86 PASS`** (`0` fail, `0` skip, `0` file harness bị Node auto-discover)
- `npm audit --omit=dev`: **`PASS`** (`found 0 vulnerabilities`)
- `npm run build` & `npm run verify`: **`PASS`**
- Deterministic Build #2 (`TDY_DIST_DIR=.tmp_build2 npm run build`): **`PASS`** (khớp byte-for-byte với `dist/`)

### 6.3. Tính toàn vẹn Artifact Baseline `v2026.12.27.0554`

| Artifact | Kích thước | SHA-256 xác minh cục bộ | So với baseline `0554` |
| --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` (và `docs/...`) | `64,834` chars (headroom `702`) | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` | **MATCH 100%** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` | `66,462` bytes | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` | **MATCH 100%** |
| `package-lock.json` (root) | `19,388` bytes | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | **MATCH 100%** |

---

## 7. Trạng thái Release Gates & Kết luận Tách biệt

| Gate / Hạng mục | Trạng thái |
| --- | --- |
| `P0-04 Source + DOM` & Global AJAX Hooks inventory | **VERIFIED** |
| `P0-04 Live POST Write — Wire Capture` | **NOT VERIFIED** |
| `CourseList Write` / `MiddleCourseMarkInput Write` | **NO-GO** |
| `Bookmarklet LTS` / `Extension v2.0 Write Adapter` | **NO-GO** |
| Phase 2 Full Chrome MV3 E2E & Trusted Types (`AUD-35B` / `AUD-35C`) | **NOT TESTED** / **NOT VERIFIED** |

- **Telemetry contract**: **`PASS`** (đổi tên response-count v4 không giữ alias cũ, chuẩn hóa 2xx/non-2xx & exact Production host, bổ sung `egressBreakdown` và phân loại initiator).
- **Telemetry self-check**: **`PASS`** (`18/18` cases trên `aud35a-telemetry-selfcheck-v2`).
- **Real Chromium Phase 1**: **`PASS`** trên `--headless-new` (`161.0.8219.4`, Playwright `1.66.1`, `egressSafetyGate.passed === true`, MV3 SW active); chế độ headed `headless: false` **`BLOCKED`** trong container Linux không có `$DISPLAY`.
- **Phase 2**: **`NOT TESTED`**.
