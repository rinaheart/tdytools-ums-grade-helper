# AUD-35A Audit Report — Network Boundary Final, Mutually-Exclusive Telemetry v5 & MV3 Service Worker Proxy Canary

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Branch**: `main` (main-only workflow; không tạo branch, không rewrite lịch sử, không push)
- **Product Version**: `v2026.12.27.0554` (bất biến; không sửa `src/`, `version.json`, root `package.json`, root `package-lock.json`, root `.gitignore`, `scripts/`, `.github/workflows/`, `preview/`, `proxy/deny-all-proxy.mjs` hay extension runtime)
- **Audit Scope**: Hoàn thiện chuẩn ranh giới mạng **AUD-35A-NETWORK-BOUNDARY-FINAL** (Telemetry schema `v5`): phân hoạch 4 chỉ số phản hồi HTTP thành hai tập **Non-Production** và **Production** loại trừ lẫn nhau (0 double-counting), chuẩn hóa đối chiếu **proxy-generated HTTP 403** (`X-AUD35-Proxy: deny-all` + proxy `DENIED_403` log) tách biệt khỏi **remote-origin HTTP 403**, sửa kiểm thử redirect theo đúng **Playwright 2-Request lifecycle** (`redirectedFrom()` / `redirectedTo()`), bổ sung phân loại initiator 3 nhánh (`page` / `service-worker` / `unknown`), chạy xác minh trực tiếp trên **Playwright Chromium thật `161.0.8219.4`** cho cả **Probe A** (MV3 Service Worker + Layer 1/Layer 2) và **Probe B** (Layer 2-only proxy backstop canary có fail-closed host resolver), và giữ nguyên toàn bộ Phase 2 ở `NOT TESTED`.

---

## 1. Phân hoạch Metric Cũ / Mới (Mutually-Exclusive Partition — Schema v5)

### 1.1. Thay đổi từ v4 sang v5

Ở v4, `observedExternalHttpResponseCount` đếm cả Production lẫn non-Production trong khi `successfulExternalHttpResponseCount` chỉ đếm non-Production `2xx`. Trong v5, bốn chỉ số phản hồi từ remote origin được chuẩn hóa thành **hai nhóm loại trừ lẫn nhau hoàn toàn** (xóa sạch toàn bộ tên cũ `observedExternalHttpResponseCount`, `successfulExternalHttpResponseCount`, `successfulExternalHttpRequests`, `successfulProductionRequests`):

| Schema cũ (v4) | Schema chuẩn hóa (v5) | Định nghĩa chính xác (đếm HTTP response events) |
| --- | --- | --- |
| `observedExternalHttpResponseCount` *(đếm chồng cả Production)* | **`observedNonProductionHttpResponseCount`** | Mọi non-synthetic, non-proxy-denial remote-origin HTTP(S) response **ngoài** exact Production host (`cd.huemed-univ.edu.vn`), mọi status (`2xx`/`3xx`/`4xx`/`5xx`). |
| `observedProductionHttpResponseCount` | **`observedProductionHttpResponseCount`** | Mọi non-synthetic, non-proxy-denial remote-origin HTTP(S) response **tới** exact Production host `cd.huemed-univ.edu.vn` (không phân biệt hoa/thường), mọi status. |
| `successfulExternalHttpResponseCount` | **`successfulNonProductionHttpResponseCount`** | Chỉ HTTP `2xx` (`200 <= status < 300`) non-synthetic, non-proxy-denial thuộc **Non-Production**. |
| `successfulProductionHttpResponseCount` | **`successfulProductionHttpResponseCount`** | Chỉ HTTP `2xx` (`200 <= status < 300`) non-synthetic, non-proxy-denial thuộc **Production**. |

**Bất biến phân hoạch (0 double-counting)**:
```text
Total observed remote non-synthetic responses
  = observedNonProductionHttpResponseCount + observedProductionHttpResponseCount
```
- **Exact Production hostname**: `cd.huemed-univ.edu.vn` (case-insensitive). Subdomain (`sub.cd.huemed-univ.edu.vn`) và domain giả mạo (`cd.huemed-univ.edu.vn.evil.invalid`) thuộc nhóm **Non-Production**.
- **Schema versions**: `aud35a-phase1-report-v5`, `aud35a-phase2-session-v5`, `aud35a-telemetry-selfcheck-v3`, `aud35a-sw-proxy-canary-v1`.
- **Trạng thái thiếu quan sát**: Mọi metric dùng `{ value, status, scope }`; khi trình duyệt chưa mở hoặc thiếu log Layer 2 proxy, trả `NOT OBSERVED` / `NOT VERIFIED` (`value: null` khi chưa có leak dương; không bao giờ suy diễn `0`).

---

## 2. Phân biệt Proxy-Generated 403 vs Remote-Origin 403 & Egress Safety Gate

### 2.1. Tách biệt 6 nhóm lưu lượng & tương quan Layer 2

1. **Layer 1 synthetic fulfillment** (`WeakSet` + header `X-AUD35-Fixture`).
2. **Layer 1 request abort** (`ABORTED` / `POST_BLOCKED`).
3. **Layer 2 HTTP proxy denial** (blocked outbound attempt, **không** phải remote egress): xác thực đồng thời bằng `status === 403`, header `X-AUD35-Proxy: deny-all`, khớp bản ghi `DENIED_403` (`type: "HTTP"`) trong `proxyHttpLog`, và `proxy.hasForwardingCodePath === false`.
4. **Layer 2 HTTPS CONNECT denial** (blocked outbound attempt, ghi riêng trong `proxyDeniedConnectCount`).
5. **Remote-origin HTTP response** (tách rời Non-Production vs Production).
6. **Remote-origin HTTP 2xx response** (tách rời Non-Production vs Production).

- Nếu response có header `X-AUD35-Proxy: deny-all` nhưng **không** đối chiếu được với `proxyHttpLog` (ví dụ log rỗng hoặc header bị giả mạo), `classifyNonSyntheticResponses()` đánh dấu là `ambiguousProxyResponses`, chuyển các metric remote sang **`NOT VERIFIED`** và làm **FAIL** `evaluateEgressSafetyGate`.
- HTTP `403` không có header `X-AUD35-Proxy: deny-all` luôn được phân loại là **remote-origin HTTP 403** (`observedNonProduction` hoặc `observedProduction`) và làm **FAIL** gate.

### 2.2. Egress Safety Gate (`evaluateEgressSafetyGate`) & `egressBreakdown`

Gate chỉ **PASS** khi cả 5 điều kiện đều `true`:
1. `observedNonProductionHttpResponseCount`: `status === "OBSERVED" && value === 0`
2. `observedProductionHttpResponseCount`: `status === "OBSERVED" && value === 0`
3. `postAttemptCount`: `status === "OBSERVED" && value === 0`
4. Layer 2 proxy có quan sát runtime hợp lệ (`proxyDeniedHttpCount` và `proxyDeniedConnectCount` đều `OBSERVED` dạng số; không có log ngoài `DENIED_403`)
5. `noProxyForwardingPath === true` (`proxy.hasForwardingCodePath === false`)

Cấu trúc `egressBreakdown` chuẩn hóa (0 double-counting):
- `layer1SyntheticFulfilled`
- `layer1Aborted`
- `layer2ProxyDeniedHttp`
- `layer2ProxyDeniedConnect`
- `remoteNonProductionResponses`
- `remoteProductionResponses`
- `remoteSuccessful2xxResponses` (`{ nonProduction, production }`)

---

## 3. Tự kiểm chứng Telemetry Độc lập — `telemetry-selfcheck.mjs` v3 (`21/21 PASS`)

Chạy cục bộ qua `npm --prefix tools/aud35-harness run probe:telemetry` (`node:assert/strict`, `0` lưu lượng mạng, không bị root `node --test` auto-discover). Toàn bộ `18` hạng mục cũ đã được nâng cấp theo phân hoạch v5 cộng thêm các ca mới về **2-Request redirect**, **proxy 403 correlation** và **3-way initiator** (tổng **`21/21 PASS`**):

| Nhóm | Ca kiểm chứng (`aud35a-telemetry-selfcheck-v3`) | Kết quả |
| --- | --- | --- |
| Lifecycle & Contract | `case-01-browser-not-launched`: 9/9 `NOT OBSERVED` (`null`), 0 alias cũ, gate `FAIL` | **`PASS`** |
| Synthetic | `case-02-synthetic-valid`: `WeakSet` + `X-AUD35-Fixture` → synthetic (`0` remote), gate `PASS` | **`PASS`** |
| Synthetic | `case-03-synthetic-header-without-weakset`: chỉ có header → remote Production (`0` non-Prod), gate `FAIL` | **`PASS`** |
| Synthetic | `case-04-synthetic-weakset-without-header`: chỉ có `WeakSet` → remote Production (`0` non-Prod), gate `FAIL` | **`PASS`** |
| HTTP Status | `case-05-nonprod-http-200`, `case-06-nonprod-http-204`, `case-07-http-299-and-300-boundary`, `case-08-nonprod-http-302` | **`PASS`** |
| Proxy vs Remote | `case-09-remote-origin-http-403`: remote `403` (không có `X-AUD35-Proxy`) → `observedNonProduction=1`, `2xx=0`, gate `FAIL` | **`PASS`** |
| HTTP Status (Disjoint) | `case-10-production-http-200-disjoint`, `case-11-production-http-302-disjoint`, `case-12-production-http-500-disjoint` (`observedNonProduction=0`, 0 double-counting) | **`PASS`** |
| Exact Hostname | `case-13-production-hostname-partition`: `cd.huemed-univ.edu.vn` & `CD.HUEMED-UNIV.EDU.VN` (`2`) vs subdomain & `.evil.invalid` (`2`), tổng `2+2=4` | **`PASS`** |
| Redirect (2 Requests) | `case-14-redirect-lifecycle-two-requests`: `Request A` (`GET /redirect`, `302 Location: /final`) → `Request B` (`GET /final`, `redirectedFrom() === Request A`, `200`): `requests=2`, `responses=2`, `nonProdObserved=2`, `nonProd2xx=1` | **`PASS`** |
| Redirect (Cross-Host) | `case-15-redirect-cross-host-nonprod-to-prod`: Non-Prod `302` → Prod `200`: `nonProdObserved=1`/`2xx=0`, `prodObserved=1`/`2xx=1` | **`PASS`** |
| 0-POST Policy | `case-16-post-dedup-and-abort`: dedup `request` event + route handler (`postAttemptCount=1`), abort, `onPostDetected`, gate `FAIL` | **`PASS`** |
| Missing Proxy Logs | `case-17-missing-proxy-logs`: proxy `NOT OBSERVED`, remote `NOT VERIFIED` (`null` khi 0, giữ nguyên `1` khi có leak), gate `FAIL` | **`PASS`** |
| Proxy vs Remote | `case-18-proxy-generated-403-corroborated`: `403` + `X-AUD35-Proxy: deny-all` khớp `proxyHttpLog` → `proxyDeniedHttpCount=1`, `0` remote response, gate `PASS` | **`PASS`** |
| Proxy vs Remote | `case-19-ambiguous-proxy-403-not-verified`: `X-AUD35-Proxy: deny-all` không khớp `proxyHttpLog` → `ambiguousProxyResponses=1`, `NOT VERIFIED`, gate `FAIL` | **`PASS`** |
| Safety Gate | `case-20-connect-denial-and-compromised-proxy`: CONNECT `DENIED_403` tách riêng khỏi remote; proxy có forwarding hoặc log bất thường → `NOT VERIFIED` + gate `FAIL` | **`PASS`** |
| Gate & Initiators | `case-21-gate-strictness-and-three-way-initiators`: `value: 0` với `NOT VERIFIED`/`NOT OBSERVED` vẫn FAIL gate; phân loại 3 nhánh `page` / `service-worker` / `unknown` | **`PASS`** |

---

## 4. Real MV3 Service Worker Integration Probes (Chromium `161.0.8219.4` / Playwright `1.66.1`)

Chạy trực tiếp trên unpacked product extension `dist/extension` (`v2026.12.27.0554`, `chrome-extension://acpmpdjhdhppehjfcofhdeicbhiphlml/background.js`, không sửa extension, không đặt `serviceWorkers: "block"`, giữ nguyên `--host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"`):

```bash
PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright" npm --prefix tools/aud35-harness run probe:sw-canary
```

### 4.1. Probe A — Layer 1 (`context.route("**/*")`) + Layer 2 active với SW-originated GET

- **Mục tiêu**: `GET https://sw-probe-a-https.invalid/aud35-sw-layer1-https` và `GET http://sw-probe-a-http.invalid/aud35-sw-layer1-http` khởi phát trực tiếp từ `Worker.evaluate()` trên MV3 Extension Service Worker `background.js`.
- **Kết quả thực nghiệm (`status: "PASS"`)**:
  - `observedByBrowserContextRequestEvent`: **`2`**
  - `observedWithServiceWorkerInitiator`: **`2`** (`initiator: "service-worker"`)
  - `requestServiceWorkerMatchesExactExtensionWorker`: **`true`** (`request.serviceWorker().url() === chrome-extension://acpmpdjhdhppehjfcofhdeicbhiphlml/background.js`)
  - `observedByPageRequestEvent`: **`0`** (phân tách sạch khỏi page requests)
  - `observedByLayer1RouteHandler`: **`2`** — cả HTTPS và HTTP đều bị **Layer 1 `context.route()` abort** (`decision: "ABORTED"`, `net::ERR_BLOCKED_BY_CLIENT.Inspector`, worker nhận `TypeError: Failed to fetch`).
  - `layer2ProxyConnectEntries`: `0`, `layer2ProxyHttpEntries`: `0` (bị chặn trước khi chạm Layer 2).
  - `egressSafetyGate.passed`: **`true`**.
  - *(Phân biệt rõ: Probe A kiểm chứng **SW-originated `fetch()`** trên Playwright `1.66.1` / Chromium `161.0.8219.4`; không suy diễn rằng Layer 1 bao phủ mọi trường hợp Page request bị một Page Service Worker chặn/fulfill hoặc tác vụ nội bộ trình duyệt.)*

### 4.2. Probe B — Layer 2-Only Chromium Proxy Backstop Canary (KHÔNG đăng ký Layer 1 route)

- **Cấu hình fail-closed đã xác minh**: `--proxy-server=http://127.0.0.1:<port>`, `proxy.hasForwardingCodePath === false`, `--host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"`, **không** đăng ký `context.route()`.
- **Mục tiêu**: `GET https://sw-canary-https.invalid/aud35-sw-layer2-connect-canary` và `GET http://sw-canary-http.invalid/aud35-sw-layer2-http-canary` từ MV3 Extension Service Worker `background.js`.
- **Kết quả thực nghiệm (`status: "PASS"`)**:
  - **HTTPS CONNECT canary**: Chromium gửi `CONNECT sw-canary-https.invalid:443` tới local loopback proxy → proxy ghi nhận **`DENIED_403`** (`totalProxyConnectDenied: 1`), trình duyệt hủy kết nối (`net::ERR_TUNNEL_CONNECTION_FAILED`), worker nhận `TypeError: Failed to fetch`.
  - **HTTP GET canary**: Chromium gửi `GET http://sw-canary-http.invalid/aud35-sw-layer2-http-canary` tới local loopback proxy → proxy ghi nhận **`DENIED_403`** (`totalProxyHttpDenied: 1`, trả `403` + `X-AUD35-Proxy: deny-all`), trình duyệt fail fetch (`net::ERR_FAILED`, `TypeError: Failed to fetch`).
  - **Fail-closed host resolver**: `resolverDidNotSuppressProxyDelivery: true` — chứng minh quy tắc `MAP * ~NOTFOUND, EXCLUDE 127.0.0.1` khóa DNS trực tiếp mà không làm mất phép đo `CONNECT` / `HTTP` tới loopback proxy.
  - `zeroRemoteOriginResponses: true`, `zeroPostAttempts: true`, `noForwardingCodePath: true`.

### 4.3. Ma trận đánh giá Hai tầng

| Tình huống | Kết quả thực nghiệm |
| --- | --- |
| Page GET (`Phase 1`, `--headless-new`) | **`PASS`** — Layer 1 fulfill synthetic (`2`) & abort `https://blocked.invalid/` (`1`), `0` proxy traffic, `pageRequests: 3` |
| Page request được SW xử lý/fulfill | **`NOT TESTED`** — phân biệt riêng với SW-originated `fetch()`, không suy diễn tương đương |
| SW-originated GET, Layer 1 active (`Probe A`) | **`PASS`** — `BrowserContext` & Layer 1 `context.route()` quan sát (`request.serviceWorker()` khớp exact extension SW) và abort cả HTTPS & HTTP (`2/2`) |
| SW-originated GET, Layer 2-only (`Probe B`) | **`PASS`** — Chromium gửi qua local proxy; proxy từ chối `CONNECT` (`1`) và `HTTP` (`1`) với `DENIED_403`, `0` remote response, `0` POST |
| Proxy thiếu runtime logs | **`NOT VERIFIED`** (`case-17`, gate `FAIL`) |
| Proxy có forwarding code path / log bất thường | **`FAIL`** (`case-20`, `NOT VERIFIED` + gate `FAIL`) |

---

## 5. Xác minh Real Chromium Phase 1 (`aud35a-phase1-report-v5`) & Hạng mục Phase 2

### 5.1. Real Chromium Phase 1 (`--headless-new`, Chromium `161.0.8219.4`, Playwright `1.66.1`)

- `overallPhase1Status`: **`PASS`** (exit code `0`)
- `observedServiceWorkersInContext`: **`1`** (`chrome-extension://acpmpdjhdhppehjfcofhdeicbhiphlml/background.js`)
- `egressSafetyGate.passed`: **`true`** (`observedNonProductionZero`, `observedProductionZero`, `postAttemptZero`, `proxyLayerObserved`, `noProxyForwardingPath` đều `true`)
- **Initiator breakdown**: `requests: 3` (`pageRequests: 3`, `serviceWorkerRequests: 0`, `unknownInitiatorRequests: 0`)
- **Egress breakdown**: `layer1SyntheticFulfilled: 2`, `layer1Aborted: 1`, `layer2ProxyDeniedHttp: 0`, `layer2ProxyDeniedConnect: 0`, `remoteNonProductionResponses: 0`, `remoteProductionResponses: 0`, `remoteSuccessful2xxResponses: { nonProduction: 0, production: 0 }`
- Chế độ headed (`headless: false`): **`BLOCKED`** trong container Linux do không có `$DISPLAY`.

### 5.2. Hạng mục Phase 2 (`AUD-35B`) — Giữ nguyên `NOT TESTED`

- Click thật nút toolbar (`chrome.action.onClicked`) Scenarios A / B / C / D: **`NOT TESTED`**
- MV3 Service Worker `idle → inactive → wake-up`: **`NOT TESTED`**
- Runtime `DOMParser.parseFromString` call site `1170` (`application/xml`, XLSX): **`NOT TESTED`**
- Runtime `DOMParser.parseFromString` call site `1408` (`text/html`, `scanSingleClass`): **`NOT TESTED`**
- Runtime `DOMParser.parseFromString` call site `2479` (`text/html`, `prefetchColumn`): **`NOT TESTED`**
- Trusted Types theo MIME (`application/xml`, `text/html`): **`NOT TESTED`**
- Google Chrome branded manual smoke: **`NOT TESTED`**
- `DOMParser.parseFromString` call site `3166` (`text/html`, pre-save): **`NOT TESTED`** *(0-POST policy)*

---

## 6. Phân tách Bằng chứng: Local Self-Check vs Real Chromium vs Historical GitHub CI

### 6.1. Historical GitHub CI (Chỉ áp dụng cho commit lịch sử — workflow CI không chạy `probe:telemetry`, `probe:sw-canary` hay browser Phase 1)

| Commit | CI Run ID | Kết quả |
| --- | --- | --- |
| `db720349c41e91d74055bcf74e97fc67436c8b48` | `52096571811` (Run #12) | `SUCCESS` — `85/85` tests |
| `1b1d02f85cb9ee974c9efe5305b791ed65d53175` | `52123709615` | `SUCCESS` — `86/86` tests |
| `24ad7a9a0b7e421081674166dce017017025efea` | `52130798073` | `SUCCESS` — `86/86` tests |

### 6.2. Local Verification & Real Chromium Integration (Sau chuẩn hóa v5)

- `npm --prefix tools/aud35-harness run probe:telemetry`: **`21/21 PASS`** (`aud35a-telemetry-selfcheck-v3`)
- `npm --prefix tools/aud35-harness run probe:proxy`: **`PASS`** (`HTTP 403`, `CONNECT 403`, `0` forwarding path)
- `npm --prefix tools/aud35-harness run probe:sw-canary`: **`PASS`** (Probe A `PASS` + Probe B `PASS` trên Chromium `161.0.8219.4`)
- Real Chromium Phase 1 (`--headless-new`, `aud35a-phase1-report-v5`): **`PASS`**
- Root `npm test`: **`86/86 PASS`** (`0` fail, `0` skip, `0` file harness bị auto-discover)
- `npm audit --omit=dev`: **`PASS`** (`found 0 vulnerabilities`)
- `npm run build` & `npm run verify` & Deterministic Build #2: **`PASS`**

### 6.3. Tính toàn vẹn Artifact Baseline `v2026.12.27.0554`

| Artifact | Kích thước | SHA-256 xác minh cục bộ | So với baseline `0554` |
| --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` & `docs/...` | `64,834` chars (headroom `702`) | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` | **MATCH 100%** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` | `66,462` bytes | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` | **MATCH 100%** |
| `package-lock.json` (root) | `19,388` bytes | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | **MATCH 100%** |

---

## 7. Giới hạn Chưa Kiểm tra được & Kết luận Riêng

- **Application-layer only**: Hai lớp không thay thế OS-level packet firewall (không chứng minh `0` raw socket/UDP ngoài proxy).
- **Page request bị Page Service Worker chặn/fulfill**: chưa kiểm thử thực nghiệm trong phạm vi Phase 1 (`NOT TESTED`), không gộp chung với SW-originated `fetch()`.
- **Headed GUI (`headless: false`)**: `BLOCKED` trong container không có `$DISPLAY`.
- **Release Gates**: giữ nguyên `P0-04 Live POST Write` = `NOT VERIFIED`; `CourseList Write` / `MiddleCourseMarkInput Write` / `Bookmarklet LTS` / `Extension v2.0 Write Adapter` = `NO-GO`.

**Kết luận riêng**:
- **Metric contract**: **`PASS`**
- **Redirect lifecycle tests**: **`PASS`**
- **Layer 1 Service Worker routing**: **`PASS`** *(đối với SW-originated `fetch()` trên Playwright `1.66.1` / Chromium `161.0.8219.4`; Page-SW interception vẫn tách biệt & `NOT TESTED`)*
- **Layer 2 browser proxy canary**: **`PASS`** *(Probe B: real Chromium `CONNECT` + `HTTP` `DENIED_403` với fail-closed resolver)*
- **Overall AUD-35A network boundary**: **`PASS`** *(trong ranh giới application-layer HTTP(S) trên `--headless-new`; chế độ headed `BLOCKED` do thiếu `$DISPLAY`)*
- **AUD-35B Phase 2**: Xem chi tiết kết quả mở rộng tại `docs/audit/AUD-35B-REPORT.md` *(automated read-only preflight, DOMParser/Trusted Types matrix, 5-cycle MV3 soak & stress `PASS`; human headed toolbar click, uninstrumented MV3 cold wake-up, Branded Chrome smoke vẫn `BLOCKED`, call site `3166` giữ nguyên `NOT TESTED`)*.

---

## 8. Đồng bộ Nâng cấp P0 từ `AUD-35B` (Schema `v6` / Self-Check `v4`)

Sau khi hoàn thiện chuẩn `v5`, vòng `AUD-35B` đã bổ sung 3 lớp gia cố P0 cho harness mà không thay đổi bất kỳ artifact sản phẩm `v2026.12.27.0554` nào (xem báo cáo đầy đủ tại `docs/audit/AUD-35B-REPORT.md`):

1. **Cách ly đường dẫn runtime ngoài repository (`tools/aud35-harness/runtime-paths.mjs`)**: Toàn bộ Chromium profile, báo cáo JSON và fixture XLSX mới đều ghi ra `<os.tmpdir()>/tdytools-aud35-runtime` (hoặc `AUD35_RUNTIME_DIR` ngoài `REPO_ROOT`), tự động từ chối mọi đường dẫn bên trong repo và dọn profile sau `context.close()` (`0` byte thay đổi trong `.profile/` và `reports/` legacy).
2. **Fail-Closed Egress Gate & Proxy Lifecycle Snapshot**: `evaluateEgressSafetyGate()` yêu cầu tường minh `options.proxyForwardingCodePath === false`; `deny-all-proxy.mjs` cung cấp `PROXY_STATES` + `getRuntimeSnapshot()` để mảng log rỗng khi proxy `NOT_STARTED`/`START_FAILED` không bao giờ vượt qua gate.
3. **Tương quan 1-đối-1 bằng `X-AUD35-Proxy-Request-Id`**: Mỗi phản hồi `403` từ proxy mang `requestId` duy nhất khớp 1-1 với đúng 1 dòng `proxyHttpLog` (không cho phép tái sử dụng hoặc trùng ID). Bộ tự kiểm chứng `probe:telemetry` nâng lên **`44/44 PASS`** (`aud35a-telemetry-selfcheck-v4`).

