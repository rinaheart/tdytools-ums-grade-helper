# AUD-36 Audit Report — Harness Confinement, Proxy Lifecycle Proof & Repository Hygiene

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Branch**: `aud36/harness-repo-hygiene` (branched from `main` at `ec602ff`)
- **Product Baseline**: `v2026.12.27.0554` *(bất biến — 0 thay đổi trên `src/`, `version.json`, `scripts/`, `preview/`, `server.js`, root `package.json`, root `package-lock.json`, root `.gitignore`, `docs/latest.json`, `docs/NhapDiem_*`, hay `.github/workflows/`)*
- **0-POST Safety Policy**: **ENFORCED** (`0` POST attempts; `DOMParser` call site `3166` vẫn giữ nguyên `NOT TESTED`)
- **AUD-36 Verdict**: **`PASS`**

---

## 1. Phạm vi thực hiện (Track 0A — Repo & Harness Hygiene)

Theo quyết định phân tách phạm vi nhằm bảo toàn baseline `v2026.12.27.0554` và tách bạch rủi ro:

1. **Gỡ tracking Git cho binary profile & runtime reports (`P1 Repo Hygiene`)**
   - Đã chạy `git rm -r --cached tools/aud35-harness/.profile tools/aud35-harness/reports`:
     - `tools/aud35-harness/.profile/`: gỡ **`402` file** khỏi Git index.
     - `tools/aud35-harness/reports/`: gỡ **`6` file** khỏi Git index.
   - **Không xóa file vật lý** trên working tree hiện tại; `tools/aud35-harness/.gitignore` vẫn chặn `.profile/` và `reports/` nên không tái xuất hiện dưới dạng untracked.
   - **Kiểm tra dữ liệu nhạy cảm thực tế trong `.profile/` (SQLite read-only inspection)**:
     - Cả 3 profile (`phase1-chromium`, `sw-canary-probe-a`, `sw-canary-probe-b`) đều có `0` bản ghi trong `Cookies`, `Login Data`, `Login Data For Account`, và `Web Data`.
     - Riêng `phase1-chromium/Default/History` (`urls`) chỉ chứa `2` URL fixture synthetic (`https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/2026-2027.1.AUD35A.001/` và `https://example.com/`).
     - **Kết luận về Git history**: Không phát hiện credential, cookie hay dữ liệu cá nhân thật → **không thực hiện rewrite Git history** ở đợt này.
   - **Lưu ý vận hành khi `git pull`**: Khi một máy local đang có bản sao được Git track của `.profile/`/`reports/` và chạy `git pull` sau khi PR này được merge, Git sẽ xóa các bản sao local đó khỏi working tree. Nếu muốn giữ bản sao đối chiếu AUD-35B trên máy cục bộ, hãy sao lưu ra ngoài repo trước khi `git pull`.

2. **Gia cố Runtime Path Confinement & Symlink Traversal (`tools/aud35-harness/runtime-paths.mjs`)**
   - Phát hiện điểm yếu cũ: `normalizeRealOrResolved()` chỉ kiểm tra 1 cấp thư mục cha (`path.dirname(resolved)`), nên các đường dẫn không tồn tại nhiều cấp đi qua symlink hoặc dangling symlink trỏ vào `REPO_ROOT` có thể lọt qua bước kiểm tra.
   - Đã thay bằng `resolveConfinementPath(targetPath, maxHops = 40)`:
     - Từ chối ngay ký tự null byte (`\0`).
     - Đi ngược từng cấp tổ tiên bằng `fs.lstatSync()` (fail-closed với mọi lỗi không phải `ENOENT`).
     - Giải quyết đệ quy symlink thật, **dangling symlink** (qua `fs.readlinkSync()`), và chuỗi symlink nhiều cấp; phát hiện & chặn **symlink loop** (`maxHops` / `ELOOP`).
   - Gia cố `cleanupProfileDir()`:
     - Từ chối null byte và từ chối nếu đích là **symbolic link** (`lstat.isSymbolicLink()`) để không bao giờ xóa xuyên đích.
     - Chuẩn hóa cả `profilesRoot` lẫn `profileDir` qua `resolveConfinementPath()` trước khi kiểm tra `path.relative()`.

3. **Thay thế script `clean:profile` nguy hiểm (`tools/aud35-harness/package.json` & `clean-runtime-profiles.mjs`)**
   - Loại bỏ inline `fs.rmSync('.profile', { recursive: true, force: true })` (có rủi ro xóa nhầm `.profile/` cục bộ trong repo).
   - Tạo script `tools/aud35-harness/clean-runtime-profiles.mjs` gọi `cleanExternalRuntimeProfiles()`:
     - Chỉ dọn thư mục con bên trong `<runtimeRoot>/runs/<runId>/profiles` (mặc định `<os.tmpdir()>/tdytools-aud35-runtime`).
     - Từ chối cưỡng bức nếu `AUD35_RUNTIME_DIR` trỏ vào trong repo hoặc chứa symlink.
     - Bảo toàn nguyên vẹn `reports/`, `fixtures/`, và `traces/`.

4. **Gia cố Proxy Lifecycle Proof (`deny-all-proxy.mjs`, `probe-proxy.mjs`, `routing.mjs`)**
   - `proxy/deny-all-proxy.mjs`:
     - Theo dõi tường minh `everStarted`, `startCount`, `startedAt`, `stoppedAt`, và `lifecycleTransitions` trong `getRuntimeSnapshot()`.
     - Gọi `stop()` trước `start()` giữ nguyên trạng thái `NOT_STARTED` (`everStarted: false`, `startCount: 0`, `startedAt: null`, `stoppedAt: null`) — không bao giờ giả lập `STOPPED`.
   - `proxy/probe-proxy.mjs`: `runtimeSnapshotValid` kiểm tra thêm `everStarted === true && startCount >= 1 && typeof startedAt === "string"`.
   - `scenarios/routing.mjs`: `inspectProxyRuntimeState()` yêu cầu `proxyLifecycleVerified === true` mới cho `startupVerified = true`; mọi proxy giả mạo trạng thái `STOPPED` thiếu bằng chứng khởi động thật đều bị đánh dấu `NOT OBSERVED` và **FAIL** `evaluateEgressSafetyGate()` (fail-closed).

5. **Bổ sung bộ kiểm thử đối kháng AUD-36 (`tools/aud35-harness/scenarios/telemetry-selfcheck.mjs`)**
   - Nâng cấp schema tự kiểm chứng lên **`aud36-telemetry-selfcheck-v5`** (**`52/52 PASS`**):
     - `case-45`: Đường dẫn không tồn tại nhiều cấp qua symlink trỏ vào `REPO_ROOT`.
     - `case-46`: Dangling symlink trỏ tới thư mục con chưa tồn tại trong `REPO_ROOT`.
     - `case-47`: Vòng lặp symlink (fail-closed).
     - `case-48`: Đường dẫn chứa null byte (`\0`).
     - `case-49`: `cleanupProfileDir()` từ chối symlink trong `profilesRoot` và giữ nguyên file ở đích.
     - `case-50`: `cleanExternalRuntimeProfiles()` dọn đúng profile ngoài repo, giữ `reports/` + `fixtures/`, từ chối `AUD35_RUNTIME_DIR` trong repo.
     - `case-51`: Proxy `STOPPED` giả mạo thiếu `everStarted`/`startCount`/`startedAt` bị từ chối ở cả `inspectProxyRuntimeState()` lẫn `evaluateEgressSafetyGate()`.
     - `case-52`: `createDenyAllProxy()` thật gọi `stop()` trước `start()` vẫn ở `NOT_STARTED` và bị từ chối.

6. **Chỉnh độ chính xác bằng chứng & tài liệu harness**
   - `docs/audit/AUD-35B-REPORT.md`:
     - §M5.2: Thu hẹp phát biểu về Bookmarklet / Trusted Types đúng phạm vi bằng chứng (`DOMParser` raw-string callsites khi trang bật Trusted Types enforcement không có default policy; UMS Production giữ `NOT VERIFIED`).
     - §M7 (`Part J`): Sửa nhãn thành **Responsive & Basic DOM A11y Smoke (`PASS (SMOKE)`)**, ghi rõ không phải chứng nhận WCAG 2.2 AA đầy đủ.
   - `tools/aud35-harness/README.md`: Cập nhật toàn bộ đường dẫn runtime sang `runtime-paths.mjs` ngoài repo và mô tả `clean-runtime-profiles.mjs` mới.

---

## 2. Kết quả kiểm chứng

| Kiểm tra | Lệnh thực thi | Kết quả |
| --- | --- | --- |
| Clean install & lockfile immutability | `npm ci` + SHA-256 `package-lock.json` | **`PASS`** (unchanged) |
| Root unit/regression suite | `npm test` | **`86/86 PASS`** (`0` fail, `0` skip) |
| Root dependency audit (full) | `npm audit` | **`0 vulnerabilities`** |
| Root dependency audit (prod only) | `npm audit --omit=dev` | **`0 vulnerabilities`** |
| Build, verify & privacy audit | `npm run build && npm run verify` | **`PASS`** |
| Deterministic build #2 | `TDY_DIST_DIR=.tmp_build2 npm run build` | **`MATCH 100%`** |
| Harness proxy self-probe | `npm --prefix tools/aud35-harness run probe:proxy` | **`PASS`** (`everStarted: true`, `startCount: 1`, `noForwardingCodePath: true`) |
| Harness telemetry & confinement self-check | `npm --prefix tools/aud35-harness run probe:telemetry` | **`52/52 PASS`** (`aud36-telemetry-selfcheck-v5`) |
| Harness external cleaner check | `npm --prefix tools/aud35-harness run clean:profile` | **`PASS`** (`/tmp/tdytools-aud35-runtime`, `.profile/` & `reports/` vật lý còn nguyên) |

### Đối chiếu SHA-256 Baseline `v2026.12.27.0554` (Bất biến 100%)

| Artifact | Kích thước | SHA-256 | Trạng thái |
| --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` | `64,834` chars (headroom `702`) | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` | **MATCH 100%** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` | `66,462` bytes | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` | **MATCH 100%** |
| `package-lock.json` (root) | `19,388` bytes | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | **MATCH 100%** |

---

## 3. Hạng mục giữ nguyên / chuyển sang các đợt tiếp theo

- **Không sửa trong AUD-36**: DOM Clobbering `src/core/ums-grade-helper.js:461` (chuyển sang **AUD-38 — v1 Product Maintenance Release** riêng), CI workflow SHA pinning & `server.js` (chuyển sang **AUD-37 — CI/CD & Dev Environment**).
- **Release Gates bảo toàn**: `P0-04 Live POST Write` = `NOT VERIFIED`; `CourseList Write` / `MiddleCourseMarkInput Write` / `Bookmarklet LTS` / `Extension v2.0 Write Adapter` = `NO-GO`.
- **Bước tiếp theo**:
  1. **AUD-37**: Pin full commit SHA cho GitHub Actions, thu hẹp `permissions`, bổ sung `pull_request` trigger (an toàn với fork), harden `server.js` (`HOST = process.env.HOST || "127.0.0.1"`, generic HTTP 500), chuyển `express` sang `devDependencies` (luôn chạy cả `npm audit` lẫn `npm audit --omit=dev`).
  2. **AUD-38**: Vá DOM Clobbering qua `HTMLFormElement.prototype.requestSubmit` / `submit` trong release v1 riêng khi được phép đổi baseline `0554`.
  3. **Extension v2.0 Read-Only MVP**: Hoàn thiện tài liệu Threat Model, Data Lifecycle, Message Protocol (`CLEAR_SESSION_REQUEST`/`ACK`, `requestId`, `sender.frameId`/URL checks), Origin/Tab State Machine trước khi vào Phase A (`esbuild` pin version trong `devDependencies`, chưa đưa Clipboard TSV/CSV vào Phase C MVP).
