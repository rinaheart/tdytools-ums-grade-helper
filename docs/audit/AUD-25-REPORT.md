# AUD-25 — REPRODUCIBLE BUILD, ARTIFACT INTEGRITY & RESIDUAL DEFECT CLOSURE

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Baseline đối chiếu**: `main` @ `7e5a21cb56b3cad49e494062bb84eff56be2460d` (`v2026.12.25.1512`, GitHub Actions CI Run #1 ID `51756289261`)
- **Phiên bản mới phát hành (UTC+7)**: `v2026.12.25.1616` (`2026-12-25T16:16:02+07:00`)
- **Trạng thái tổng kết**: **AUD-25 COMPLETE / COMMIT-READY** *(không tự ý commit, không tạo tag, không push, không tạo GitHub Release, không triển khai Extension v2.0)*

---

## 1. Git Baseline & Working Tree Safety

- **Trạng thái `.git` trong môi trường thực thi**: Workspace hiện tại là bản snapshot mã nguồn không chứa thư mục `.git` (`git status --short --branch` và `git log` trả về `fatal: not a git repository`). Do đó mọi xác minh baseline được đối chiếu trực tiếp bằng SHA-256 tệp so với bản ghi AUD-24 (`v2026.12.25.1512`) và báo cáo CI Run #1 (`51756289261`).
- **Xác minh nội dung baseline trước khi chỉnh sửa**:
  - `version.json`: `v2026.12.25.1512` (`2026-12-25T15:12:08+07:00`)
  - `src/core/ums-grade-helper.js` trước AUD-25: `2.801` dòng / `131.590` byte / UTF-8 LF, SHA-256 `d0b02fb81752df839447315d4d6eb62ebb6c0adcab3dbeff4375946d493037da`
  - `docs/NhapDiem_v2026.12.25.1512_Bookmarklet.js` trước AUD-25: `64.724` ký tự, SHA-256 `3df74d98c35a944d3b5c6bce9480a525aa38a285fa35e93e7e123718d4587d28`
- **Bảo toàn tệp ngoài phạm vi**: Không dùng `git reset --hard`, `git clean -fd`, không xóa tài sản trong `public/assets/aistudio/`, không sửa `docs/audit/CSRF-CONTRACT.md` hay `docs/architecture/EXTENSION-V2-READONLY.md`.
- **Danh sách tệp thay đổi trong AUD-25**:
  - Thêm mới: `.node-version`, `package-lock.json`, `tests/p25-remediation.test.mjs`, `docs/NhapDiem_v2026.12.25.1616_Bookmarklet.js`, `docs/audit/AUD-25-REPORT.md`
  - Cập nhật: `package.json`, `src/core/ums-grade-helper.js`, `scripts/build.mjs`, `scripts/verify.mjs`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `version.json`, `docs/latest.json`, `CHANGELOG.md`, `README.md`, `docs/DEV.md`, `store-assets/CWS_SUBMISSION_GUIDE.md`
  - Xóa bản Bookmarklet cũ qua `npm run sync:docs`: `docs/NhapDiem_v2026.12.25.1512_Bookmarklet.js`

---

## 2. Build Reproducibility Forensics (Nguyên nhân chính xác của Build Drift)

Trước khi khóa phiên bản, chạy `npm run build` ngay trên nguồn `v2026.12.25.1512` chưa sửa (`src/core/ums-grade-helper.js` SHA `d0b02fb8...`) bằng toolchain cục bộ (`Node v22.24.0`, `npm 10.9.9`, `zlib 1.4-02826db`, `terser@5.51.4`) cho kết quả:
- Bookmarklet `dist/`: **64.444 ký tự**, SHA-256 `9cd4f2ecd8c537c36765201c116136eaa95b3de2c9fe221a4bd39365694f7d58` (**khớp 100% với GitHub Actions CI Run #1**).
- Extension ZIP `dist/`: **58.746 bytes** (**khớp đúng từng byte kích thước với GitHub Actions CI Run #1**).

### 2.1. Nguyên nhân chính xác chênh lệch Bookmarklet (`64.724` vs `64.444` = `-280` ký tự)

Đối chiếu trực tiếp từng ký tự giữa `docs/NhapDiem_v2026.12.25.1512_Bookmarklet.js` (`64.724` chars) và `dist/NhapDiem_v2026.12.25.1512_Bookmarklet.js` (`64.444` chars):
- Số đoạn phân tách bởi `;` giống hệt nhau: **922** vs **922**.
- Số lượng toán tử/từ khóa giống hệt nhau: `=>` (243), `function` (4), `const` (287), `let` (65), `var` (6), `?.` (9), `??` (4), `===` (91), `!==` (32).
- Quét căn chỉnh từng ký tự xác nhận **100% độ lệch 280 ký tự** là chính xác **140 cặp dấu ngoặc đơn thừa `(` / `)`** (`extraOpen: 140, extraClose: 140, otherDiffs: []`) bao quanh biểu thức arrow function làm tham số gọi hàm:
  - Bản `docs/` cũ (AUD-24 local): `l=e=>new Promise((t=>setTimeout(t,e)))`, `forEach((e=>...))`
  - Bản `dist/` (CI & local `terser@5.51.4`): `l=e=>new Promise(t=>setTimeout(t,e))`, `forEach(e=>...)`
- **Kết luận gốc rễ**: `package.json` khai báo dải lỏng `"terser": "^5.31.0"` và **không có `package-lock.json`**, trong khi CI chạy `npm install`. Máy local AUD-24 sử dụng bản Terser cũ hơn trong `node_modules` cục bộ (`5.31.x`–`5.3x`), còn CI và môi trường sạch tải `terser@5.51.4` (`acorn@8.19.2`), vốn bỏ ngoặc đơn thừa quanh arrow argument. **Không có bất kỳ khác biệt nào về nguồn core hay logic nghiệp vụ.**

### 2.2. Nguyên nhân chính xác chênh lệch Extension ZIP (`58.576` vs `58.746` = `+170` bytes)

- Kiểm tra `createZip()` trong `scripts/build.mjs`: hàm đã sắp xếp tệp theo tên và cố định DOS time/date (`mtime=0`, `mdate=0`), không chèn đường dẫn tuyệt đối hay metadata thời gian thực.
- Đối chiếu 7 tệp chưa nén trong `dist/extension/`: tổng `156.656` byte với `content.js` (`131.452` byte), `background.js` (`1.460` byte), `manifest.json` (`860` byte) và 4 PNG icon.
- **Kết luận gốc rễ**: `createZip()` gọi `zlib.deflateRawSync(data, { level: 9 })`, phụ thuộc trực tiếp vào thư viện C `zlib` đi kèm phiên bản Node (`process.versions.zlib`). Node `v22.24.0` và Node `26` trên CI dùng nhánh `zlib 1.4-02826db` (zlib-ng/Chromium deflate), tạo luồng nén RFC 1951 ở `level: 9` khác **170 bytes** so với bản Node dùng `zlib 1.3.x` truyền thống trên máy local AUD-24 dù dữ liệu đầu vào giống nhau hoàn toàn.

---

## 3. Dependency & Runtime Pinning

| Thành phần | Trước AUD-25 | Sau AUD-25 | Xác minh |
| --- | --- | --- | --- |
| Nguồn phiên bản Node | Không có (`ci.yml` / `release.yml` ghi cứng `"26"`) | `.node-version` = `22.24.0` | Đã kiểm thử trực tiếp trên `Node v22.24.0` (`zlib 1.4-02826db`) |
| `package.json` (`terser`) | `"^5.31.0"` (dải lỏng) | `"5.51.4"` (khóa cứng) | Không nâng cấp ngoài phạm vi |
| `package.json` (`express`) | `"^5.3.0"` (dải lỏng) | `"5.3.0"` (khóa cứng) | Khớp đúng bản đang dùng |
| `package-lock.json` | Chưa tồn tại | Có (lockfile v3, 77 gói) | SHA-256 `1db562b4ee864380f67736f6c0998281329abb13d08200abe8bb573617db9f61` |
| Cài đặt trên CI & Release | `npm install` | `npm ci` + kiểm tra bất biến lockfile | `LOCK_BEFORE === LOCK_AFTER` sau `npm ci` |
| `npm ls --depth=0` | — | `express@5.3.0`, `terser@5.51.4` | Cây phụ thuộc Terser: `@jridgewell/source-map@0.3.11`, `acorn@8.19.2`, `commander@2.20.3`, `source-map-support@0.5.21` |
| `npm audit` | Không chạy được (`ENOLOCK`) | **found 0 vulnerabilities** | 0 lỗ hổng ở mọi mức độ |

---

## 4. Artifact Single Source of Truth (`dist/` ↔ `docs/`)

- **`dist/` là nguồn build duy nhất**; **`docs/` là bản công bố GitHub Pages**, tuyệt đối không chỉnh sửa tay.
- **Lệnh đồng bộ tường minh**: Bổ sung cờ `--sync-docs` trong `scripts/build.mjs` và script `npm run sync:docs` (`node scripts/build.mjs --sync-docs --sync-latest`), đồng thời cập nhật `npm run release` gọi `--sync-docs --sync-latest && npm run verify`. Khi chạy `--sync-docs`, script tự sao chép `dist/NhapDiem_<file_tag>_Bookmarklet.js` sang `docs/` và dọn mọi tệp `docs/NhapDiem_v*_Bookmarklet.js` của phiên bản cũ.
- **Bảo vệ build thông thường (`npm run build`)**: Không chạm vào `docs/latest.json` và không chạm vào `docs/NhapDiem_*_Bookmarklet.js` (được kiểm tra tự động trong cả `tests/p21-remediation.test.mjs`, `tests/p25-remediation.test.mjs`, và `.github/workflows/ci.yml`).
- **Kiểm định tự động trong `scripts/verify.mjs`**:
  - So sánh **byte-for-byte** (`Buffer.compare === 0`) và **SHA-256** giữa `dist/` và `docs/` Bookmarklet.
  - Xác nhận tên tệp khớp `version.json`, không tồn tại tệp Bookmarklet phiên bản cũ trong `docs/`.
  - Xác nhận `docs/latest.json` khớp 100% `version`, `version_name`, `file_tag`, `artifacts.extension_zip`, `artifacts.bookmarklet_js` với `version.json`.
  - CI sẽ **FAIL ngay lập tức** nếu `docs/` lệch dù chỉ 1 byte so với `dist/`.

---

## 5. Bookmarklet Metrics & SHA-256 (`v2026.12.25.1616`)

| Thuộc tính | Giá trị xác minh thực tế |
| --- | --- |
| Tệp `dist/` | `dist/NhapDiem_v2026.12.25.1616_Bookmarklet.js` |
| Tệp `docs/` | `docs/NhapDiem_v2026.12.25.1616_Bookmarklet.js` |
| Kích thước | **64.526 ký tự = 64.526 bytes** |
| Headroom dưới trần 65.536 | **1.010 ký tự** |
| Ràng buộc định dạng | Tiền tố `javascript:`, 1 dòng duy nhất, `0` chuỗi `%XX`, `100%` printable ASCII (`\x20-\x7E`), phân tích cú pháp `new vm.Script(...)` PASS |
| SHA-256 (`dist/`) | `1bf8cbd11a5ec74a5e02fe3be60a7f6629ed0df3fb655df9313f656340392755` |
| SHA-256 (`docs/`) | `1bf8cbd11a5ec74a5e02fe3be60a7f6629ed0df3fb655df9313f656340392755` (**Byte-for-byte PASS**) |

---

## 6. Extension ZIP Metrics, Integrity & SHA-256 (`v2026.12.25.1616`)

| Thuộc tính | Giá trị xác minh thực tế |
| --- | --- |
| Tệp ZIP | `dist/TdyTools-UMS-Grade-Helper-v2026.12.25.1616.zip` |
| Kích thước | **58.752 bytes** (tổng chưa nén `156.738` bytes, 7 tệp) |
| SHA-256 | `dc8fc89db3e7bc7758ce02590b5777e7a1b78b39667def958f6dd23113a1cfc9` |
| `unzip -t` | **OK** (`No errors detected in compressed data`) |
| Kiểm tra nhị phân trong `verify.mjs` | Tự phân tích EOCD, Central Directory, Local File Headers, đối chiếu CRC32 & giải nén `zlib.inflateRawSync` khớp byte-for-byte với `dist/extension/*` |
| Mốc thời gian DOS cố định | `1980-01-01 00:00:00` (`mtime=0x0000`, `mdate=0x0021`, hợp lệ chuẩn PKWARE APPNOTE.TXT) |
| Danh sách tệp đóng gói (7 tệp) | `background.js` (`631`/`1460`, CRC `964440bc`), `content.js` (`34107`/`131534`, CRC `68fdbed5`), `icons/icon128.png` (`14833`/`14897`, CRC `e8248924`), `icons/icon16.png` (`983`/`978`, CRC `217eee70`), `icons/icon32.png` (`2605`/`2600`, CRC `656e392d`), `icons/icon48.png` (`4414`/`4409`, CRC `ce16e0a8`), `manifest.json` (`423`/`860`, CRC `27c489f1`) |
| Bảo mật Manifest V3 | `manifest_version: 3`, `permissions: ["activeTab", "scripting"]`, `host_permissions: undefined`, không chứa `preview/`, `tests/`, `docs/` |

---

## 7. Deterministic Build #1 vs Build #2

Thực hiện 2 lần build sạch liên tiếp (`npm run build`, cách nhau 1 giây) trên cùng toolchain đã khóa (`Node v22.24.0`, `npm 10.9.9`, `zlib 1.4-02826db`, `terser@5.51.4`):

| Artifact | Build #1 SHA-256 | Build #2 SHA-256 | Kết quả |
| --- | --- | --- | --- |
| Bookmarklet (`64.526` chars) | `1bf8cbd11a5ec74a5e02fe3be60a7f6629ed0df3fb655df9313f656340392755` | `1bf8cbd11a5ec74a5e02fe3be60a7f6629ed0df3fb655df9313f656340392755` | **100% IDENTICAL** |
| Extension ZIP (`58.752` bytes) | `dc8fc89db3e7bc7758ce02590b5777e7a1b78b39667def958f6dd23113a1cfc9` | `dc8fc89db3e7bc7758ce02590b5777e7a1b78b39667def958f6dd23113a1cfc9` | **100% IDENTICAL** |
| `docs/latest.json` | `b5b1fd48e469dee504645f69194e0c429b58f7fe2ec0c27fbdf75e6c963bad7d` | `b5b1fd48e469dee504645f69194e0c429b58f7fe2ec0c27fbdf75e6c963bad7d` | **UNCHANGED** |

- **Phạm vi tuyên bố tái lập (trung thực kỹ thuật)**:
  - **Tái lập trên cùng toolchain (`.node-version` `22.24.0` + `package-lock.json` `terser@5.51.4`)**: **ĐÃ CHỨNG MINH PASS** cho cả Bookmarklet và Extension ZIP.
  - **Tái lập chéo giữa các OS/phiên bản `zlib` khác nhau**: **KHÔNG TUYÊN BỐ** cho tệp ZIP vì `zlib.deflateRawSync(..., { level: 9 })` phụ thuộc implementation `zlib` của bản build Node; việc khóa cùng phiên bản Node qua `.node-version` là biện pháp đảm bảo khớp giữa local và GitHub Actions Linux runner.

---

## 8. Residual CSS Fixes

Đã khắc phục triệt để 2 khai báo shorthand CSS không hợp lệ còn sót trong `src/core/ums-grade-helper.js` (SHA-256 mới: `7d523b4a208d3be88f0579b883e07eab4de10af974f9e871f8cb07cf1c027e48`):
1. **Dòng 1241 (`CourseList` — tiêu đề nhóm môn học `titleEl`)**:
   - Trước: `"font:700 13px/1.3 inherit;color:#0f172a"` (bị trình duyệt loại bỏ hoàn toàn thuộc tính `font`, rơi về chữ thường `400`).
   - Sau: `"font-weight:700;font-size:13px;line-height:1.3;font-family:inherit;color:#0f172a"`.
2. **Dòng 2125 (`MiddleCourseMarkInput` — tiêu đề `mapTitle` `"Ghép cột điểm"`)**:
   - Trước: `"font:700 13px/1.3 inherit;color:#0f172a"`.
   - Sau: `"font-weight:700;font-size:13px;line-height:1.3;font-family:inherit;color:#0f172a"`.

- **Xác minh trình duyệt thực (Preview Studio, Chromium headless `1280×800`, 0 lỗi console)**:
  - `"1. Giải phẫu học đại cương (YCS101)"`: `fontWeight: "700"`, `fontSize: "13px"`, `lineHeight: "16.9px"`, `color: "rgb(15, 23, 42)"`.
  - `"Ghép cột điểm"`: `fontWeight: "700"`, `fontSize: "13px"`, `lineHeight: "16.9px"`, `color: "rgb(15, 23, 42)"`.
- **Kiểm tra hồi quy tĩnh**: Bổ sung regex chống tái xuất hiện `font\s*:\s*[^;"']+\binherit\b` trong cả `scripts/verify.mjs` và `tests/p25-remediation.test.mjs`.

---

## 9. Carry-forward Risk Register (XLSX Parser & LocalStorage Scope)

### 9.1. Trạng thái `parseXlsxBuffer()` (`src/core/ums-grade-helper.js:669–814`) — Chuyển sang Roadmap AUD-26

Không viết lại parser trong AUD-25. Hiện tại parser đã có `MAX_XLSX_BYTES = 15 MB`, `MAX_XML_BYTES = 20 MB`, `MAX_XLSX_COLS = 500`, `cdCount <= 4096`. **6 rủi ro tồn đọng cần đóng ở AUD-26**:

| ID | Hạng mục kiểm tra | Trạng thái hiện tại trong `parseXlsxBuffer()` | Mức độ | Roadmap |
| --- | --- | --- | :---: | --- |
| `XLSX-01` | Giới hạn tối đa 5.000 dòng | **Chưa triển khai** — duyệt toàn bộ `xmlRows` không chặn số dòng (`L777–809`) | **P2** | AUD-26 |
| `XLSX-02` | Giới hạn tối đa 100.000 ô | **Chưa triển khai** — chưa có bộ đếm tổng số `<c>` toàn bảng tính (`L782–805`) | **P2** | AUD-26 |
| `XLSX-03` | Đọc `xl/workbook.xml` + `_rels/workbook.xml.rels` xác định worksheet đúng | **Chưa triển khai** — đọc cứng `xl/worksheets/sheet1.xml` hoặc `sheet\d+.xml` đầu tiên (`L704, L746–748`) | **P2** | AUD-26 |
| `XLSX-04` | Phát hiện cell lỗi công thức `t="e"` (`#REF!`, `#DIV/0!`, `#VALUE!`, `#N/A`) | **Chưa triển khai** — rơi vào nhánh `val = rawV` (`L799–801`), không đánh dấu lỗi ngữ cảnh công thức | **P1** | AUD-26 |
| `XLSX-05` | Phát hiện ô có `<f>` nhưng thiếu `<v>` (công thức chưa có giá trị cache) | **Chưa triển khai** — trả về `""` âm thầm (`L792–793`), dễ bị hiểu nhầm là ô cố ý để trống | **P1** | AUD-26 |
| `XLSX-06` | Không làm tròn số quá sớm bằng `toFixed(2)` khi parse cell | **Chưa triển khai** — vẫn gọi `num.toFixed(2)` ngay tại tầng parser (`L796–798`) cho mọi số thập phân `>= 3` chữ số hoặc dạng `e` | **P2** | AUD-26 |

> **Khẳng định trung thực**: `parseXlsxBuffer()` **chưa** được harden hoàn toàn ở 6 điểm trên; toàn bộ 6 mục được giữ mở trong risk register chuyển sang AUD-26.

### 9.2. Phạm vi `localStorage` (`lsLoad()` / `lsSave()`) — Phân tách v1 vs v2.0

- **Lõi v1 hiện hành (Bookmarklet & Extension v1 trong `src/core/ums-grade-helper.js:51–68, 952, 1672, 1728`)**: Vẫn sử dụng `localStorage` với khóa `LS_KEY = "tdy_ums_hs_history_v1"` để lưu lịch sử tổ hợp hệ số QTHT theo mã môn học (không lưu MSSV hay điểm sinh viên). Không xóa tính năng này trong AUD-25 để giữ tương thích ngược cho người dùng v1.
- **Kiến trúc Extension v2.0 Read-Only (`docs/architecture/EXTENSION-V2-READONLY.md`)**: Là thiết kế mục tiêu tách biệt hoàn toàn với v1, vận hành **100% in-memory** (không dùng `localStorage` hay `chrome.storage`).
- **Khẳng định trung thực**: Không tuyên bố toàn bộ codebase hiện tại là 100% in-memory chừng nào lõi v1 vẫn giữ `tdy_ums_hs_history_v1`.

---

## 10. Unit Tests vs E2E Coverage

- **Bộ kiểm thử tự động (`npm test` → `node --test`)**: **5 tệp / 24 test cases — 24 pass, 0 fail, 0 skip**:
  - `preview/preview-logic.test.mjs` (9 pass)
  - `tests/p0-remediation.test.mjs` (5 pass)
  - `tests/p05-remediation.test.mjs` (3 pass)
  - `tests/p21-remediation.test.mjs` (4 pass)
  - `tests/p25-remediation.test.mjs` (3 pass — CSS fix, Pinning, Reproducibility & SSOT + ZIP integrity)
- **Phân định trung thực**: Toàn bộ 24 test cases là **Node.js unit/regression tests** chạy bằng `node:vm`, mock DOM/fetch và kiểm tra tệp build — **không phải** browser E2E test trên UMS thật. Ngoài ra đã chạy 1 lượt kiểm tra trình duyệt headless Chromium trên **Preview Studio cục bộ** (`http://localhost:3000/preview/`) xác nhận 2 tiêu đề CSS mới và 0 lỗi console. **Chưa có bất kỳ kiểm chứng POST thật nào lên UMS production.**

---

## 11. CI Workflow Hardening & Local Verification

- **`.github/workflows/ci.yml`** đã nâng cấp toàn diện:
  1. `actions/setup-node@v6` với `node-version-file: ".node-version"` (`22.24.0`).
  2. `npm ci` kèm kiểm tra bất biến SHA-256 của `package-lock.json`.
  3. `npm test` (24/24 unit & regression tests).
  4. Build #1 (`npm run build`) + kiểm tra `docs/latest.json` không bị sửa + `npm run verify` (bao gồm đối chiếu byte-for-byte `docs/` vs `dist/` và tự giải nén kiểm tra ZIP).
  5. Build #2 (`npm run build`) + khẳng định SHA-256 Bookmarklet #1 === #2 và SHA-256 ZIP #1 === #2.
  6. Upload CI build artifacts (`retention-days: 14`), giữ `permissions: contents: read`, không tạo tag/release/deploy.
- **`.github/workflows/release.yml`** đã đồng bộ dùng `node-version-file: ".node-version"`, `npm ci` và chạy `npm test` trước khi đóng gói.
- **Trạng thái chạy thực tế**: Toàn bộ các bước của pipeline CI đã chạy và **PASS cục bộ** trên đúng `Node v22.24.0`; lần chạy trên GitHub Actions runner (`ubuntu-latest`) sẽ thực thi tự động ngay sau khi người dùng review và push commit AUD-25 lên `main`.

---

## 12. Release Gate Matrix

| Gate | Trạng thái | Bằng chứng / Ghi chú |
| --- | :---: | --- |
| **Dependency Pinning** | **PASS** | `.node-version` (`22.24.0`), `package.json` khóa cứng (`terser@5.51.4`, `express@5.3.0`), `package-lock.json` bất biến sau `npm ci`, `npm audit` 0 lỗ hổng. |
| **Reproducible Bookmarklet** | **PASS** | Build #1 === Build #2: `64.526` chars, SHA-256 `1bf8cbd11a5ec74a5e02fe3be60a7f6629ed0df3fb655df9313f656340392755` (trên toolchain đã khóa). |
| **Reproducible ZIP** | **PASS** | Build #1 === Build #2: `58.752` bytes, SHA-256 `dc8fc89db3e7bc7758ce02590b5777e7a1b78b39667def958f6dd23113a1cfc9`, mốc DOS `1980-01-01 00:00`, `unzip -t` OK (trên toolchain đã khóa). |
| **`docs/` vs `dist/`** | **Byte-for-byte PASS** | `Buffer.compare === 0`, SHA-256 trùng khớp `1bf8cbd1...392755`, 0 tệp Bookmarklet cũ trong `docs/`, `docs/latest.json` khớp `version.json`. |
| **CSS Residual Fix** | **PASS** | Sửa đủ 2 vị trí (`L1241`, `L2125`), 0 `font:... inherit` còn sót, xác minh computed style `700 / 13px / 16.9px` trên Preview Studio. |
| **XLSX Risk Register** | **Đã ghi nhận đầy đủ** | Ghi nhận đủ 6/6 hạng mục (`XLSX-01`..`XLSX-06`) kèm phân loại P1/P2 cho roadmap AUD-26; không tuyên bố parser đã harden xong. |
| **Unit Tests** | **PASS** | `npm test`: **24 pass / 0 fail / 0 skip** (5 tệp Node unit/regression tests). |
| **Static Verify** | **PASS** | `npm run verify`: **4/4 nhóm kiểm định PASS** (bao gồm giải nén ZIP thực, đối chiếu `docs/` vs `dist/`, bảo mật CWS & 0 rò rỉ dữ liệu). |
| **GitHub CI** | **PASS (GitHub Actions CI Run #2 PASS)** | GitHub Actions CI Run #2 (`51765283491`) trên commit `3e811cc29112900573dfb9cef0de064df600e75f` đã **SUCCESS** (xem Mục 13 bên dưới). |
| **P0-04 Global AJAX Hooks** | **NOT VERIFIED** | Chưa có bằng chứng mới từ main-world `window.$` / `ums.teacher.js` / `ums.message.js`. |
| **P0-04 Live Request** | **NOT VERIFIED** | Chưa có mẫu Live Network của POST lưu thật trên UMS production. |
| **CourseList Write** | **NO-GO** | Giữ nguyên `NO-GO` do `P0-04` chưa khép kín. |
| **MiddleCourseMarkInput Write** | **NO-GO** | Giữ nguyên `NO-GO` do `P0-04` chưa khép kín. |
| **Bookmarklet LTS** | **NO-GO** | Giữ nguyên `NO-GO` do `P0-04` chưa khép kín. |
| **Extension v2.0 Write Adapter** | **NO-GO** | Giữ nguyên `NO-GO` (không nằm trong phạm vi AUD-25 và bị chặn bởi `P0-04`). |

---

**Kết luận cuối cùng**: **AUD-25 COMPLETE / COMMIT-READY** — Sẵn sàng để người dùng kiểm tra diff và thực hiện `git commit` / `git push` lên `main` (chưa tạo tag hay GitHub Release).

---

## 13. Post-AUD-25 Verification Addendum (Thực tế sau Commit/Push)

Bổ sung ghi nhận kết quả xác minh thực tế trên GitHub Actions sau khi AUD-25 được commit và push lên `main` (giữ nguyên toàn bộ lịch sử Mục 1–12 ở trên):

- **Branch & Commit**: `main` @ `3e811cc29112900573dfb9cef0de064df600e75f`
- **GitHub Actions CI Run #2**: ID `51765283491` — **SUCCESS**
- **Runtime thực thi trên CI**: Node `22.24.0`, npm `10.9.9`
- **`npm ci`**: **PASS** — `package-lock.json` SHA-256 bất biến sau khi cài đặt sạch
- **`npm audit`**: **0 vulnerabilities**
- **`npm test`**: **24/24 PASS** (0 fail, 0 skip)
- **`npm run verify`**: **PASS** (đối chiếu `docs/` vs `dist/` byte-for-byte & kiểm tra nhị phân ZIP đạt)
- **Deterministic Build #1 vs Build #2 trên CI**: SHA-256 trùng khớp 100% giữa hai lần build và trùng khớp tuyệt đối với bản build cục bộ AUD-25:
  - **Bookmarklet**: `64.526` ký tự — SHA-256 `1bf8cbd11a5ec74a5e02fe3be60a7f6629ed0df3fb655df9313f656340392755`
  - **Extension ZIP**: `58.752` bytes — SHA-256 `dc8fc89db3e7bc7758ce02590b5777e7a1b78b39667def958f6dd23113a1cfc9`
- **CI Artifact ID**: `17839987854`
- **Các gate UMS chưa xác minh giữ nguyên**: `P0-04 Global AJAX Hooks` (`NOT VERIFIED`), `P0-04 Live Request` (`NOT VERIFIED`), `CourseList Write` (`NO-GO`), `MiddleCourseMarkInput Write` (`NO-GO`), `Bookmarklet LTS` (`NO-GO`), `Extension v2.0 Write Adapter` (`NO-GO`).

