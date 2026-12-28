# AUD-36 Audit Report — Runtime Path Containment, Proxy Session Proof, Active-Run Cleaner & Repository Hygiene

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Branch**: `aud36/harness-repo-hygiene` (PR #1, branched from `main` at `ec602ff`)
- **Product Baseline**: `v2026.12.27.0554` *(bất biến — 0 thay đổi trên `src/`, `version.json`, `scripts/`, `preview/`, `server.js`, root `package.json`, root `package-lock.json`, root `.gitignore`, `docs/latest.json`, `docs/NhapDiem_*`, hay `.github/workflows/`)*
- **0-POST Safety Policy**: **ENFORCED** (`0` POST attempts; `DOMParser` call site `3166` vẫn `NOT TESTED`)
- **AUD-36 Verdict**: **`PASS` (trên phạm vi đã kiểm chứng cục bộ; xem Mục 8 về giới hạn chưa kiểm chứng & trạng thái CI)**

---

## 1. Tổng hợp Finding đã xử lý & Còn mở

| ID | Mức độ | Finding | Trạng thái | Cách xử lý |
| --- | --- | --- | --- | --- |
| **AUD36-P1-01** | **P1** | Runtime path helpers chưa confinement chặt vào từng base directory (`../`, traversal, prefix collision, Windows/UNC, symlink) | **CLOSED** | Bổ sung `assertPathWithin()`, `validateRunId()`, `assertSafeRelativeInput()`, chặn null byte/Windows drive/UNC/backslash, kiểm tra separator-aware `path.relative()`, và xác minh canonical path **lại sau `mkdirSync`** ở toàn bộ `runRoot`, `profilesRoot`, `reportsDir`, `fixturesDir`, `tracesDir`, `getProfileDir()`, `getReportPath()`, `getFixturePath()`, `getTracePath()`, `cleanupProfileDir()`. |
| **AUD36-P1-02** | **P1** | Proxy lifecycle chưa chứng minh proxy listening trên loopback trong toàn bộ browser session interval | **CLOSED** | Nâng cấp `deny-all-proxy.mjs` tách bạch `currentlyBoundLoopback`/`currentlyListening` khỏi `lastBoundLoopback`, bắt sự kiện `close` bất thường (`unexpectedClose`). Bổ sung `createBrowserSessionTracker(proxy)` và cập nhật toàn bộ 7 scenario runner. Cập nhật `inspectProxyRuntimeState()`, `buildTelemetryMetrics()`, `evaluateEgressSafetyGate()` kiểm tra quan hệ thời gian `proxy.startedAt <= browserSessionStartedAt <= browserSessionEndedAt <= proxy.stoppedAt`, `contextClosed`, và listener flags (fail-closed). |
| **AUD36-P2-01** | **P2** | `cleanExternalRuntimeProfiles()` chưa bảo vệ profile của campaign đang chạy | **CLOSED** | Thêm marker vòng đời `run-state.json` (`ACTIVE` → `COMPLETED` chỉ khi `markCompleted({ browserContextClosed: true })`). Cleaner **bỏ qua** (fail-closed, không tự xóa lock) các run `ACTIVE`, thiếu lock (`MISSING_LIFECYCLE_LOCK`), lock lỗi/lệch `runId`/symlink (`INVALID_LIFECYCLE_LOCK*`). |
| **AUD36-P2-02** | **P2** | Khẳng định PII trong AUD-36 report ban đầu quá rộng so với bằng chứng | **CLOSED** | Quét read-only bổ sung toàn bộ `239` file văn bản/metadata UTF-8 (chỉ ghi loại và số lượng, 0 giá trị nhạy cảm) và phân tách rạch ròi 5 nhóm bằng chứng — liệt kê minh bạch `40` file SQLite phụ và `108` file binary/LevelDB/cache **chưa kiểm tra đầy đủ** (xem Mục 6). |
| **AUD36-P1-03** | **P1** | `402` file `.profile/` & `6` file `reports/` bị Git track | **CLOSED** | `git rm -r --cached` gỡ tracking khỏi index; giữ nguyên file vật lý trên đĩa; `.gitignore` chặn tái tracking; không rewrite Git history. |
| **AUD37 / AUD38** | **Ngoài phạm vi** | CI SHA pinning, `pull_request` trigger, `server.js` bind/error hardening, `express` → `devDependencies`, DOM Clobbering `src/core/ums-grade-helper.js:461` | **DEFERRED (OPEN)** | Tách sang **AUD-37** (CI/CD & Dev Env) và **AUD-38** (v1 maintenance release riêng) theo đúng ranh giới bất biến baseline `0554`. |

---

## 2. Kết quả Regression & Test Case mới (`case-53` → `case-70`)

Schema tự kiểm chứng: **`aud36-telemetry-selfcheck-v6`** — **`70/70 PASS`** (`0` fail, `0` skip; giữ nguyên toàn bộ `case-01`..`case-52` và không làm yếu bất kỳ assertion nào).

| Kiểm tra | Lệnh thực thi | Kết quả |
| --- | --- | --- |
| Clean install & lockfile immutability | `npm ci` + SHA-256 `package-lock.json` | **`PASS`** (unchanged) |
| Root unit/regression suite | `npm test` | **`86/86 PASS`** (`0` fail, `0` skip) |
| Root dependency audit (full) | `npm audit` | **`0 vulnerabilities`** |
| Root dependency audit (prod only) | `npm audit --omit=dev` | **`0 vulnerabilities`** |
| Build, verify & public privacy audit | `npm run build && npm run verify` | **`PASS`** |
| Deterministic build #2 | `TDY_DIST_DIR=.tmp_build2 npm run build` | **`MATCH 100%`** |
| Harness proxy self-probe | `npm --prefix tools/aud35-harness run probe:proxy` | **`PASS`** (`currentlyListening: true`, `currentlyBoundLoopback: true`, `lastBoundLoopback: true`, `everStarted: true`, `startCount: 1`, `noForwardingCodePath: true`) |
| Harness telemetry/confinement/lifecycle self-check | `npm --prefix tools/aud35-harness run probe:telemetry` | **`70/70 PASS`** (`aud36-telemetry-selfcheck-v6`) |
| Safe external profile cleaner | `npm --prefix tools/aud35-harness run clean:profile` | **`PASS`** (runtime root `/tmp/tdytools-aud35-runtime`; giữ nguyên `402` file `.profile/` & `6` file `reports/` vật lý) |

Các test case cập nhật & bổ sung mới:
- `case-01`: bổ sung kiểm tra `proxySessionIntervalVerified: false` trong `gate.checks`.
- `case-37`: cập nhật kiểm định rõ `currentlyBoundLoopback`/`currentlyListening` vs `lastBoundLoopback`; **`STOPPED` không có completed browser session phải `startupVerified: false` & `sessionCoverageVerified: false`**.
- `case-44`: khớp thông báo từ chối chặt hơn của `assertPathWithin` trong `cleanupProfileDir()`.
- `case-50`: xác minh `ACTIVE` run bị bỏ qua (`ACTIVE_RUN`), chỉ dọn sau `markCompleted({ browserContextClosed: true })`.
- `case-53` → `case-59`: **Path Containment** (chi tiết Mục 4) — `7/7 PASS`.
- `case-60` → `case-65`: **Temporal Proxy Lifecycle Fault Injection** (chi tiết Mục 3) — `6/6 PASS`.
- `case-66` → `case-70`: **Active Run Protection in Profile Cleaner** (chi tiết Mục 5) — `5/5 PASS`.

---

## 3. Bằng chứng Temporal Proxy Lifecycle (`AUD36-P1-02`)

1. **Phân biệt rõ trạng thái hiện tại vs lịch sử trong `deny-all-proxy.mjs`:**
   - `currentlyListening`: `Boolean(server && server.listening && state === "STARTED")`
   - `currentlyBoundLoopback`: `currentlyListening && host === "127.0.0.1" && boundPort > 0`
   - `lastBoundLoopback`: cờ lịch sử riêng biệt; `boundLoopback` và `port` **chỉ phản ánh `currentlyBoundLoopback`**, tuyệt đối không suy diễn từ `lastBoundPort`.
   - Listener `server.once("close")` ghi nhận `unexpectedClose: true` nếu socket đóng ngoài `stop()`.
2. **Gắn `createBrowserSessionTracker(proxy)` vào toàn bộ 7 scenario runners:**
   - `phase1-probe.mjs`, `phase2-runner.mjs`, `phase2-preflight-campaign.mjs`, `domparser-tt-matrix.mjs`, `mv3-lifecycle-soak.mjs`, `sw-proxy-canary.mjs` (Probe A & B), `soak-stress-campaign.mjs` (H4 & Part J).
   - Thứ tự cưỡng bức: `proxy.start()` → `sessionTracker.markStart()` → `launchPersistentContext()` → `context.close()` → `sessionTracker.markEnd({ closed: contextClosed })` → `proxy.stop()` → `runtime.markCompleted({ browserContextClosed: true })`.
3. **Kết quả Fault Injection (`telemetry-selfcheck.mjs`):**
   - `case-60` (`proxy.stoppedAt < browserSessionStartedAt`): `sessionCoverageVerified: false`, `NOT OBSERVED` / `NOT VERIFIED`, gate **`FAIL`**.
   - `case-61` (`browserSessionStartedAt < proxy.stoppedAt < browserSessionEndedAt`): `sessionCoverageVerified: false`, gate **`FAIL`**.
   - `case-62` (`startedAt: null`): `proxyLifecycleVerified: false`, `startupVerified: false`, `sessionCoverageVerified: false`, gate **`FAIL`**.
   - `case-63` (thiếu `browserSession` hoặc `browserSessionStartedAt`/`browserSessionEndedAt`): fail-closed, gate **`FAIL`**.
   - `case-64` (`createDenyAllProxy()` thật, `startedAt <= browserSessionStartedAt <= browserSessionEndedAt <= stoppedAt`, sau khi BrowserContext đóng): `currentlyBoundLoopback: false`, `lastBoundLoopback: true`, `sessionCoverageVerified: true`, gate **`PASS`**.
   - `case-65` (`STARTED` nhưng `currentlyListening: false` hoặc `currentlyBoundLoopback: false`): `startupVerified: false`, `sessionCoverageVerified: false`, `NOT VERIFIED`, gate **`FAIL`**.

---

## 4. Bằng chứng Path Traversal & Base Containment (`AUD36-P1-01`)

Bảng base path bắt buộc trong `tools/aud35-harness/runtime-paths.mjs`:

| API / Biến | Base path bắt buộc | Ràng buộc |
| --- | --- | --- |
| `runRoot` | `runtimeRoot/runs` | `validateRunId()` là single path component, không `/`, `\`, `.`, `..`; post-`mkdirSync` re-verify |
| `getProfileDir(...segments)` | `profilesRoot` | Từng segment qua `assertSafeRelativeInput()`; pre- & post-`mkdirSync` `assertPathWithin()` + `assertPathOutsideRepo()` |
| `getReportPath(fileName)` | `reportsDir` | Cho phép nested relative hợp lệ; chặn traversal; pre- & post-`mkdirSync` re-verify |
| `getFixturePath(fileName)` | `fixturesDir` | Tương tự `getReportPath()` |
| `getTracePath(fileName)` | `tracesDir` | Tạo `tracesDir` an toàn trong `runRoot`; pre- & post-`mkdirSync` re-verify |

Kết quả kiểm thử đối kháng:
- `case-45`..`case-48`: multi-level symlink vào repo, dangling symlink vào repo, vòng lặp symlink, null byte (`\0`) → **`PASS`**.
- `case-53`: `runId` chứa `"../"`, `"../../deep-escape"`, `"."`, `".."`, `"/tmp/abs-run"`, `"a/b"`, `"a\\b"`, `"-bad"`, null byte → từ chối, **0 thư mục tạo ngoài `runs/`**.
- `case-54`: `getProfileDir()` chứa traversal/absolute → từ chối, **0 thư mục tạo ngoài `profilesRoot`**.
- `case-55`: `getReportPath()`, `getFixturePath()`, `getTracePath()` chứa traversal/absolute → từ chối, **0 file/thư mục tạo ngoài base**; đường dẫn nested hợp lệ (`"sub/summary.json"`, `"nested/book.xlsx"`, `"deep/trace.zip"`) hoạt động đúng bên trong base.
- `case-56`: `assertPathWithin(base, base)` bị từ chối khi `allowEqual: false`; sibling có chung tiền tố chuỗi (`/base` vs `/base-evil`) bị từ chối (separator-aware).
- `case-57`: symlink trong `profilesRoot`/`reportsDir`/`fixturesDir`/`tracesDir` trỏ ra ngoài base → từ chối trước `mkdirSync`, **0 thư mục tạo tại đích symlink**.
- `case-58`: symlink trong subdir runtime trỏ vào `REPO_ROOT` → từ chối, **0 thư mục tạo trong repo**.
- `case-59`: Windows drive (`C:\...`, `C:/...`, `D:rel`), UNC (`\\server\share`, `//server/share`), backslash (`..\escape`), POSIX absolute (`/etc/passwd`) → từ chối trên toàn bộ helper, **0 mục được tạo**.

---

## 5. Bằng chứng Active-Run Cleaner Protection (`AUD36-P2-01`)

- Mỗi `createCampaignRuntime()` tạo `run-state.json` (`schema: "aud36-run-lifecycle-v1"`, `status: "ACTIVE"`, `pid`, `startedAt`, `completedAt: null`, `browserContextClosed: false`).
- `runtime.markCompleted({ browserContextClosed: true })` ném lỗi nếu `browserContextClosed !== true`.
- `cleanExternalRuntimeProfiles()` (gọi bởi `clean-runtime-profiles.mjs` / `npm run clean:profile`):
  - `case-66`: bảo toàn run `ACTIVE`, dọn đúng profile của run `COMPLETED`, giữ nguyên `reports/`, `fixtures/`, `traces/`, `run-state.json`.
  - `case-67`: `markCompleted({ browserContextClosed: false })` hoặc thiếu tham số bị từ chối, giữ nguyên `ACTIVE`.
  - `case-68`: run thiếu `run-state.json` bị bỏ qua (`MISSING_LIFECYCLE_LOCK`) — **không xóa profile**.
  - `case-69`: run có JSON hỏng, lệch `runId`, hoặc `run-state.json` là symlink bị bỏ qua (`INVALID_LIFECYCLE_LOCK`, `INVALID_LIFECYCLE_LOCK_SYMLINK`) — **không xóa lock và không xóa profile**.
  - `case-70`: symlink trong `profiles/` của run `COMPLETED` bị từ chối mà không xóa đích hay ảnh hưởng campaign khác.

---

## 6. Bằng chứng PII đã hiệu chỉnh (Phạm vi kiểm tra thực tế — `AUD36-P2-02`)

Kiểm tra **chỉ đọc (read-only)** trên bản sao vật lý đang giữ lại (`402` file trong `tools/aud35-harness/.profile/` + `6` file trong `tools/aud35-harness/reports/`). **Không in bất kỳ giá trị token, cookie, password, GUID hay đường dẫn nhạy cảm nào ra báo cáo.**

| Nhóm artifact | Số lượng | Đã kiểm tra gì | Phát hiện (chỉ loại & số lượng) | Giới hạn |
| --- | --- | --- | --- | --- |
| **1. Core SQLite tables** | `15` file | `Cookies`, `Login Data`, `Login Data For Account`, `Web Data` trên cả 3 profile | `0` bản ghi trong mọi bảng credentials/cookies/autofill | Chỉ kiểm tra 5 bảng chuẩn (`cookies`, `logins`, `urls`, `autofill`, `credit_cards`, `autofill_profiles`) |
| **2. History URLs** | `3` file (nằm trong 15 SQLite trên) | Bảng `urls` trong `History` của cả 3 profile | `2` URL synthetic trong `phase1-chromium` (`2026-2027.1.AUD35A.001` & `example.com`); `0` URL ở 2 profile còn lại | Không kiểm tra lịch sử cache/blob ngoài bảng `urls` |
| **3. Text / JSON metadata** | `239` file | Quét regex read-only UTF-8 (`< 2 MB`, không chứa `\x00`) | `container_or_local_paths`: `36` (`33` file `LOG`/`Preferences`), `enterprise_or_device_guids`: `9` (`6` file `Preferences`/`Local State`), `autofill_or_seed_tokens`: `3` (field seed mặc định Chromium), `emails`: `0`, `non_empty_user_name_or_gaia`: `0`, `synthetic_urls`: `4`, `other_http_urls`: `6` (chỉ domain mặc định `accounts.google.com`) | Không xuất giá trị raw; GUID/seed là metadata sinh tự động của profile Chromium headless |
| **4. Profile artifacts chưa kiểm tra đầy đủ** | `40` SQLite phụ + `108` binary/LevelDB/cache | **Chưa kiểm tra nội dung đầy đủ** (16 loại DB phụ: `Account Web Data`, `Affiliation Database`, `DIPS`, `Favicons`, `Network Action Predictor`, `QuotaManager`, `Reporting and NEL`, `ServerCertificate`, `Shortcuts`, `Top Sites`, `Trust Tokens`, `cache.db`, `db`, `declarative_performance_observer.db`, `heavy_ad_intervention_opt_out.db`, `ukm_db`; cùng GPU/LevelDB/Sessions binary) | `NOT EXHAUSTIVELY INSPECTED` | **Không đưa ra khẳng định tuyệt đối "0 PII trong toàn bộ 402 file".** |
| **5. Removed `reports/`** | `6` file JSON | Đã gỡ khỏi Git tracking; quét read-only regex | `phase1-report.json`: `3` đường dẫn container/local, `6` loopback `127.0.0.1`; `proxy-self-probe.log.json`: `1` loopback; `sw-proxy-canary-report.json`: `8` loopback; `emails`: `0` trên cả `6/6` file | Chỉ là log harness thử nghiệm headless |

- **Quyết định Git history:** Không phát hiện credential, cookie, email hay dữ liệu sinh viên thật trong phạm vi đã kiểm tra → **không rewrite Git history**.

---

## 7. Đối chiếu SHA-256 Baseline `v2026.12.27.0554` (Bất biến 100%)

| Artifact | Kích thước | SHA-256 | Trạng thái |
| --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` | `64,834` chars (headroom `702`) | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` | **MATCH 100%** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` | `66,462` bytes | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` | **MATCH 100%** |
| `package-lock.json` (root) | `19,388` bytes | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | **MATCH 100%** |

---

## 8. Danh sách file thay đổi, Trạng thái CI & Giới hạn chưa kiểm chứng

### File thay đổi trên nhánh `aud36/harness-repo-hygiene` (so với `main`)
- **Untracked khỏi Git index (`git rm -r --cached`):** `402` file trong `tools/aud35-harness/.profile/` + `6` file trong `tools/aud35-harness/reports/`.
- **Mới:** `tools/aud35-harness/clean-runtime-profiles.mjs`, `docs/audit/AUD-36-REPORT.md`.
- **Cập nhật:**
  - `tools/aud35-harness/runtime-paths.mjs`
  - `tools/aud35-harness/package.json`
  - `tools/aud35-harness/README.md`
  - `tools/aud35-harness/proxy/deny-all-proxy.mjs`
  - `tools/aud35-harness/proxy/probe-proxy.mjs`
  - `tools/aud35-harness/scenarios/routing.mjs`
  - `tools/aud35-harness/scenarios/telemetry-selfcheck.mjs`
  - `tools/aud35-harness/scenarios/phase1-probe.mjs`
  - `tools/aud35-harness/scenarios/phase2-runner.mjs`
  - `tools/aud35-harness/scenarios/phase2-preflight-campaign.mjs`
  - `tools/aud35-harness/scenarios/domparser-tt-matrix.mjs`
  - `tools/aud35-harness/scenarios/mv3-lifecycle-soak.mjs`
  - `tools/aud35-harness/scenarios/sw-proxy-canary.mjs`
  - `tools/aud35-harness/scenarios/soak-stress-campaign.mjs`
  - `docs/audit/AUD-35B-REPORT.md`
- **0 thay đổi** trên `src/`, `version.json`, `scripts/`, `preview/`, `server.js`, root `package*.json`, root `.gitignore`, `docs/latest.json`, `docs/NhapDiem_*`, và `.github/workflows/`.

### Các giới hạn chưa kiểm chứng
1. **GitHub Actions CI `workflow_dispatch`:** Ghi nhận thực tế khi chạy (xem phản hồi PR #1).
2. **`40` SQLite phụ & `108` binary/LevelDB/cache** trong `.profile/` chưa kiểm tra sâu từng byte/page.
3. **Môi trường GUI / Playwright Chromium thực nghiệm ở vòng này:** Vòng AUD-36 Review Fix kiểm chứng temporal proxy lifecycle và containment qua `probe:proxy` + `probe:telemetry` (`70/70 PASS`); các hạng mục GUI `BLOCKED` của AUD-35B (click toolbar thật, uninstrumented MV3 cold wake-up, Branded Chrome smoke) và `DOMParser` call site `3166` (`0-POST`) vẫn giữ nguyên trạng thái.
4. **Release Gates bảo toàn:** `P0-04 Live POST Write` = `NOT VERIFIED`; `CourseList Write` / `MiddleCourseMarkInput Write` / `Bookmarklet LTS` / `Extension v2.0 Write Adapter` = `NO-GO`.
