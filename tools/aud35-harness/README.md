# AUD-35A Standalone Playwright Harness — TdyTools UMS Grade Helper (`v2026.12.27.0554`)

Harness kiểm thử độc lập phục vụ **AUD-35** cho Chrome Extension MV3 của `tdytools-ums-grade-helper`. Harness nằm tách biệt hoàn toàn trong `tools/aud35-harness/`, có `package.json`, `package-lock.json` và `.gitignore` riêng, **không** chỉnh sửa product source, root manifest, root lockfile hay root `.gitignore`, và **không** bị root `npm test` (`node --test`) tự phát hiện.

> **Ranh giới bắt buộc Phase 1 / Phase 2**
> - **Phase 1 (Tự động)**: Kiểm chứng hạ tầng harness, baseline artifact SHA-256 (`0554`), proxy self-probe HTTP + CONNECT, thứ tự `context.route()` vs HTTPS `CONNECT`, và negative route probe (`https://blocked.invalid/`).
> - **Phase 2 (Người dùng thao tác thủ công)**: Click thật `chrome.action.onClicked` trên cửa sổ headed cho Scenarios A/B/C/D, quan sát MV3 Service Worker `idle → inactive → wake-up`, ghi nhận hành vi `DOMParser` & Trusted Types read-only tại call sites `1170`, `1408`, `2479`, và chạy Google Chrome branded manual smoke qua Load unpacked.
> - **Chính sách 0-POST**: Tuyệt đối không đăng nhập UMS thật, không truy cập UMS Production, không thực hiện thao tác lưu điểm, không gửi POST. Call site `3166` luôn giữ trạng thái **`NOT TESTED`** trong toàn bộ AUD-35.

---

## 1. Yêu cầu môi trường & Node.js

- Phiên bản Node.js theo `.node-version` ở thư mục gốc repository: **`22.24.0`**.
- Hệ điều hành có màn hình đồ họa (Desktop GUI) để chạy Playwright Chromium ở chế độ `headless: false` (trên Linux server không có GUI cần X server thật hoặc chạy trên máy trạm có display cho Phase 2).
- **Không** yêu cầu tài khoản UMS, cookie, token, MSSV hay điểm sinh viên thật.

---

## 2. Cài dependency riêng cho Harness (`npm ci`)

Chạy từ thư mục `tools/aud35-harness/` (không cài Playwright vào root):

```bash
cd tools/aud35-harness
npm ci
```

Dependency được pin chính xác (không dùng `^` hoặc `~`) trong `tools/aud35-harness/package.json` và khóa bằng `tools/aud35-harness/package-lock.json`.

---

## 3. Cài Playwright bundled Chromium

Cài trình duyệt Chromium đi kèm Playwright (không dùng `chrome-headless-shell` và không nhầm với Google Chrome branded):

```bash
cd tools/aud35-harness
npm run install:browser
# Tương đương: npx playwright install chromium
```

---

## 4. Build và xác minh Extension Baseline `0554` từ Repository Root

Trước khi chạy harness, luôn build và xác minh artifact bằng script gốc của repository:

```bash
# Tại repository root:
npm ci
npm run build
npm run verify
```

Artifact unpacked được harness nạp trực tiếp từ:

- `dist/extension/` (chứa `manifest.json`, `background.js`, `content.js`, `icons/*`)

Harness tự động kiểm tra SHA-256 trước khi khởi chạy trình duyệt và từ chối chạy nếu lệch baseline `v2026.12.27.0554`:

| Artifact | Kích thước kỳ vọng | SHA-256 baseline `0554` |
| --- | --- | --- |
| `dist/NhapDiem_v2026.12.27.0554_Bookmarklet.js` | `64,834` chars | `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465` |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` | `66,462` bytes | `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` |
| `package-lock.json` (root) | — | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` |

---

## 5. Hai lớp phòng thủ HTTP(S) & Local Deny-All Proxy

Harness áp dụng 2 lớp cô lập ứng dụng độc lập (lưu ý: đây là biện pháp cô lập HTTP(S) ở lớp ứng dụng/trình duyệt, **không** mô tả là OS-level packet firewall):

1. **Lớp 1 — Playwright `context.route("**/*", handler)`** (`scenarios/routing.mjs`):
   - Đăng ký trên `BrowserContext` trước khi tạo hoặc điều hướng bất kỳ tab nào.
   - Allowlist tường minh theo exact URL + method `GET`, fulfill 100% từ fixture trong bộ nhớ (`fixtures/ums-fixtures.mjs`).
   - **Không** có nhánh `route.continue()`.
   - Mọi request ngoài allowlist (bao gồm `https://blocked.invalid/` và subresource không khai báo) bị `route.abort("blockedbyclient")`.
   - Mọi request `POST` bị chặn ngay lập tức (`POST_BLOCKED`), ghi log và kích hoạt cảnh báo dừng.
2. **Lớp 2 — Local loopback deny-all proxy** (`proxy/deny-all-proxy.mjs`):
   - Chỉ bind `127.0.0.1:<port>` (loopback).
   - **Không** có upstream proxy, **không** có code path forward ra Internet.
   - Từ chối mọi HTTP proxy request với `403 Forbidden` và từ chối mọi HTTPS `CONNECT` với `403 Forbidden`.
   - Tách riêng log HTTP và log CONNECT; không có silent allow hay bypass cho đích bên ngoài.

### Chạy riêng Proxy Self-Probe (tự động, chỉ loopback)

```bash
cd tools/aud35-harness
npm run probe:proxy
```

Self-probe gửi trực tiếp qua loopback tới `127.0.0.1:<port>`:
1. `GET http://probe-http.invalid/aud35-self-probe` → xác nhận `403 Forbidden` và ghi vào `httpLog`.
2. `CONNECT probe-connect.invalid:443` → xác nhận `403 Forbidden` và ghi vào `connectLog`.
3. Kiểm tra tĩnh `proxy/deny-all-proxy.mjs` xác nhận `0` code path forwarding (`net.connect`, `http.request`, `https.request`, `tls.connect`, `fetch`).

---

## 6. Chạy Harness tự động (Phase 1)

```bash
cd tools/aud35-harness
npm run harness
# Hoặc: node run.mjs --mode=phase1
# Trên môi trường Linux container không có $DISPLAY/XServer (chỉ cho bước probe routing/proxy Phase 1):
# node run.mjs --mode=phase1 --headless-new
```

Lệnh này thực hiện tuần tự:
1. Xác minh SHA-256 artifact `0554` tại root `dist/`.
2. Khởi động local deny-all proxy và chạy Proxy Self-Probe (HTTP + CONNECT).
3. Chuẩn bị profile sạch **ngoài repository** qua `runtime-paths.mjs` (`<os.tmpdir()>/tdytools-aud35-runtime/runs/<runId>/profiles/phase1/` hoặc `AUD35_RUNTIME_DIR` đã kiểm định nằm ngoài `REPO_ROOT`, giải quyết cả multi-level & dangling symlink) với `net.network_prediction_options = 2` (`NETWORK_PREDICTION_NEVER`) và tắt `AutofillServerCommunication` (nhằm tắt speculative preconnect/background telemetry của Chromium mà **không** nới lỏng hay tắt deny-all proxy).
4. Khởi chạy Playwright bundled Chromium (`161.0.8219.4`) với `chromium.launchPersistentContext()` (`headless: false`), cấu hình proxy trỏ tới `127.0.0.1:<port>`, nạp unpacked extension `dist/extension/`.
5. Đăng ký `context.route("**/*")` trước navigation.
6. Điều hướng synthetic HTTPS tới `https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/2026-2027.1.AUD35A.001/` và `https://example.com/`.
7. Đối chiếu route log với proxy CONNECT/HTTP log: xác nhận cả hai trang được fulfill từ bộ nhớ và **không phát sinh `CONNECT` tới proxy**.
8. Chạy Negative route probe tới `https://blocked.invalid/` và xác nhận bị `context.route()` abort.
9. Xuất báo cáo và log tách biệt vào `<runtimeRoot>/runs/<runId>/reports/` ngoài repository (tuyệt đối không ghi vào `tools/aud35-harness/reports/` hay `.profile/`).

---

## 7. Đọc Route Log, Proxy Log và Report

Tất cả output runtime được lưu **ngoài repository** trong `<runtimeRoot>/runs/<runId>/reports/` (mặc định `<os.tmpdir()>/tdytools-aud35-runtime`, tùy biến bằng `AUD35_RUNTIME_DIR`, không bao giờ commit vào Git):

| File | Nội dung |
| --- | --- |
| `reports/phase1-report.json` | Báo cáo tổng hợp Phase 1 (proxy self-probe, HTTPS fulfillment, CONNECT cross-check, negative probe, artifact hashes, và danh sách Phase 2 giữ `NOT TESTED`) |
| `reports/route.log.json` | Nhật ký lớp 1 (`context.route`): timestamp, scenario, method, URL, quyết định `FULFILLED` / `ABORTED` / `POST_BLOCKED` |
| `reports/proxy-http.log.json` | Nhật ký lớp 2 — các request HTTP nhận được tại deny-all proxy trong lúc chạy trình duyệt |
| `reports/proxy-connect.log.json` | Nhật ký lớp 2 — các request HTTPS `CONNECT` nhận được tại deny-all proxy trong lúc chạy trình duyệt |
| `reports/proxy-self-probe.log.json` | Kết quả chi tiết self-probe HTTP + CONNECT tới `.invalid` |
| `reports/phase2-scenario-<X>-report.json` | Nhật ký phiên tương tác Phase 2 (gồm cả `console` và `pageerror` để ghi nhận Trusted Types) |

Tiêu chí cô lập mạng báo cáo:
- `0 successful external HTTP(S) requests`
- `0 successful requests tới UMS Production`
- `0 POST attempts`

---

## 8. Quy tắc phân biệt Route (Scenarios A/B/C/D & Negative Probe)

| Request | Quyết định | Ghi chú |
| --- | --- | --- |
| `GET https://cd.huemed-univ.edu.vn/...` (trong fixture allowlist) | `FULFILL` | Synthetic UMS HTML + CSP/Trusted Types headers trong bộ nhớ |
| `GET https://example.com/` (Scenario D top-level) | `FULFILL` | HTML trắng tối giản trong bộ nhớ, 0 script/CSS/image/iframe/redirect |
| `https://blocked.invalid/` (Negative route probe) | `ABORT` | Không allowlist; kiểm chứng `context.route()` chặn request |
| Mọi subresource không nằm trong allowlist | `ABORT` | Không dùng `route.continue()` |
| Request tới UMS Production thật | `ABORT` | Không phát sinh kết nối thành công |
| Mọi `POST` | `POST_BLOCKED` (`ABORT`) | Dừng/cảnh báo ngay; chính sách 0-POST |

---

## 9. Chạy Headed Browser & Thao tác Read-Only cho Phase 2

Khởi chạy từng kịch bản Phase 2 (trình duyệt mở ở chế độ headed và giữ mở tới khi bạn đóng cửa sổ hoặc bấm `Ctrl+C`):

```bash
cd tools/aud35-harness
npm run phase2:a   # Scenario A — Strict CSP
npm run phase2:b   # Scenario B — Trusted Types (require-trusted-types-for 'script')
npm run phase2:c   # Scenario C — Strict Trusted Types (trusted-types 'none')
npm run phase2:d   # Scenario D — Wrong-Origin (GET https://example.com/ blank fixture)
```

### Hướng dẫn click toolbar & thao tác Read-Only trong Phase 2

1. Trong cửa sổ Playwright Chromium vừa mở, mở `chrome://extensions/` ở tab phụ nếu cần ghim biểu tượng **TdyTools** lên thanh toolbar và kiểm tra Extension ID + Service Worker `background.js`.
2. Quay về tab fixture và **click thật vào biểu tượng TdyTools trên thanh toolbar** (không gọi handler nội bộ hay synthetic event).
3. **Quan sát theo từng kịch bản (chỉ read-only, TUYỆT ĐỐI KHÔNG bấm Lưu / Save)**:
   - **Scenario A/B/C — Call site `1170` (`application/xml`) & `2479` (`text/html`)**:
     - Trên trang synthetic `MiddleCourseMarkInput`, sau khi modal TdyTools mở ra, kéo thả file synthetic được harness tạo sẵn trong `<runtimeRoot>/runs/<runId>/fixtures/synthetic-aud35-read-only.xlsx` (đường dẫn chính xác được in khi khởi chạy) vào vùng dropzone.
     - Quan sát việc phân tích OOXML (`1170`, `application/xml`) và xem trước đa cột `KT1` + `KT2` kích hoạt `prefetchColumn("2")` (`2479`, `text/html`).
     - **Dừng ở bước Xem trước (Preview). KHÔNG bấm nút Lưu.**
   - **Scenario A/B/C — Call site `1408` (`text/html`)**:
     - Chuyển sang liên kết synthetic `CourseList` (`https://cd.huemed-univ.edu.vn/giangvien/Teaching/CourseList`) và click thật biểu tượng TdyTools trên toolbar để kích hoạt `scanSingleClass` (`1408`, `text/html`).
     - Quan sát modal quét 2 lớp synthetic (`2026-2027.1.AUD35A.001`, `002`). **KHÔNG bấm Lưu cấu hình.**
   - **Scenario D — Wrong-origin (`https://example.com/`)**:
     - Click thật biểu tượng TdyTools trên toolbar.
     - Xác nhận badge `!` xuất hiện trên biểu tượng, không inject modal vào trang và không phát sinh request tới UMS.
4. Đóng cửa sổ trình duyệt hoặc nhấn `Ctrl+C` để harness ghi file `reports/phase2-scenario-<X>-report.json`.

---

## 10. Inventory `DOMParser` & Bảng mẫu kết quả Trusted Types (Chuẩn bị cho Phase 2)

Đối chiếu trực tiếp `src/core/ums-grade-helper.js` (baseline `v2026.12.27.0554`):

- **5 vị trí khởi tạo `new DOMParser()`**: dòng `1122`, `1433`, `2177`, `2479`, `3146`.
- **4 vị trí gọi thực tế `parseFromString()`** (không nhầm với vị trí `new DOMParser()`):

| Vị trí baseline | MIME type | Mô tả | Trạng thái Phase 1 | Kế hoạch Phase 2 |
| --- | --- | --- | --- | --- |
| `1170` | `application/xml` | Parse XML từ file XLSX (`parseXmlStrict`) | `NOT TESTED` | Thao tác read-only (nạp `.xlsx` synthetic) để quan sát |
| `1408` | `text/html` | `scanSingleClass`, initial scan/rescan trên CourseList | `NOT TESTED` | Thao tác read-only trên synthetic CourseList để quan sát |
| `2479` | `text/html` | `prefetchColumn` multi-column preview | `NOT TESTED` | Thao tác read-only (preview đa cột KT1+KT2) để quan sát |
| `3166` | `text/html` | Parse trong luồng save trước POST | `NOT TESTED` | **`NOT TESTED`** (giữ vĩnh viễn theo chính sách 0-POST) |

### Bảng mẫu ghi nhận Trusted Types theo MIME (Điền trong Phase 2)

| MIME type | Call site | Mô tả | Phase 1 | Phase 2 (Scenario B) | Phase 2 (Scenario C) | Exception / Console Error |
| --- | --- | --- | --- | --- | --- | --- |
| `application/xml` | `1170` | XLSX XML parsing | `NOT TESTED` | _(chưa ghi nhận)_ | _(chưa ghi nhận)_ | _(chưa ghi nhận)_ |
| `text/html` | `1408` | Initial scan/rescan | `NOT TESTED` | _(chưa ghi nhận)_ | _(chưa ghi nhận)_ | _(chưa ghi nhận)_ |
| `text/html` | `2479` | Prefetch multi-column | `NOT TESTED` | _(chưa ghi nhận)_ | _(chưa ghi nhận)_ | _(chưa ghi nhận)_ |
| `text/html` | `3166` | Pre-save parsing | `NOT TESTED` | `NOT TESTED` (0-POST) | `NOT TESTED` (0-POST) | N/A |

> Quyết định kiến trúc Trusted Types theo MIME type thuộc **Phase 3 (AUD-35C)**. Không tạo default policy, không bọc string thành `TrustedHTML` để vượt enforcement, và không sửa product source trong AUD-35A.

---

## 11. Quy trình xác minh MV3 Service Worker Lifecycle (Phase 2)

> Phase 1 **không** thực hiện click toolbar và **không** kết luận lifecycle PASS (`NOT TESTED`).

Khi thực hiện ở Phase 2 trong cửa sổ Playwright Chromium headed:

1. Mở `chrome://extensions/` và xác nhận extension **TdyTools - UMS Grade Helper** (`v2026.12.27.0554`) được đăng ký hợp lệ cùng Service Worker `background.js`.
2. Xác nhận Service Worker ban đầu ở trạng thái `active`.
3. **Đóng hoàn toàn cửa sổ DevTools của Service Worker** (nếu đang mở, Chrome sẽ giữ worker active và làm sai lệch bài kiểm tra idle).
4. Để extension ở trạng thái idle tối thiểu khoảng **35–45 giây** (không click biểu tượng extension).
5. Quan sát trên `chrome://extensions/` trạng thái chuyển sang **`service worker (inactive)`** (đây là hành vi bình thường của MV3 khi Chrome chấm dứt worker rỗi, không phải lỗi đăng ký).
6. Chuyển sang tab synthetic UMS (`https://cd.huemed-univ.edu.vn/...`) và **click thật vào biểu tượng extension trên toolbar**.
7. Xác nhận Service Worker được đánh thức (`active`) và xử lý `chrome.action.onClicked`.
8. Xác nhận `chrome.scripting.executeScript` chạy thành công trên tab khớp origin allowlist (`https://cd.huemed-univ.edu.vn`) và hiển thị modal TdyTools.

---

## 12. Google Chrome Branded — Manual Smoke (Phase 2)

> Không dựa vào `--load-extension` trên Google Chrome branded và không nhầm với Playwright Chromium.

1. Đảm bảo đã chạy `npm run build && npm run verify` ở root để có thư mục `dist/extension/` đúng SHA-256 baseline `0554`.
2. Mở trình duyệt **Google Chrome branded** thật (nên dùng một Chrome Profile riêng sạch).
3. Truy cập `chrome://extensions/` → bật **Developer mode** → bấm **Load unpacked** → chọn thư mục `<repo>/dist/extension`.
4. Xác nhận phiên bản `2026.12.27.0554`, quyền chỉ gồm `activeTab` và `scripting`, Service Worker `background.js` đăng ký hợp lệ.
5. Kiểm tra wrong-origin bằng trang loopback cục bộ (ví dụ chạy tạm một trang trống trên `http://127.0.0.1:<port>/` — tránh mở trang external thật và **tuyệt đối không** thử trên UMS Production):
   - Click thật biểu tượng TdyTools trên toolbar → xác nhận hiện badge `!`, tooltip thông báo chỉ hoạt động trên `https://cd.huemed-univ.edu.vn`, không inject script.
6. Gỡ extension khỏi profile test sau khi hoàn tất smoke check.

---

## 13. Dừng Harness & Xóa Profile Tạm

- Để dừng harness đang chạy ở chế độ Phase 2: đóng cửa sổ trình duyệt hoặc nhấn `Ctrl+C` trong terminal (harness sẽ đóng BrowserContext trước, ghi nhận `browserSessionEndedAt`, rồi mới dừng local proxy và lưu log vào `<runtimeRoot>/runs/<runId>/reports/` ngoài repository).
- Mỗi lần chạy `createCampaignRuntime()` đều kiểm định `assertPathWithin()` (giải quyết symlink thật/dangling, chặn `..`, absolute path, null byte, Windows drive/UNC/backslash, kiểm tra lại canonical path sau `mkdirSync`) và **cấp phát độc quyền** thư mục run (`fs.mkdirSync(runRoot)` không `recursive: true`) cùng marker vòng đời **`run-state.json`** (`fs.writeFileSync(..., { flag: "wx" })`) ở trạng thái `ACTIVE`. Nếu `runId` bị trùng (`EEXIST`), harness từ chối ngay và **bảo toàn nguyên vẹn** toàn bộ dữ liệu/marker của run hiện hữu.
- Toàn bộ 7 scenario runner quản lý BrowserContext thông qua helper dùng chung **`scenarios/session-lifecycle.mjs`** (`createCampaignContextLifecycle()`):
  - **`ACTIVE`**: campaign đang chạy; `cleanupProfileDir()` **luôn bị từ chối**.
  - **`COMPLETED`**: chỉ được ghi khi có ít nhất 1 BrowserContext được tạo và **tất cả** BrowserContext đã xác nhận `await context.close()` thành công (`closureStatus: "CONTEXT_CLOSED"`, `closeFailedCount: 0`, `unclosedCount: 0`).
  - **`INCOMPLETE` (`CLOSE_FAILED` / `UNKNOWN` / `NO_CONTEXT_CREATED`)**: nếu bất kỳ `context.close()` nào lỗi (không nuốt lỗi) hoặc không xác minh được đóng context, hoặc browser launch thất bại trước khi tạo context (`NO_CONTEXT_CREATED`, phân biệt rạch ròi với `CONTEXT_CLOSED`), run được ghi `INCOMPLETE` với `browserContextClosed: false` và **`profileDisposition: "PROFILE_PRESERVED"`** — mọi entry trong `profileManifest` đều là `PROFILE_PRESERVED`.
  - **Khóa sau `finalize()`:** Ngay khi `finalize()` được gọi, lifecycle manager bị khóa vĩnh viễn — `createSession()`, `attachContext()`, `markNoContextCreated()`, và các `closeContext()` chưa chạy đều ném lỗi; `finalSummary` được deep-freeze và mọi lời gọi `finalize()` lặp lại trả về cùng đối tượng mà không ghi đè `run-state.json`. Đồng thời `markCompleted()` / `markIncomplete()` đều từ chối ghi đè run đã rời trạng thái `ACTIVE`.
- **Hợp đồng `profileManifest` (Automatic Cleanup vs Explicit Cleanup):**
  - `run-state.json` lưu danh sách `profileManifest` chỉ gồm **relative path đã validate** bên trong `profiles/` (từ chối absolute path, `..`, `\`, null byte, đường dẫn trùng lặp, hoặc cặp ancestor/descendant chồng lấp) với 2 trạng thái:
    - **`CLEANUP_ELIGIBLE`**: chỉ gán cho session đã xác nhận `CONTEXT_CLOSED` (và không bật `preserveProfile: true`) trong run `COMPLETED`.
    - **`PROFILE_PRESERVED`**: gán cho session `NO_CONTEXT_CREATED` (kể cả `expectedLaunchFailure: true`), `CLOSE_FAILED`, `UNKNOWN`, `preserveProfile: true`, hoặc bất kỳ session nào thuộc run `INCOMPLETE`.
  - **Automatic cleanup** (trong `finalize()` khi `cleanupProfiles: true`): chỉ chạy sau khi `markCompleted()` thành công và **chỉ xóa** profile có entry `CLEANUP_ELIGIBLE` + `CONTEXT_CLOSED`. Khi `cleanupProfiles: false`, các profile `CLEANUP_ELIGIBLE` được hoãn (`deferredCleanupProfileDirs`) để dọn sau.
  - **Explicit cleanup** (`npm run clean:profile` → `clean-runtime-profiles.mjs`): tuân thủ **cùng một hợp đồng `profileManifest`** như `cleanupProfileDir()`:

```bash
cd tools/aud35-harness
npm run clean:profile
```

  - **Chỉ** xóa profile có entry `CLEANUP_ELIGIBLE` + `closureStatus: "CONTEXT_CLOSED"` bên trong run `COMPLETED` hợp lệ (`schema: "aud36-run-lifecycle-v1"`, `runId` khớp, `browserContextClosed: true`, `closureStatus: "CONTEXT_CLOSED"`, `closeErrors: []`, có `completedAt`).
  - **Giữ nguyên (không xóa)** mọi profile `PROFILE_PRESERVED` (kể cả trong run `COMPLETED` có session `expectedLaunchFailure: true`), mọi thư mục chưa khai báo trong manifest (`UNLISTED_IN_MANIFEST`), các run đang `ACTIVE` / `INCOMPLETE`, marker cũ **thiếu `profileManifest`** (`MISSING_PROFILE_MANIFEST`), manifest giả mạo/chồng lấp/lệch invariant (`INVALID_PROFILE_MANIFEST`), thiếu `run-state.json` (`MISSING_LIFECYCLE_LOCK`), hoặc lock lỗi/symlink (`INVALID_LIFECYCLE_LOCK*`). Không bao giờ tự động xóa lock không hợp lệ.
  - Kiểm tra containment trước khi xóa và từ chối mọi symlink (bao gồm symlink nội bộ bên trong `runRoot` và symlink nằm trong các nhánh con của `profiles/`) cũng như đường dẫn nằm trong repository.
  - Bảo toàn nguyên vẹn `reports/`, `fixtures/`, `traces/` và `run-state.json`.
- Các thư mục `node_modules/`, `reports/`, `.profile/` và `*.log` đều nằm trong `tools/aud35-harness/.gitignore` và không được track trong Git. Lưu ý: nếu bạn vẫn muốn giữ bản sao vật lý cũ của `.profile/` trên máy cục bộ khi pull commit gỡ tracking (`git rm -r --cached`), hãy sao lưu ra ngoài repo trước khi `git pull`.
