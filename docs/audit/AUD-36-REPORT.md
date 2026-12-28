# AUD-36 Audit Report — Runtime Path Containment, Proxy Session Proof, Active-Run Cleaner, Review Fix 2 & Repository Hygiene

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Branch**: `aud36/harness-repo-hygiene` (PR #1, branched from `main` at `ec602ff`)
- **Product Baseline**: `v2026.12.27.0554` *(bất biến — 0 thay đổi trên `src/`, `version.json`, `scripts/`, `preview/`, `server.js`, root `package.json`, root `package-lock.json`, root `.gitignore`, `docs/latest.json`, `docs/NhapDiem_*`, hay `.github/workflows/`)*
- **0-POST Safety Policy**: **ENFORCED** (`0` POST attempts; `DOMParser` call site `3166` vẫn `NOT TESTED`)
- **AUD-36 Verdict**: **`PASS` (trên phạm vi đã kiểm chứng cục bộ; xem Mục 9 về giới hạn chưa kiểm chứng & trạng thái CI)**

---

## 1. Tổng hợp Finding đã xử lý & Còn mở

| ID | Mức độ | Finding | Trạng thái | Cách xử lý |
| --- | --- | --- | --- | --- |
| **AUD36-P1-01** | **P1** | Runtime path helpers chưa confinement chặt vào từng base directory (`../`, traversal, prefix collision, Windows/UNC, symlink) | **CLOSED** | Bổ sung `assertPathWithin()`, `validateRunId()`, `assertSafeRelativeInput()`, chặn null byte/Windows drive/UNC/backslash, kiểm tra separator-aware `path.relative()`, và xác minh canonical path **lại sau `mkdirSync`** ở toàn bộ `runRoot`, `profilesRoot`, `reportsDir`, `fixturesDir`, `tracesDir`, `getProfileDir()`, `getReportPath()`, `getFixturePath()`, `getTracePath()`, `cleanupProfileDir()`. |
| **AUD36-P1-02** | **P1** | Proxy lifecycle chưa chứng minh proxy listening trên loopback trong toàn bộ browser session interval | **CLOSED** | Nâng cấp `deny-all-proxy.mjs` tách bạch `currentlyBoundLoopback`/`currentlyListening` khỏi `lastBoundLoopback`, bắt sự kiện `close` bất thường (`unexpectedClose`). Bổ sung `createBrowserSessionTracker(proxy)` và cập nhật toàn bộ 7 scenario runner. Kiểm tra quan hệ thời gian `proxy.startedAt <= browserSessionStartedAt <= browserSessionEndedAt <= proxy.stoppedAt`, `contextClosed`, và listener flags (fail-closed). |
| **AUD36-P1-03** | **P1** | `402` file `.profile/` & `6` file `reports/` bị Git track | **CLOSED** | `git rm -r --cached` gỡ tracking khỏi index; giữ nguyên file vật lý trên đĩa; `.gitignore` chặn tái tracking; không rewrite Git history. |
| **AUD36-P2-01** | **P2** | `cleanExternalRuntimeProfiles()` chưa bảo vệ profile của campaign đang chạy | **CLOSED** | Thêm marker vòng đời `run-state.json` (`ACTIVE` → `COMPLETED` chỉ khi `markCompleted({ browserContextClosed: true, closureStatus: "CONTEXT_CLOSED" })`). Cleaner **bỏ qua** (fail-closed, không tự xóa lock) các run `ACTIVE`, `INCOMPLETE`, thiếu lock (`MISSING_LIFECYCLE_LOCK`), lock lỗi/lệch `runId`/symlink (`INVALID_LIFECYCLE_LOCK*`). |
| **AUD36-P2-02** | **P2** | Khẳng định PII trong AUD-36 report ban đầu quá rộng so với bằng chứng | **CLOSED** | Quét read-only bổ sung toàn bộ `239` file văn bản/metadata UTF-8 (chỉ ghi loại và số lượng, 0 giá trị nhạy cảm) và phân tách rạch ròi 5 nhóm bằng chứng — liệt kê minh bạch `40` file SQLite phụ và `108` file binary/LevelDB/cache **chưa kiểm tra đầy đủ** (xem Mục 7). |
| **AUD36-R2-P1-01** | **P1** | `cleanupProfileDir()` có thể xóa profile dù run đang `ACTIVE` hoặc BrowserContext chưa xác nhận đóng (hoặc `run-state.json` là symlink nội bộ `runRoot`) | **CLOSED** | Cổng vòng đời fail-closed trong `cleanupProfileDir()` từ chối xóa nếu `run-state.json` không hợp lệ/thiếu/symlink (kiểm tra `lstatSync` trên **path chưa resolve** sau khi `assertPathWithin` xác nhận containment — bịt lỗ hổng intra-`runRoot` symlink do chính `case-79` phát hiện), hoặc `status !== "COMPLETED"`, hoặc `browserContextClosed !== true`, hoặc `closureStatus !== "CONTEXT_CLOSED"`, hoặc `closeErrors.length > 0`, hoặc thiếu `completedAt`. Đồng thời từ chối đường dẫn profile của run khác. |
| **AUD36-R2-P1-02** | **P1** | Các scenario runner dùng `context.close().catch(() => {})`, conflate `!context` với `contextClosed = true`, gọi `markCompleted({ browserContextClosed: true })` vô điều kiện và gọi `cleanupProfileDir()` giữa chừng | **CLOSED** | Tạo helper dùng chung **`tools/aud35-harness/scenarios/session-lifecycle.mjs`** (`createCampaignContextLifecycle()`) và refactor **toàn bộ 7 scenario runner**. Sửa `createBrowserSessionTracker().markEnd()` mặc định `closed = false`. Mọi `cleanupProfileDir()` chỉ chạy **sau khi** `runtime.markCompleted()` thành công; mọi lỗi `close()` hay launch failure đều giữ profile (`PROFILE_PRESERVED`). |
| **AUD36-R2-P2-01** | **P2** | `createCampaignRuntime()` cho phép tái sử dụng `runId` và ghi đè `run-state.json` của run hiện hữu | **CLOSED** | Cấp phát độc quyền thư mục run bằng `fs.mkdirSync(runRootPre)` (**không** `recursive: true`) và ghi `run-state.json` bằng `fs.writeFileSync(..., { flag: "wx" })`. Khi `EEXIST` collision: ném lỗi `Refusing duplicate runId` và bảo toàn 100% dữ liệu/marker hiện hữu. Nếu lỗi giữa chừng không phải `EEXIST` sau khi tạo `runRootPre` mới: chỉ rollback thư mục mới tạo đó sau khi verify không phải symlink & nằm trong `runsRoot`. |
| **AUD37 / AUD38** | **Ngoài phạm vi** | CI SHA pinning, `pull_request` trigger, `server.js` bind/error hardening, `express` → `devDependencies`, DOM Clobbering `src/core/ums-grade-helper.js:461` | **DEFERRED (OPEN)** | Tách sang **AUD-37** (CI/CD & Dev Env) và **AUD-38** (v1 maintenance release riêng) theo đúng ranh giới bất biến baseline `0554`. |

---

## 2. Mô hình vòng đời BrowserContext & Trạng thái `run-state.json` (Review Fix 2)

Schema: `aud36-run-lifecycle-v1` (file `<runtimeRoot>/runs/<runId>/run-state.json`, tạo độc quyền bằng `flag: "wx"`).

### Phân biệt rạch ròi 4 trạng thái cốt lõi

| Nhóm | Trạng thái | Ý nghĩa | Được phép `cleanupProfileDir()` / `clean:profile`? |
| --- | --- | --- | --- |
| Run status | **`ACTIVE`** | Campaign đã khởi tạo và đang chạy (chưa finalize). | **KHÔNG** (ném lỗi / bỏ qua `ACTIVE_RUN`) |
| Run status | **`COMPLETED`** | Có `>= 1` BrowserContext được tạo và **tất cả** BrowserContext đã `await context.close()` thành công (`closureStatus: "CONTEXT_CLOSED"`, `browserContextClosed: true`, `closeFailedCount: 0`, `unclosedCount: 0`, `closeErrors: []`, có `completedAt`). | **CÓ** (sau khi qua đủ kiểm tra path containment + symlink + lock) |
| Run status | **`INCOMPLETE`** | Không đủ điều kiện hoàn tất (có lỗi đóng context, còn context chưa xác nhận đóng, hoặc không tạo được context). Không thể chuyển ngược từ `INCOMPLETE` sang `COMPLETED`. | **KHÔNG** (ném lỗi / bỏ qua `INCOMPLETE_RUN`; `profileDisposition: "PROFILE_PRESERVED"`) |
| Closure status | **`NO_CONTEXT_CREATED`** | Quá trình browser launch thất bại hoặc pre-flight dừng **trước khi** tồn tại đối tượng `BrowserContext`. **Hoàn toàn tách biệt với `CONTEXT_CLOSED`**, `browserContextClosed` luôn là `false`, `profileDisposition: "PROFILE_PRESERVED"`. | **KHÔNG** (ném lỗi / từ chối cả trong `markCompleted()`) |
| Closure status | **`CONTEXT_CLOSED`** | `await context.close()` đã resolve sạch sẽ (không throw). | Chỉ khi toàn bộ campaign `COMPLETED` |
| Closure status | **`CLOSE_FAILED`** | `await context.close()` bị reject/throw; thông điệp lỗi được giữ lại trong `closeErrors[]`, `browserContextClosed: false`, `profileDisposition: "PROFILE_PRESERVED"`. | **KHÔNG** |
| Closure status | **`UNKNOWN`** | Chưa có bằng chứng đóng context (mặc định khi `markEnd()` được gọi thiếu tham số hoặc run chưa finalize). | **KHÔNG** |

### Hành vi khi `context.close()` thất bại

1. Helper `session.closeContext()` bắt ngoại lệ mà **không nuốt lỗi**, ghi nhận `contextClosed: false`, `closureStatus: "CLOSE_FAILED"`, `closeError: err.message`, `profileDisposition: "PROFILE_PRESERVED"`.
2. `sessionTracker.markEnd({ closed: false, closureStatus: "CLOSE_FAILED", closeError })` lưu bằng chứng đóng thất bại (tuyệt đối không để `closed: true`).
3. Khi `campaignLifecycle.finalize()` chạy:
   - Nếu dù chỉ **1 trong N** context đóng thất bại (hoặc bất kỳ context nào chưa đóng / gặp `NO_CONTEXT_CREATED` bất thường), `finalize()` gọi `runtime.markIncomplete(...)` ghi `status: "INCOMPLETE"`, `closureStatus: "CLOSE_FAILED"` (hoặc `UNKNOWN` / `NO_CONTEXT_CREATED`), `browserContextClosed: false`, `profileDisposition: "PROFILE_PRESERVED"`, danh sách `closeErrors[]`.
   - `runtime.cleanupProfileDir()` **không được gọi**.
   - Nếu có nơi nào gọi cưỡng bức `runtime.cleanupProfileDir()` hoặc `runtime.markCompleted()`, cả hai đều **throw lỗi fail-closed** và profile vẫn nguyên vẹn trên đĩa.
   - `cleanExternalRuntimeProfiles()` (`npm run clean:profile`) bỏ qua run này với `reason: "INCOMPLETE_RUN"` và giữ nguyên profile lẫn `run-state.json`.

---

## 3. Danh sách toàn bộ 7 Scenario Runner đã Audit & Refactor (`AUD36-R2-P1-02`)

Kiểm tra tĩnh tự động trong `case-80` xác nhận trên cả 7 file: **`0`** `context.close().catch(`, **`0`** `let contextClosed = !context`, **`0`** lệnh gọi trực tiếp `runtime.markCompleted(`, **`0`** lệnh gọi trực tiếp `runtime.cleanupProfileDir(`.

| Runner | Thay đổi chính |
| --- | --- |
| `tools/aud35-harness/scenarios/session-lifecycle.mjs` *(mới)* | Helper dùng chung `createCampaignContextLifecycle(runtime, { cleanupProfiles })`: quản lý `createSession()`, `attachContext()`, `markNoContextCreated()`, `closeContext()` (idempotent), `finalize()` (defer cleanup sau `markCompleted()`). |
| `tools/aud35-harness/scenarios/routing.mjs` | `createBrowserSessionTracker().markEnd()` đổi mặc định từ `closed = true` sang **`closed = false`**; ghi nhận `closureStatus` và `closeError`; từ chối coi `NO_CONTEXT_CREATED`/`CLOSE_FAILED` là `contextClosed: true`. |
| `tools/aud35-harness/scenarios/phase1-probe.mjs` | Dùng `session.attachContext()`, `session.markNoContextCreated()`, `session.closeContext({ beforeClose })`, `campaignLifecycle.finalize()`; `browserAllPassed` bắt buộc `lifecycleSummary.runStatus === "COMPLETED"`. |
| `tools/aud35-harness/scenarios/phase2-runner.mjs` | Dùng `createCampaignContextLifecycle(runtime, { cleanupProfiles: false })`; `SIGINT`/`SIGTERM` gọi `session.closeContext()` thay vì `.catch(() => {})`; ghi `lifecycle` vào report. |
| `tools/aud35-harness/scenarios/phase2-preflight-campaign.mjs` | Một `campaignLifecycle` cho toàn chiến dịch A/B/C/D; bỏ `cleanupProfileDir` trong từng scenario; scenario bắt buộc `closeOutcome.contextClosed`; `overallPreflightStatus` bắt buộc `lifecycleSummary.runStatus === "COMPLETED"`. |
| `tools/aud35-harness/scenarios/domparser-tt-matrix.mjs` | Một `campaignLifecycle` cho toàn matrix A/B/C; bỏ `cleanupProfileDir` trong từng scenario; scenario bắt buộc `closeOutcome.contextClosed`; `overallStatus` bắt buộc `lifecycleSummary.runStatus === "COMPLETED"`. |
| `tools/aud35-harness/scenarios/mv3-lifecycle-soak.mjs` | Dùng `campaignLifecycle` chung cho toàn bộ các chu kỳ idle (có fallback single-cycle lifecycle khi gọi `runSingleMv3IdleCycle()` độc lập); finalize sau vòng lặp và cập nhật `lifecycle` vào file report cuối. |
| `tools/aud35-harness/scenarios/sw-proxy-canary.mjs` | Một `campaignLifecycle` cho Probe A & Probe B; Probe B khi `!failClosedVerified` ghi `NO_CONTEXT_CREATED` thay vì xóa profile sớm; `overallStatus` bắt buộc `lifecycleSummary.runStatus === "COMPLETED"`. |
| `tools/aud35-harness/scenarios/soak-stress-campaign.mjs` | Dùng `campaignLifecycle` chung cho `fault-01` (E2E proxy 1-to-1), `fault-03` (`expectedLaunchFailure: true`, ghi `NO_CONTEXT_CREATED`), `fault-04` (navigation timeout & mid-session close, idempotent `closeContext()`), và Part J (`runResponsiveAndA11yAudit`). Bỏ toàn bộ `.catch(() => {})` và mid-run `cleanupProfileDir`. |

---

## 4. Kết quả Regression & Test Case mới (`case-53` → `case-80`)

Schema tự kiểm chứng: **`aud36-telemetry-selfcheck-v7`** — **`80/80 PASS`** (`0` fail, `0` skip; giữ nguyên toàn bộ `case-01`..`case-70` không làm yếu bất kỳ assertion nào — chỉ cập nhật `case-43` gọi `rt.markCompleted({ browserContextClosed: true })` trước `cleanupProfileDir()` cho đúng mô tả *"removes closed profile dir"*).

| Kiểm tra | Lệnh thực thi | Kết quả |
| --- | --- | --- |
| Clean install & lockfile immutability | `npm ci` + SHA-256 `package-lock.json` | **`PASS`** (unchanged) |
| Root unit/regression suite | `npm test` | **`86/86 PASS`** (`0` fail, `0` skip) |
| Root dependency audit (full) | `npm audit` | **`found 0 vulnerabilities`** |
| Root dependency audit (prod only) | `npm audit --omit=dev` | **`found 0 vulnerabilities`** |
| Build, verify & public privacy audit | `npm run build && npm run verify` | **`PASS`** |
| Deterministic build #2 | `TDY_DIST_DIR=.tmp_build2 npm run build` | **`MATCH 100%`** |
| Harness proxy self-probe | `npm --prefix tools/aud35-harness run probe:proxy` | **`PASS`** (`currentlyListening: true`, `currentlyBoundLoopback: true`, `lastBoundLoopback: true`, `everStarted: true`, `startCount: 1`, `noForwardingCodePath: true`) |
| Harness telemetry/confinement/lifecycle self-check | `npm --prefix tools/aud35-harness run probe:telemetry` | **`80/80 PASS`** (`aud36-telemetry-selfcheck-v7`) |
| Safe external profile cleaner | `npm --prefix tools/aud35-harness run clean:profile` | **`status: "OK"`** (runtime root `/tmp/tdytools-aud35-runtime`; giữ nguyên `402` file `.profile/` & `6` file `reports/` vật lý) |

### Kết quả 10 test case mới (`case-71` → `case-80`)

| Case | Kiểm tra thực tế (bao gồm filesystem) | Kết quả |
| --- | --- | --- |
| `case-71-cleanup-profile-refused-while-active` | `cleanupProfileDir()` ném lỗi khi run `ACTIVE`; `Preferences` và `run-state.json` nguyên vẹn trên đĩa. | **`PASS`** |
| `case-72-cleanup-profile-refused-on-close-failure` | `context.close()` reject → `INCOMPLETE` / `CLOSE_FAILED` / `PROFILE_PRESERVED`, lưu lỗi đóng, `cleanupProfileDir()` ném lỗi, `markCompleted()` ném lỗi, profile còn trên đĩa. | **`PASS`** |
| `case-73-cleanup-profile-refused-cross-run-and-allowed-after-verified-close` | `cleanupProfileDir()` bị từ chối khi `ACTIVE` (kể cả sau `closeContext()` trước `finalize()`); chỉ xóa profile sau khi `finalize()` ghi `COMPLETED`; giữ nguyên `reports/` & `fixtures/`; từ chối xóa profile của sibling run. | **`PASS`** |
| `case-74-multi-context-partial-close-failure-keeps-incomplete` | 1/3 context reject khi đóng → campaign giữ `INCOMPLETE`, cả 3 profile còn nguyên trên đĩa, `markCompleted()` ném lỗi. | **`PASS`** |
| `case-75-cleaner-preserves-profile-after-runner-close-failure` | `cleanExternalRuntimeProfiles()` bỏ qua run `INCOMPLETE` sau lỗi close (`INCOMPLETE_RUN`, giữ profile & lock) và chỉ dọn sibling `COMPLETED`. | **`PASS`** |
| `case-76-browser-launch-failure-no-context-created-distinct-from-closed` | Launch fail trước khi có context → `NO_CONTEXT_CREATED` (khác `CONTEXT_CLOSED`), `browserContextClosed: false`, `INCOMPLETE`, `PROFILE_PRESERVED`; `cleanupProfileDir()` & `markCompleted(..., "NO_CONTEXT_CREATED")` đều ném lỗi; cleaner bỏ qua. | **`PASS`** |
| `case-77-duplicate-run-id-rejected-preserving-existing-run` | Lần gọi thứ hai `createCampaignRuntime()` cùng `runId` ném lỗi `Refusing duplicate runId`; nội dung byte `run-state.json`, profile và report của lần 1 bất biến 100%, không tạo thư mục ngoài `runs/`. | **`PASS`** |
| `case-78-concurrent-duplicate-run-id-exclusive-allocation` | 2 tiến trình Node con chạy đồng thời cùng `runId` → **đúng 1 thắng, 1 thua (`Refusing duplicate runId`)**, `run-state.json` trên đĩa khớp tuyệt đối `campaign` và `pid` của tiến trình thắng. | **`PASS`** |
| `case-79-cleanup-profile-fails-closed-on-corrupt-or-symlink-run-state` | `run-state.json` JSON hỏng, thiếu file, symlink trỏ ra ngoài `runRoot` (`escaping base directory`), và **symlink trỏ nội bộ trong `runRoot` (`INVALID_LIFECYCLE_LOCK_SYMLINK`)** đều bị từ chối và giữ nguyên profile; sibling `COMPLETED` hợp lệ vẫn dọn sạch bình thường. | **`PASS`** |
| `case-80-session-tracker-default-fail-closed-and-runner-static-audit` | `createBrowserSessionTracker().markEnd()` không tham số trả `contextClosed: false`, `closureStatus: "UNKNOWN"`; static audit cả 7 runner xác nhận 100% đi qua `session-lifecycle.mjs`. | **`PASS`** |

---

## 5. Bằng chứng Temporal Proxy Lifecycle (`AUD36-P1-02`)

1. **Phân biệt rõ trạng thái hiện tại vs lịch sử trong `deny-all-proxy.mjs`:** `currentlyListening`, `currentlyBoundLoopback` tách rời `lastBoundLoopback`; `unexpectedClose: true` nếu socket đóng ngoài `stop()`.
2. **Temporal interval:** `proxy.start()` → `sessionTracker.markStart()` → `launchPersistentContext()` → `session.closeContext()` → `sessionTracker.markEnd({ closed, closureStatus, closeError })` → `proxy.stop()` → `campaignLifecycle.finalize()`.
3. **Fault injection (`case-60` → `case-65`):** `stoppedAt < browserSessionStartedAt`, dừng giữa session, thiếu `startedAt`, thiếu browser interval, proxy dừng sau đóng context (`PASS`), và `STARTED` thiếu listening proof (`NOT VERIFIED`) — **`6/6 PASS`**.

---

## 6. Bằng chứng Path Traversal & Base Containment (`AUD36-P1-01`)

- `runRoot` (`runtimeRoot/runs`), `getProfileDir()` (`profilesRoot`), `getReportPath()` (`reportsDir`), `getFixturePath()` (`fixturesDir`), `getTracePath()` (`tracesDir`).
- `case-45`..`case-48`, `case-53`..`case-59` — **`11/11 PASS`** (chặn multi-level/dangling symlink vào repo, loop symlink, null byte, traversal `../`, Windows drive/UNC/backslash, prefix collision, cross-base symlink; `0` file/thư mục tạo ngoài phạm vi).

---

## 7. Bằng chứng PII đã hiệu chỉnh (Phạm vi kiểm tra thực tế — `AUD36-P2-02`)

Kiểm tra **chỉ đọc (read-only)** trên bản sao vật lý đang giữ lại (`402` file trong `tools/aud35-harness/.profile/` + `6` file trong `tools/aud35-harness/reports/`). **Không in bất kỳ giá trị token, cookie, password, GUID hay đường dẫn nhạy cảm nào ra báo cáo.**

| Nhóm artifact | Số lượng | Đã kiểm tra gì | Phát hiện (chỉ loại & số lượng) | Giới hạn |
| --- | --- | --- | --- | --- |
| **1. Core SQLite tables** | `15` file | `Cookies`, `Login Data`, `Login Data For Account`, `Web Data` trên cả 3 profile | `0` bản ghi trong mọi bảng credentials/cookies/autofill | Chỉ kiểm tra 5 bảng chuẩn |
| **2. History URLs** | `3` file | Bảng `urls` trong `History` | `2` URL synthetic trong `phase1-chromium`; `0` ở 2 profile còn lại | Không kiểm tra cache/blob ngoài bảng `urls` |
| **3. Text / JSON metadata** | `239` file | Quét regex read-only UTF-8 (`< 2 MB`, không chứa `\x00`) | `container_or_local_paths`: `36`, `enterprise_or_device_guids`: `9`, `autofill_or_seed_tokens`: `3`, `emails`: `0`, `non_empty_user_name_or_gaia`: `0`, `synthetic_urls`: `4`, `other_http_urls`: `6` (`accounts.google.com`) | Metadata tự sinh của Chromium headless |
| **4. Profile artifacts chưa kiểm tra đầy đủ** | `40` SQLite phụ + `108` binary/LevelDB/cache | **Chưa kiểm tra nội dung đầy đủ** | `NOT EXHAUSTIVELY INSPECTED` | **Không khẳng định tuyệt đối "0 PII trong toàn bộ 402 file".** |
| **5. Removed `reports/`** | `6` file JSON | Đã gỡ khỏi Git tracking; quét read-only | Chỉ có đường dẫn cục bộ container & loopback `127.0.0.1`; `emails`: `0` trên `6/6` file | Log headless test |

- **Quyết định Git history:** Không rewrite Git history.

---

## 8. Đối chiếu SHA-256 Baseline `v2026.12.27.0554` (Bất biến 100%)

| Artifact | Kích thước | SHA-256 | Trạng thái |
| --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` | `64,834` chars (headroom `702`) | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` | **MATCH 100%** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` | `66,462` bytes | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` | **MATCH 100%** |
| `package-lock.json` (root) | `19,388` bytes | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | **MATCH 100%** |

---

## 9. Danh sách file thay đổi & Giới hạn chưa kiểm chứng

### File thay đổi trên nhánh `aud36/harness-repo-hygiene` (so với `main`)
- **Untracked khỏi Git index (`git rm -r --cached`):** `402` file trong `tools/aud35-harness/.profile/` + `6` file trong `tools/aud35-harness/reports/`.
- **Mới:**
  - `tools/aud35-harness/clean-runtime-profiles.mjs`
  - `tools/aud35-harness/scenarios/session-lifecycle.mjs`
  - `docs/audit/AUD-36-REPORT.md`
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
1. **GitHub Actions CI `workflow_dispatch`:** Chạy riêng sau khi push commit Review Fix 2 (ghi nhận Run ID thực tế trong phản hồi PR #1 và báo cáo cuối).
2. **`run-state.json` concurrency/process crash:** Cơ chế `mkdirSync` (non-recursive) + `writeFileSync(..., { flag: "wx" })` đã được chứng minh với 2 tiến trình Node chạy song song (`case-78`). Tuy nhiên, nếu một tiến trình bị `SIGKILL` cứng giữa chừng sau khi tạo `run-state.json` ở trạng thái `ACTIVE`, cleaner sẽ fail-closed giữ nguyên run đó để điều tra thủ công (không có stale-PID auto-reclaim).
3. **`40` SQLite phụ & `108` binary/LevelDB/cache** trong `.profile/` chưa kiểm tra sâu từng byte/page.
4. **Môi trường GUI / Playwright Chromium thực nghiệm:** Vòng Review Fix 2 kiểm chứng hợp đồng lifecycle qua mock `BrowserContext` + kiểm tra tĩnh toàn bộ 7 runner + `probe:proxy` + `probe:telemetry` (`80/80 PASS`); các hạng mục GUI `BLOCKED` của AUD-35B (click toolbar thật, uninstrumented MV3 cold wake-up, Branded Chrome smoke) và `DOMParser` call site `3166` (`0-POST`) vẫn giữ nguyên trạng thái.
5. **Release Gates bảo toàn:** `P0-04 Live POST Write` = `NOT VERIFIED`; `CourseList Write` / `MiddleCourseMarkInput Write` / `Bookmarklet LTS` / `Extension v2.0 Write Adapter` = `NO-GO`.
