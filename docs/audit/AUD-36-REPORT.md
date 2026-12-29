# AUD-36 Audit Report — Runtime Path Containment, Proxy Session Proof, Active-Run Cleaner, Review Fix 2, Final Review & Repository Hygiene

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
| **AUD36-R2-P1-01** | **P1** | `cleanupProfileDir()` có thể xóa profile dù run đang `ACTIVE` hoặc BrowserContext chưa xác nhận đóng (hoặc `run-state.json` là symlink nội bộ `runRoot`) | **CLOSED** | Cổng vòng đời fail-closed trong `cleanupProfileDir()` từ chối xóa nếu `run-state.json` không hợp lệ/thiếu/symlink (kiểm tra `lstatSync` trên **path chưa resolve** sau khi `assertPathWithin` xác nhận containment), hoặc `status !== "COMPLETED"`, hoặc `browserContextClosed !== true`, hoặc `closureStatus !== "CONTEXT_CLOSED"`, hoặc `closeErrors.length > 0`, hoặc thiếu `completedAt`. |
| **AUD36-R2-P1-02** | **P1** | Các scenario runner dùng `context.close().catch(() => {})`, conflate `!context` với `contextClosed = true`, gọi `markCompleted({ browserContextClosed: true })` vô điều kiện và gọi `cleanupProfileDir()` giữa chừng | **CLOSED** | Tạo helper dùng chung **`tools/aud35-harness/scenarios/session-lifecycle.mjs`** (`createCampaignContextLifecycle()`) và refactor **toàn bộ 7 scenario runner**. Sửa `createBrowserSessionTracker().markEnd()` mặc định `closed = false`. |
| **AUD36-R2-P2-01** | **P2** | `createCampaignRuntime()` cho phép tái sử dụng `runId` và ghi đè `run-state.json` của run hiện hữu | **CLOSED** | Cấp phát độc quyền thư mục run bằng `fs.mkdirSync(runRootPre)` (**không** `recursive: true`) và ghi `run-state.json` bằng `fs.writeFileSync(..., { flag: "wx" })`. Khi `EEXIST` collision: ném lỗi `Refusing duplicate runId` và bảo toàn 100% dữ liệu/marker hiện hữu. |
| **AUD36-FR-01** | **Final Review** | Chưa đồng bộ hợp đồng profile disposition giữa session và run (`expectedLaunchFailure: true` với `NO_CONTEXT_CREATED`/`PROFILE_PRESERVED` trong run `COMPLETED` có thể bị `cleanExternalRuntimeProfiles()` xóa theo run-level `COMPLETED`) | **CLOSED** | Bổ sung **`profileManifest`** vào `run-state.json` chỉ dùng **relative path đã validate** (`CLEANUP_ELIGIBLE` vs `PROFILE_PRESERVED`), chặn absolute/traversal/duplicate/ancestor-descendant overlap. Cả `cleanupProfileDir()` lẫn `cleanExternalRuntimeProfiles()` thực thi **cùng một hợp đồng**; marker cũ thiếu manifest fail-closed (`MISSING_PROFILE_MANIFEST`); manifest giả mạo fail-closed (`INVALID_PROFILE_MANIFEST`); profile ngoài manifest giữ nguyên (`UNLISTED_IN_MANIFEST`). |
| **AUD36-FR-02** | **Final Review** | `createCampaignContextLifecycle().createSession()` chưa khóa sau `finalize()`; `setProfileDisposition` còn lộ ra public API; `markCompleted()`/`markIncomplete()` cần khóa write-once sau trạng thái kết thúc | **CLOSED** | `createSession()`, `attachContext()`, `markNoContextCreated()`, và `closeContext()` chưa chạy đều **throw `/already finalized/`** sau `finalize()`. Giữ `setProfileDisposition` / `setManifestDisposition` private. Deep-freeze `finalSummary` để mọi lời gọi `finalize()` lặp lại trả cùng snapshot bất biến và không chạm `run-state.json`. Khóa write-once `COMPLETED`/`INCOMPLETE` trong `runtime-paths.mjs`. |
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

## 4. Hợp đồng `profileManifest`, Khóa sau `finalize()` & Kết quả Regression (`case-53` → `case-86`)

### 4.1. Automatic Cleanup vs Explicit Cleanup (`AUD36-FR-01`)

`run-state.json` lưu **`profileManifest`** gồm các phần tử `{ relativePath, disposition, closureStatus }` với **`relativePath` là đường dẫn tương đối POSIX đã validate** bên trong `profiles/` (tuyệt đối không chấp nhận absolute path, `..`, `\`, null byte, duplicate, hay cặp ancestor/descendant chồng lấp):

| Cấp độ | Trạng thái | Ý nghĩa |
| --- | --- | --- |
| **Session (`profileManifest[].disposition`)** | `CLEANUP_ELIGIBLE` | Chỉ được gán khi session xác nhận `closureStatus: "CONTEXT_CLOSED"` (và không bật `preserveProfile: true`) trong run `COMPLETED`. |
| **Session (`profileManifest[].disposition`)** | `PROFILE_PRESERVED` | Gán cho `NO_CONTEXT_CREATED` (kể cả `expectedLaunchFailure: true`), `CLOSE_FAILED`, `UNKNOWN`, `preserveProfile: true`, hoặc bất kỳ session nào thuộc run `INCOMPLETE`. |
| **Run (`run-state.json.profileDisposition`)** | `ACTIVE` / `CLEANUP_ELIGIBLE` / `PROFILE_PRESERVED` / `CLEANED_AFTER_COMPLETION` | Tóm tắt mức campaign (`PROFILE_PRESERVED` nếu tồn tại **bất kỳ** entry `PROFILE_PRESERVED` nào). Không bao giờ dùng run-level `COMPLETED` để ghi đè session-level `PROFILE_PRESERVED`. |

- **Automatic cleanup** (`finalize()` khi `cleanupProfiles: true`): chạy **sau** khi `runtime.markCompleted()` ghi `profileManifest`, và **chỉ xóa** các profile có `CLEANUP_ELIGIBLE` + `CONTEXT_CLOSED`. Khi `cleanupProfiles: false`, các entry `CLEANUP_ELIGIBLE` được đưa vào `deferredCleanupProfileDirs`.
- **Explicit cleanup** (`cleanExternalRuntimeProfiles()` / `npm run clean:profile` và `cleanupProfileDir()`): tuân thủ **cùng một hợp đồng `profileManifest`**:
  - Chỉ xóa profile có entry `CLEANUP_ELIGIBLE` + `CONTEXT_CLOSED` trong run `COMPLETED` hợp lệ.
  - Bảo toàn mọi entry `PROFILE_PRESERVED` và mọi thư mục không có trong manifest (`UNLISTED_IN_MANIFEST`).
  - Marker cũ thiếu `profileManifest` fail-closed (`MISSING_PROFILE_MANIFEST`); manifest giả mạo/chồng lấp/lệch invariant fail-closed (`INVALID_PROFILE_MANIFEST`).

### 4.2. Khóa Lifecycle Manager sau `finalize()` (`AUD36-FR-02`)

- Ngay khi `finalize()` chạy: `finalized = true`, `createSession()`, `attachContext()`, `markNoContextCreated()`, và `closeContext()` chưa chạy đều **throw `/already finalized/`**.
- `setProfileDisposition` và `setManifestDisposition` được giữ hoàn toàn private trong closure (không lộ ra public `sessionApi`).
- `finalSummary` được **deep-freeze**; mọi lần gọi `finalize()` tiếp theo trả cùng đối tượng và không ghi lại `run-state.json`.
- `runtime.markCompleted()` và `runtime.markIncomplete()` đều từ chối ghi đè run đã rời trạng thái `ACTIVE` (write-once).

### 4.3. Bảng kết quả Regression

Schema tự kiểm chứng: **`aud36-telemetry-selfcheck-v8`** — **`86/86 PASS`** (`0` fail, `0` skip; giữ nguyên toàn bộ `case-01`..`case-80`).

| Kiểm tra | Lệnh thực thi | Kết quả |
| --- | --- | --- |
| Clean install & lockfile immutability | `npm ci` + SHA-256 `package-lock.json` | **`PASS`** (unchanged) |
| Root unit/regression suite | `npm test` | **`86/86 PASS`** (`0` fail, `0` skip) |
| Root dependency audit (full) | `npm audit` | **`found 0 vulnerabilities`** |
| Root dependency audit (prod only) | `npm audit --omit=dev` | **`found 0 vulnerabilities`** |
| Build, verify & public privacy audit | `npm run build && npm run verify` | **`PASS`** |
| Deterministic build #2 | `TDY_DIST_DIR=.tmp_build2 npm run build` | **`MATCH 100%`** |
| Harness proxy self-probe | `npm --prefix tools/aud35-harness run probe:proxy` | **`PASS`** (`currentlyListening: true`, `currentlyBoundLoopback: true`, `lastBoundLoopback: true`, `everStarted: true`, `startCount: 1`, `noForwardingCodePath: true`) |
| Harness telemetry/confinement/lifecycle self-check | `npm --prefix tools/aud35-harness run probe:telemetry` | **`86/86 PASS`** (`aud36-telemetry-selfcheck-v8`) |
| Safe external profile cleaner | `npm --prefix tools/aud35-harness run clean:profile` | **`status: "OK"`** (runtime root `/tmp/tdytools-aud35-runtime`; giữ nguyên `402` file `.profile/` & `6` file `reports/` vật lý) |

### 4.4. Kết quả 10 test case Review Fix 2 (`case-71` → `case-80`)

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

### 4.5. Kết quả 6 test case Final Review (`case-81` → `case-86`)

| Case | Kiểm tra thực tế (bao gồm filesystem) | Kết quả |
| --- | --- | --- |
| `case-81-mixed-session-manifest-expected-launch-failure-preserved` | Campaign gồm 2 session `CONTEXT_CLOSED` + 1 session `expectedLaunchFailure: true` (`NO_CONTEXT_CREATED`): `profileManifest` chỉ dùng relative path; auto-cleanup chỉ xóa 2 profile `CLEANUP_ELIGIBLE`; `cleanupProfileDir()` từ chối xóa `bad-exec`; `cleanExternalRuntimeProfiles()` giữ `bad-exec` trong khi dọn sạch sibling `COMPLETED`; `reports/`, `fixtures/`, `traces/`, `run-state.json` nguyên vẹn. | **`PASS`** |
| `case-82-cleanup-profiles-false-defers-only-eligible-to-explicit-cleaner` | Với `cleanupProfiles: false`, `finalize()` xóa `0` profile; `cleanupProfileDir()` từ chối cả `NO_CONTEXT_CREATED` lẫn `preserveProfile: true`; explicit cleaner chỉ xóa đúng 1 profile `CLEANUP_ELIGIBLE` và giữ cả 2 profile `PROFILE_PRESERVED`. | **`PASS`** |
| `case-83-legacy-marker-and-forged-manifest-fail-closed` | Marker cũ thiếu `profileManifest` (`MISSING_PROFILE_MANIFEST`), manifest chứa absolute path / `../` traversal, manifest gán `CLEANUP_ELIGIBLE` cho `NO_CONTEXT_CREATED` (`INVALID_PROFILE_MANIFEST`), và thư mục profile ngoài manifest (`UNLISTED_IN_MANIFEST`) đều fail-closed và giữ nguyên file trên đĩa. | **`PASS`** |
| `case-84-lifecycle-manager-locked-after-finalize-completed` | Sau `finalize()` (`COMPLETED`): `createSession()`, `attachContext()`, `markNoContextCreated()` đều throw `/already finalized/`; `setProfileDisposition` không lộ trên API; `finalSummary` deep-frozen; `markCompleted()`/`markIncomplete()` từ chối ghi đè; `run-state.json` bất biến từng byte; gọi `finalize()` lần 2 trả cùng tham chiếu đối tượng. | **`PASS`** |
| `case-85-lifecycle-manager-locked-after-finalize-incomplete` | Sau `finalize()` (`INCOMPLETE`): `createSession()` và `closeContext()` chưa chạy đều throw `/already finalized/`; `markCompleted()`/`markIncomplete()` từ chối ghi đè; `run-state.json` bất biến từng byte; mọi profile giữ nguyên. | **`PASS`** |
| `case-86-profile-manifest-ancestor-conflict-rejected` | Manifest giả mạo có `group` (`CLEANUP_ELIGIBLE`) chồng lấp `group/preserved` (`PROFILE_PRESERVED`) bị từ chối fail-closed (`INVALID_PROFILE_MANIFEST`) ở cả `cleanupProfileDir()` và `cleanExternalRuntimeProfiles()`; `group/preserved` nguyên vẹn. | **`PASS`** |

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
1. **GitHub Actions CI `workflow_dispatch`:** Chạy riêng sau khi push commit Final Review (ghi nhận Run ID thực tế trong phản hồi PR #1 và báo cáo cuối).
2. **`run-state.json` concurrency/process crash:** Cơ chế `mkdirSync` (non-recursive) + `writeFileSync(..., { flag: "wx" })` đã được chứng minh với 2 tiến trình Node chạy song song (`case-78`). Nếu một tiến trình bị `SIGKILL` cứng giữa chừng sau khi tạo `run-state.json` ở trạng thái `ACTIVE`, cleaner sẽ fail-closed giữ nguyên run đó để điều tra thủ công (không có stale-PID auto-reclaim).
3. **Marker cũ không có `profileManifest`:** Mọi `run-state.json` tạo trước Final Review (thiếu `profileManifest`) đều bị từ chối fail-closed với `MISSING_PROFILE_MANIFEST` và không tự động suy diễn quyền xóa profile; chưa có công cụ migration tự động vì cần người vận hành xác minh thủ công từng run cũ.
4. **`40` SQLite phụ & `108` binary/LevelDB/cache** trong `.profile/` chưa kiểm tra sâu từng byte/page.
5. **Môi trường GUI / Playwright Chromium thực nghiệm:** Vòng Final Review kiểm chứng hợp đồng `profileManifest`, post-finalization lock, và concurrency qua unit/integration test (`86/86 PASS`) + static audit cả 7 runner; các hạng mục GUI `BLOCKED` của AUD-35B (click toolbar thật, uninstrumented MV3 cold wake-up, Branded Chrome smoke) và `DOMParser` call site `3166` (`0-POST`) vẫn giữ nguyên trạng thái.
6. **Release Gates bảo toàn:** `P0-04 Live POST Write` = `NOT VERIFIED`; `CourseList Write` / `MiddleCourseMarkInput Write` / `Bookmarklet LTS` / `Extension v2.0 Write Adapter` = `NO-GO`.
