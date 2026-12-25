# AUD-24 — PRE-VERSION INTEGRATION, REPOSITORY SYNCHRONIZATION & CI VERIFICATION

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **GitHub Baseline đã đồng bộ**: `main` @ `6b2ade8fde2334fa52d5c5c7c5cd4523511899b6` (`feat(preview): support height-constrained scaling and fix expand state sync`)
- **Phiên bản mới chuẩn bị phát hành**: `v2026.12.25.1512` (múi giờ `Asia/Ho_Chi_Minh`, `2026-12-25T15:12:08+07:00`)
- **Trạng thái kho mã nguồn**: **COMMIT-READY / PUSH-READY** (không tự ý commit, không tạo tag, không push, không tạo GitHub Release)

---

## 1. Git Baseline

- **Remote**: `origin` → `https://github.com/rinaheart/tdytools-ums-grade-helper.git`
- **Trước khi đồng bộ AUD-24**: Local `HEAD` đang ở `20bd2f0` (`v2026.12.22.2306`), chậm hơn `origin/main` (`6b2ade8`) 3 commit (`c8ac32f` → `acf9e8f` → `6b2ade8`), trong khi toàn bộ bản vá AUD-19 đến AUD-23 đang nằm ở dạng uncommitted working tree trên nền cũ.
- **Sau khi đồng bộ an toàn (Giai đoạn 0)**:
  - Thực hiện `git fetch origin --depth=10` (xác nhận `6b2ade8` tồn tại hợp lệ).
  - Sao lưu dự phòng working tree vào `/tmp/aud24_backup/`, chuyển con trỏ nhánh bằng `git reset --soft origin/main` + `git reset HEAD` (tuyệt đối không dùng `git reset --hard` hay `git clean -fd`).
  - Khôi phục đúng các tệp thuộc `origin/main` không nằm trong phạm vi AUD-19–23 (`server.js`, `preview/index.html`, `preview/preview.css`, `preview/preview.js`, `preview/sandbox.html`, hai tệp patch trong `public/assets/aistudio/`).
  - Local `HEAD -> main` hiện khớp hoàn toàn `origin/main` (`6b2ade8`), không phân nhánh lịch sử.

---

## 2. Working Tree Reconciliation

- **Các tệp đã chỉnh sửa (Modified — sẵn sàng stage/commit)**:
  - `src/core/ums-grade-helper.js` (tích hợp đủ AUD-19/20/21 + phần Expand State Sync từ `6b2ade8`)
  - `scripts/build.mjs` (AST flags `__TDY_ENABLE_MARK_VIEW__`/`__TDY_ENABLE_DEPT_SYNC__` + bảo vệ `docs/latest.json` bằng `--sync-latest`)
  - `preview/mock-ums.js` (gỡ token giả `preview-demo-token` của AUD-21)
  - `preview/preview-logic.mjs` (giữ `containerHeight` của `6b2ade8` + cờ AST của AUD-21)
  - `preview/preview-logic.test.mjs` (giữ test `6b2ade8` + bổ sung 3 test hồi quy mới cho viewport nhỏ/biên và Expand All sync)
  - `version.json`, `package.json`, `CHANGELOG.md`, `README.md`, `docs/DEV.md`, `store-assets/CWS_SUBMISSION_GUIDE.md`, `docs/latest.json`
- **Các tệp mới (Untracked — sẵn sàng `git add`)**:
  - `.github/workflows/ci.yml`
  - `docs/architecture/EXTENSION-V2-READONLY.md`
  - `docs/audit/{AUD-19,AUD-20,AUD-21,AUD-22,AUD-23,AUD-24}-REPORT.md`, `docs/audit/CSRF-CONTRACT.md`
  - `tests/{p0,p05,p21}-remediation.test.mjs`
  - `docs/NhapDiem_v2026.12.25.1512_Bookmarklet.js` (thay thế bản tracked cũ `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js` đã xóa theo `docs/DEV.md`)
- **Lưu ý tệp cũ không tự ý xóa**: Hai tệp untracked từ các lượt thử nghiệm trước (`docs/NhapDiem_v2026.12.23.0630_Bookmarklet.js` và `docs/NhapDiem_v2026.12.23.1356_Bookmarklet.js`) cùng `docs/previews/` được giữ nguyên theo quy tắc không tự ý xóa thay đổi uncommitted; bạn có thể xóa 2 bản bookmarklet cũ 23/12 trước khi `git add` nếu không muốn đưa lên repo.
- **Thư mục `dist/`**: Tiếp tục nằm trong `.gitignore`, không được commit.

---

## 3. Các thay đổi được tích hợp

1. **Pha 0 (AUD-19)**: `detectDuplicateMsvs`, `extractUmsFormRows` (ghép cặp `sinhvien[]`/`diem[]` trong từng `<tr>`), `createMultiColSaveSession` (phân biệt `succeeded`/`failed`/`unknown`, không retry mù `unknown`).
2. **Pha 0.5 (AUD-20)**: `createSaveGuard` (khóa lưu chồng & khóa UI control trong khi đang lưu), `fetchWithTimeout` (bao phủ cả response headers và `res.text()`, loại bỏ `fetch()` thô trong `scanSingleClass`), `buildUmsDomModel` (chặn trùng MSSV DOM ở cả nhánh lưu 1 cột).
3. **AUD-21 (`AUD20-P0-01` & Cleanup)**: `buildMarkInputPayload` không bắt buộc token trong `#formDiemQTHT` và không vay mượn token từ form khác; gỡ token giả trong `preview/mock-ums.js`; tách `syncBar` khỏi Bookmarklet qua `__TDY_ENABLE_DEPT_SYNC__`; chuẩn hóa `buildSavePlanFingerprint` bằng `JSON.stringify`; mặc định `npm run build` không ghi đè `docs/latest.json`; sửa CSS `font` shorthand cho `dzTitle` & `pTitle`.
4. **Tích hợp đầy đủ commit `6b2ade8` trên `main`**:
   - Preview scaling: giữ nguyên `containerHeight`, `widthRatio`/`heightRatio`, `getStableStageSize`, `lastAppliedScaleKey`, `scheduleDesktopScale` (`requestAnimationFrame`), `ResizeObserver` trên `.stage`, và zoom controls.
   - Kiểm tra riêng `Math.max(200, Math.floor(rawH))` trong `getStableStageSize`: với `desktopHeight = 820` và `minScale = 0.25`, `200 / 820 = 0.2439 < 0.25`, nên mọi `rawH <= 200` đều cho cùng hệ số clamp `0.25` (`scaledHeight = 205px`) như khi truyền trực tiếp `rawH`. Do đó giữ nguyên `getStableStageSize` của `6b2ade8` là an toàn và không gây sai lệch toán học.
   - Department Sync Expand State: tích hợp `allExpanded = list.length <= 4`, `syncExpAllBtn`, đồng bộ khi toggle từng nhóm (`bToggleCls.onclick`) và thuộc tính `setExpanded` / `isExpanded` trên `inputs`, được bọc trong `if (__TDY_ENABLE_DEPT_SYNC__)` để Terser loại bỏ sạch ở bản Bookmarklet.
5. **Tài liệu AUD-22, AUD-23 & GitHub Actions CI**: Tích hợp báo cáo AUD-19..24, `CSRF-CONTRACT.md`, blueprint `EXTENSION-V2-READONLY.md`, script `npm test` (`node --test`), và `.github/workflows/ci.yml`.

---

## 4. Source Audit (Invariant Checklist)

| Nhóm invariant | Trạng thái | Bằng chứng xác minh trực tiếp |
| --- | --- | --- |
| **Data Integrity** | **PASS** | `detectDuplicateMsvs`, `extractUmsFormRows`, `buildUmsDomModel` hiện diện trong `src/core/ums-grade-helper.js`; chặn trùng MSSV nguồn và DOM không gộp tự động; phân biệt dòng malformed với dòng bị khóa/không phải SV. |
| **Network** | **PASS** | `fetchWithTimeout` bao phủ headers + `res.text()`, phân biệt `timeout` vs `network_error`; `scanSingleClass` không còn `fetch()` thô; POST timeout chuyển `unknown` không retry mù. |
| **Save Workflow** | **PASS** | `createSaveGuard` + `finally` chống save chồng & khóa control UI; `buildSavePlanFingerprint` chuẩn JSON; retry bỏ qua `succeeded` và không tự retry `unknown`. |
| **CSRF Contract** | **PASS (Source/DOM)** | `buildMarkInputPayload` chỉ đọc token trong chính `#formDiemQTHT` nếu có; không mượn token form khác; Preview không có token giả; `P0-04 Global AJAX Hooks` & `Live Request` giữ nguyên `NOT VERIFIED`. |
| **Build & AST Flags** | **PASS** | `npm run build` mặc định giữ nguyên SHA-256 `docs/latest.json` (`a242b20e...02858`); cờ `__TDY_ENABLE_MARK_VIEW__`/`__TDY_ENABLE_DEPT_SYNC__` đúng theo từng target; `drop_console=true` không làm mất side-effect. |

---

## 5. Test Audit (`npm test` → `node --test`)

Chạy trực tiếp lệnh `npm test` (`node --test`) — thời gian chạy `2.443 ms`:

| Tệp kiểm thử | Test cases | Assertions (`assert.*`) | Kết quả |
| --- | ---: | ---: | --- |
| `preview/preview-logic.test.mjs` | 9 | 83 | 9 pass / 0 fail |
| `tests/p0-remediation.test.mjs` | 5 | 66 | 5 pass / 0 fail |
| `tests/p05-remediation.test.mjs` | 3 | 76 | 3 pass / 0 fail |
| `tests/p21-remediation.test.mjs` | 4 | 41 | 4 pass / 0 fail |
| **Tổng cộng (4 tệp)** | **21** | **266** | **21 pass / 0 fail / 0 skip** |

> Ghi nhận cập nhật test tương thích SemVer: `tests/p0-remediation.test.mjs` (dòng 281) đã được cập nhật từ so sánh bằng chuỗi 4 phần sang kiểm tra `package.json.version` (SemVer 3 phần `YYYY.MM.DD`) khớp với phần tiền tố ngày của `version.json.version` (`2026.12.25`).

---

## 6. Version Metadata

| Tệp / Trường | Giá trị đã đồng bộ |
| --- | --- |
| `version.json` (`version`, `version_name`, `file_tag`, `updated_at`) | `2026.12.25.1512` / `2026.12.25.1512` / `v2026.12.25.1512` / `2026-12-25T15:12:08+07:00` |
| `package.json` (`version`, `scripts.test`) | `2026.12.25` (date-only SemVer hợp lệ) / `"test": "node --test"` |
| `docs/latest.json` (cập nhật qua `--sync-latest`) | `v2026.12.25.1512` (`TdyTools-UMS-Grade-Helper-v2026.12.25.1512.zip`, `NhapDiem_v2026.12.25.1512_Bookmarklet.js`), SHA-256 `a242b20ea6fc6a31bf5052fe71c88b322b08303eef70ad2369d48d91b2302858` |
| `README.md`, `docs/DEV.md`, `store-assets/CWS_SUBMISSION_GUIDE.md`, `CHANGELOG.md` | Đã đồng bộ 100% sang `v2026.12.25.1512`, không còn tham chiếu bản cũ `v2026.12.23.1356` hay `v2026.12.22.2306` |

---

## 7. Build Metrics

- **Chrome Extension ZIP (`dist/TdyTools-UMS-Grade-Helper-v2026.12.25.1512.zip`)**:
  - Kích thước: **58.576 byte**
  - SHA-256: `607a1cd3c85f4f0e1f668267a08cd0dbb0de4829dda67ecd21cc4f23d84c384a`
- **`npm run verify`**: **PASS** toàn bộ 4 nhóm kiểm tra (Manifest V3 & CWS limits, Bookmarklet static/syntax, Core security/regression, Public repo privacy audit với 0 rò rỉ dữ liệu).
- **Kiểm tra side-effect `npm run build` mặc định**: `docs/latest.json` giữ nguyên SHA-256 trước và sau khi chạy (`a242b20ea6fc6a31bf5052fe71c88b322b08303eef70ad2369d48d91b2302858`).

---

## 8. Bookmarklet Metrics

| Thuộc tính | Giá trị đo thực tế (`v2026.12.25.1512`) |
| --- | --- |
| Tệp build (`dist/`) | `dist/NhapDiem_v2026.12.25.1512_Bookmarklet.js` |
| Tệp đồng bộ (`docs/`) | `docs/NhapDiem_v2026.12.25.1512_Bookmarklet.js` (**khớp 100% SHA-256 với `dist/`**) |
| Số ký tự / Số byte | **64.724 ký tự = 64.724 byte** |
| Headroom dưới 65.536 | **812 ký tự** (`+43` ký tự so với `64.681` do tích hợp `setExpanded`/`isExpanded` của `6b2ade8`) |
| Cấu trúc | 1 dòng, mở đầu bằng `javascript:`, `100% ASCII`, `0` chuỗi `%XX` |
| SHA-256 | `3df74d98c35a944d3b5c6bce9480a525aa38a285fa35e93e7e123718d4587d28` |

---

## 9. GitHub Actions CI

- **Tệp mới**: `.github/workflows/ci.yml` (tách biệt hoàn toàn với `.github/workflows/release.yml`).
- **Trigger**: `push` vào nhánh `main` và `workflow_dispatch`.
- **Quyền**: `contents: read` (tối thiểu).
- **Quy trình**: Checkout (`v6`) → Setup Node `26` (đồng nhất `release.yml`) → `npm install` (không dùng `npm ci` vì repo chưa có `package-lock.json`) → `npm test` → `npm run build` → `npm run verify` → in build metrics → upload CI artifacts (`retention-days: 14`).
- **Cam kết an toàn**: Không tạo tag, không tạo GitHub Release, không deploy, không gửi request ghi UMS, không sửa metadata sau checkout.

---

## 10. Security & Data Integrity

- Giữ nguyên quyền tối thiểu `["activeTab", "scripting"]`, không `host_permissions`.
- 0 unsafe HTML/JS sink (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`).
- 0 dữ liệu sinh viên/cá nhân/private Drive bị rò rỉ trong toàn repository (xác minh bởi `verify.mjs`).
- Không triển khai Extension v2.0 Phase A hay Write Adapter trong AUD-24.

---

## 11. Outstanding Risks

1. **`P0-04 Global AJAX Hooks` & `P0-04 Live Request` vẫn là `NOT VERIFIED`**: Chưa đọc được `ums.teacher.js`, `ums.message.js`, main-world `window.$`, và chưa có mẫu Live Network của POST lưu thật → **Write Gate & Bookmarklet LTS tiếp tục `NO-GO`**.
2. **Headroom Bookmarklet hẹp (`812` ký tự)**: Cần theo dõi sát nếu có bất kỳ bản vá nào thêm vào lõi Bookmarklet trước khi đóng băng LTS.
3. **Hai tệp Bookmarklet cũ untracked trong `docs/`**: `docs/NhapDiem_v2026.12.23.0630_Bookmarklet.js` và `docs/NhapDiem_v2026.12.23.1356_Bookmarklet.js` vẫn đang tồn tại trong working tree cục bộ (không tự ý xóa); nên kiểm tra và dọn trước khi `git add .`.
4. **Chưa có `package-lock.json`**: CI đang dùng `npm install` thay vì `npm ci` cho tới khi quyết định chuẩn hóa lockfile.

---

## 12. Commit-Ready Decision & Release Gate Matrix

| Gate | Trạng thái | Ghi chú xác minh |
| --- | --- | --- |
| **Repository Integration** | **PASS** | Local `HEAD` khớp `origin/main` (`6b2ade8`), toàn bộ thay đổi AUD-19–24 đã tích hợp sạch. |
| **AUD-19–21 Remediation** | **PASS** | Đủ 6 thành phần bắt buộc và toàn bộ invariant khớp với regression tests. |
| **AUD-22 Audit** | **PASS** | Giữ nguyên trung thực các giới hạn và rủi ro `P0-04`. |
| **AUD-23 Architecture** | **PASS** | `docs/architecture/EXTENSION-V2-READONLY.md` và `AUD-23-REPORT.md` sẵn sàng track trong Git. |
| **Version Metadata** | **PASS** | Đồng bộ `v2026.12.25.1512`, `package.json` SemVer `2026.12.25`, `docs/latest.json` và `docs/` Bookmarklet khớp SHA-256. |
| **Build** | **PASS** | `npm run build` sạch, không tạo side-effect lên `docs/latest.json`. |
| **Verify** | **PASS** | `npm run verify` vượt qua 4/4 cụm kiểm định. |
| **Node Tests** | **PASS** | `npm test` (`node --test`): **4 tệp / 21 test cases / 266 assertions — 21 pass, 0 fail, 0 skip**. |
| **Bookmarklet** | **PASS** | `64.724` ký tự (< `65.536`), 1 dòng, ASCII-only, 0 `%XX`, headroom `812` ký tự. |
| **GitHub CI** | **PASS** | `.github/workflows/ci.yml` sẵn sàng chạy tự động khi push lên `main` mà không tạo Release. |
| **Write Gate** | **NO-GO** | Giữ nguyên `NO-GO` do `P0-04` chưa khép kín. |
| **LTS Release** | **NO-GO** | Giữ nguyên `NO-GO` chưa đóng băng LTS. |

**Kết luận cuối cùng**: **COMMIT-READY / PUSH-READY** cho một baseline kiểm chứng đồng bộ `v2026.12.25.1512` lên `main` (chưa tạo tag phát hành LTS).
