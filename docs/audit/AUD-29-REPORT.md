# AUD-29 — RFC 1951 Dynamic Huffman Compliance & Edge-Case Validation Report

- **Repository:** `rinaheart/tdytools-ums-grade-helper`
- **Target Version:** `v2026.12.26.0736` (`version: "2026.12.26.736"`, `version_name: "2026.12.26.0736"`, `updated_at: "2026-12-26T07:36:21+07:00"`)
- **Baseline:** AUD-28 (`v2026.12.26.0702`, `main` commit `1cec9026a01cfc7e2f51ec5793c223724d07e0a7`, GitHub Actions CI Run #5 `51869528060` — **SUCCESS**)
- **Workspace Git Notice:** Container workspace không chứa thư mục `.git` (`git status` trả `fatal: not a git repository`), nên toàn bộ đối chiếu baseline được xác minh trực tiếp qua SHA-256 tệp nguồn & artifact trước/sau AUD-29. **Không** thực hiện `git commit`, `git push`, tạo tag, tạo GitHub Release hay deploy.
- **Kết luận tổng thể AUD-29:** **PASS** — hoàn thiện tuân thủ chuẩn **RFC 1951 §3.2.5 & §3.2.7** cho toàn miền `HDIST = 1..32`, giữ nghiêm kiểm tra từ chối reserved distance symbols `30`–`31` khi thực sự xuất hiện trong compressed data, từ chối đầy đủ các trường hợp cây Huffman dị dạng, giữ nguyên 100% hạn mức tài nguyên AUD-26, toàn vẹn ZIP AUD-27/28, MV3 least-privilege, Bookmarklet `< 65,536` chars và Build #1 === Build #2 SHA-256 parity.

---

## 1. Baseline & SHA-256 Verification (Trước vs Sau AUD-29)

| Tệp / Artifact | SHA-256 Trước AUD-29 (`v2026.12.26.0702`) | SHA-256 Sau AUD-29 (`v2026.12.26.0736`) | Ghi chú |
| --- | --- | --- | --- |
| `src/core/ums-grade-helper.js` | `d89aa76ded9542c9ef61ff41727c495d53af7dd3ac51b21a8e808247a662c1b9` | `45b3b84d6b22cb1bd51feb1f6b5797895a66c94b906a0ad6be4eecb9d2bfeba7` | Sửa `HDIST = 1..32` + streaming 32 KiB RFC 1951 fallback khi `DecompressionStream` (`zlib`) từ chối `HDIST = 31/32` |
| `scripts/build.mjs` | `44ea89953a40bdc37fa38e8666496046b31f134463a979b6969e4324e6e908c0` | `c5c29a2d4012258fda27c6388522a66d254c697929989ad9aeda9b662eac4dfa` | Mở rộng lossless Bookmarklet dictionary (`~X` & `^X`, 174 khe, round-trip 1:1) + sửa tokenizer bỏ qua regex literal |
| `package.json` | `b9052bc033298235820d8b3b0163f5341834946a575b7583a6dbc3598f96e90b` | `b9052bc033298235820d8b3b0163f5341834946a575b7583a6dbc3598f96e90b` | **Không đổi 100%** (0 dependency mới) |
| `package-lock.json` | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | **Không đổi 100%** sau `npm ci --no-audit --no-fund` |
| Bookmarklet (`dist/` === `docs/`) | `9ada683bf7dcf2c61ba6605322c651c415459291f42dade8170ad180851ea02b` (`65,165` chars) | `0b7ec926a822c070ce5c88315889f91dff702ed4ae24e415e3b8c406a68ef076` (`65,046` chars) | Build #1 === Build #2 === `docs/` (headroom **`490` chars**) |
| Extension ZIP (`dist/`) | `2d451dc46c0f590c1d1a3e000efc9b0133aa110d938209d6c1e407fb10f3509c` (`63,040` bytes) | `4a181cdc02772b4399ced4b72d1639867512416138f1896915dfe4b855f50bdf` (`63,423` bytes) | Build #1 === Build #2 |
| `docs/latest.json` | `e122c0a91346c84a07f5fde368f4154e32c37d9bc3a8cc34ed4b4b79c84ab60b` | `c040b6d3394714861b6b847bed9d1adfca0f39cd3cfcda10711bb63ac4c4e368` | Đồng bộ bản `v2026.12.26.0736` |

---

## 2. Nguyên Nhân Gốc Rễ & Phân Tích Chuẩn RFC 1951

### 2.1. Hai tầng nguyên nhân làm từ chối oan `HDIST = 31` và `HDIST = 32`
1. **Tầng 1 — Kiểm tra header trong `verifyDeflateBoundary()` (AUD-28):**
   - Mã nguồn trước AUD-29 kiểm tra `if (hlit > 286 || hdist > 30) bad();` với `hdist = take(5) + 1`.
   - Điều kiện `hdist > 30` loại bỏ ngay các block Dynamic Huffman khai báo `HDIST = 31` hoặc `HDIST = 32` trước khi xét xem reserved distance symbols `30`–`31` có thực sự xuất hiện trong dữ liệu nén hay không.
2. **Tầng 2 — Hành vi thực nghiệm của `zlib` bên dưới `DecompressionStream("deflate-raw")` trên cả Node.js `v22.24.0` và Chromium `155.0.8059.12`:**
   - Kiểm chứng thực nghiệm cho thấy cả **`node:zlib` (`inflateRawSync`)**, **Node.js `v22.24.0` `DecompressionStream("deflate-raw")`**, lẫn **Headless Chromium `155.0.8059.12` `DecompressionStream("deflate-raw")`** đều dùng `zlib` biên dịch **không bật `PKZIP_BUG_WORKAROUND`** (`inflate.c`: `if (state->nlen > 286 || state->ndist > 30)`), nên bản thân `DecompressionStream` ném lỗi `"too many length or distance symbols"` đối với mọi luồng `HDIST = 31` hoặc `HDIST = 32`!
   - Vì vậy, nếu chỉ đổi một con số `hdist > 30` thành `hdist > 32` trong `verifyDeflateBoundary()`, `parseXlsxBuffer()` vẫn sẽ thất bại trên cả Node và Chromium khi `DecompressionStream` ném lỗi trước.

### 2.2. Đối chiếu chuẩn RFC 1951 (§3.2.5 & §3.2.7)
- **RFC 1951 §3.2.7 (Header Dynamic Huffman):**
  - `HLIT` (5 bit): `# of Literal/Length codes - 257` -> miền hợp lệ **`257–286`** (`HLIT = 287/288` bị từ chối).
  - `HDIST` (5 bit): `# of Distance codes - 1` -> miền hợp lệ **`1–32`** (cho phép khai báo tới 32 độ dài mã distance, kể cả `0` hoặc `> 0` cho các mã `30`–`31`).
  - `HCLEN` (4 bit): `# of Code Length codes - 4` -> miền hợp lệ **`4–19`**.
  - Các mã lặp `16`, `17`, `18` được phép vượt ranh giới từ `HLIT` sang `HDIST`, nhưng không được vượt quá tổng `HLIT + HDIST` và mã `16` không được xuất hiện khi chưa có độ dài mã liền trước (`idx === 0`).
  - Cây khoảng cách có đúng 1 mã hợp lệ được mã hóa bằng độ dài `1` (còn 1 mã không dùng, bị từ chối nếu xuất hiện trong dữ liệu nén); cây khoảng cách toàn độ dài `0` hợp lệ trong block chỉ chứa literal (bị từ chối nếu gặp mã độ dài `257..285`).
- **RFC 1951 §3.2.5 (Reserved Symbols):**
  - Literal/length codes `286`–`287` và distance codes `30`–`31` là **reserved** và **không bao giờ được xuất hiện trong compressed data**.
  - Tuy nhiên, việc **khai báo độ dài mã** của distance symbol `30`–`31` trong bảng Dynamic Huffman (`HDIST = 31` hoặc `32`, với độ dài `0` hoặc `> 0` để hoàn chỉnh cây canonical) là hợp lệ theo §3.2.7 miễn là `30`–`31` không bao giờ được giải mã ra trong luồng dữ liệu nén.

### 2.3. Kiến trúc khắc phục trong `src/core/ums-grade-helper.js`
1. **Giữ nguyên 100% đường chạy nhanh native cho `HDIST <= 30`:** `DecompressionStream("deflate-raw")` vẫn giải nén streaming với mid-stream `rd.cancel()` / `w.abort()`, CRC32 gia tăng, rồi `verifyDeflateBoundary(raw, us, entryName)` xác minh biên byte `consumed === raw.length` không copy bộ đệm đầu ra.
2. **Sửa điều kiện `HDIST` & giữ chặt `ds > 29`:** Đổi `if (hlit > 286 || hdist > 30) bad();` -> `if (hlit > 286 || hdist > 32) bad();`, đánh dấu `if (hdist > 30) extDist = true;`, đồng thời giữ nguyên `if (ds > 29) bad();` khi thực sự giải mã ra distance symbol `30` hoặc `31` (ở cả Dynamic lẫn Fixed block) và `if (s > 285) bad();` cho literal/length `286`–`287`.
3. **Streaming 32 KiB Ring-Buffer Fallback có điều kiện (`extDist === true`):**
   - Chỉ khi `DecompressionStream("deflate-raw")` ném lỗi (không phải lỗi quota `Q_ERR`), nhánh `catch` hồi phục `totalXmlBytes = startTotal` và gọi `verifyDeflateBoundary(raw, us, entryName, true)`.
   - Nếu luồng thực sự hỏng / cắt cụt / dư byte / dùng symbol `30`–`31` / cây Huffman sai -> ném chính xác loại lỗi tương ứng (`ZIP deflate cắt cụt`, `ZIP deflate dư dữ liệu (trailing bytes)`, `ZIP deflate lỗi`) với **0** rò rỉ dữ liệu sinh viên/XML.
   - Nếu và chỉ nếu luồng hợp lệ 100% theo RFC 1951 **và** có `extDist === true` (`HDIST = 31` hoặc `32`): giải nén qua vòng đệm trượt `32,768` byte, kiểm tra hạn mức mid-stream (`MAX_XML_BYTES = 20 MiB`, `MAX_XLSX_TOTAL_XML_BYTES = 24 MiB`), tính CRC32 gia tăng từng khối 32 KiB, kiểm tra `consumed === raw.length`, `outLen === us`, và `fb.crc === crc` trước khi trả XML.

---

## 3. Ma Trận Fixture, Đối Chiếu Chéo `node:zlib` & Kết Quả Kiểm Thử

### 3.1. Đối chiếu chéo độc lập với `node:zlib.inflateRawSync` (`tests/p29-rfc1951-compliance.test.mjs`)

| Nhóm / Fixture (100% tổng hợp, 0 dữ liệu SV thật) | Chuẩn RFC 1951 | `node:zlib.inflateRawSync` | `parseXlsxBuffer()` (AUD-29) | Giải thích sai khác (nếu có) |
| --- | --- | --- | --- | --- |
| Valid `HDIST = 30` (có LZ77 match) | **Hợp lệ** | **PASS** (khớp byte-for-byte) | **PASS** (khớp tuyệt đối) | Đồng nhất |
| Valid `HDIST = 31` (`sym 30` len = `0`) | **Hợp lệ** (§3.2.7) | **REJECT** (`too many length or distance symbols`) | **PASS** (khớp XML gốc) | `zlib` mặc định chặn `ndist > 30` (không bật `PKZIP_BUG_WORKAROUND`); parser tuân thủ RFC 1951 |
| Valid `HDIST = 32` (`sym 30, 31` len = `0`) | **Hợp lệ** (§3.2.7) | **REJECT** (`too many length or distance symbols`) | **PASS** (khớp XML gốc) | Tương tự trên |
| Valid `HDIST = 31` (`sym 30` len > `0`, không dùng) | **Hợp lệ** (§3.2.5/7) | **REJECT** (`too many length or distance symbols`) | **PASS** (khớp XML gốc) | Reserved chỉ cấm xuất hiện trong compressed data |
| Valid `HDIST = 32` (`sym 30, 31` len > `0`, không dùng) | **Hợp lệ** (§3.2.5/7) | **REJECT** (`too many length or distance symbols`) | **PASS** (khớp XML gốc) | Tương tự trên |
| Valid distance tree 1 symbol len = `1` (`HDIST = 1`) | **Hợp lệ** (§3.2.7) | **PASS** (khớp byte-for-byte) | **PASS** (khớp XML gốc) | Đồng nhất |
| Valid distance tree 1 symbol len = `1` (`HDIST = 31`) | **Hợp lệ** (§3.2.7) | **REJECT** (`ndist > 30`) | **PASS** (khớp XML gốc) | Parser tuân thủ RFC 1951 |
| Valid empty distance tree `[0]` literal-only (`HDIST = 1`) | **Hợp lệ** (§3.2.7) | **PASS** (khớp byte-for-byte) | **PASS** (khớp XML gốc) | Đồng nhất |
| Valid empty distance tree all-`0` literal-only (`HDIST = 32`) | **Hợp lệ** (§3.2.7) | **REJECT** (`ndist > 30`) | **PASS** (khớp XML gốc) | Parser tuân thủ RFC 1951 |
| Valid repeat `16` vượt biên `HLIT -> HDIST` | **Hợp lệ** (§3.2.7) | **PASS** (khớp byte-for-byte) | **PASS** (khớp XML gốc) | Đồng nhất |
| Valid multi-block `Stored + Dynamic(HDIST=32)` `> 40 KiB` (cuộn vòng đệm 32 KiB) | **Hợp lệ** | **REJECT** (`ndist > 30`) | **PASS** (451 hàng, `8.555` & `0` nguyên vẹn) | Xác minh vòng đệm 32 KiB + CRC32 + quota trên dữ liệu lớn |
| `HDIST = 32` + trailing `0x00` / `-1B` trunc / bad CRC32 / `>20 MiB` zip bomb | **Không hợp lệ** | **REJECT** | **REJECT** đúng từng lớp lỗi riêng biệt | Bảo toàn 100% lớp phòng vệ AUD-26/27/28 |
| Invalid Dynamic `HDIST = 31/32` phát ra `ds = 30` hoặc `ds = 31` sau len `257` | **Không hợp lệ** (§3.2.5) | **REJECT** | **REJECT** (`ZIP deflate lỗi`, 0 leak) | Không nhầm sang CRC32/trailing/truncation |
| Invalid Fixed (`BTYPE=01`) phát ra `ds = 30` hoặc `ds = 31` sau len `257` | **Không hợp lệ** (§3.2.5) | **REJECT** | **REJECT** (`ZIP deflate lỗi`, 0 leak) | Đồng nhất |
| Invalid Huffman malformed (19 ca: oversubscribed/incomplete CL/lit/dist, unused bit `1` của 1-code dist, empty dist có match, repeat `16` tại `idx=0`, repeat `16/17/18` tràn `HLIT+HDIST`, thiếu EOB `256`, `HLIT=287/288`, Fixed `lit=286/287`) | **Không hợp lệ** | **REJECT** (19/19) | **REJECT** (19/19, `ZIP deflate lỗi`, 0 leak) | Đồng nhất 100% với chuẩn RFC 1951 & `zlib` |

### 3.2. Tổng hợp kết quả kiểm thử tự động (`npm test` — Node.js `v22.24.0`, Node VM — KHÔNG phải Browser E2E)

| Suite | Môi trường | Số test | Pass | Fail | Skip |
| --- | --- | ---: | ---: | ---: | ---: |
| `tests/preview.test.mjs` (`test:preview`) | Node.js `v22.24.0` | 9 | 9 | 0 | 0 |
| `tests/p0-remediation.test.mjs` | Node.js `v22.24.0` + VM | 5 | 5 | 0 | 0 |
| `tests/p05-remediation.test.mjs` | Node.js `v22.24.0` + VM | 3 | 3 | 0 | 0 |
| `tests/p21-remediation.test.mjs` | Node.js `v22.24.0` + VM | 4 | 4 | 0 | 0 |
| `tests/p25-remediation.test.mjs` | Node.js `v22.24.0` + VM | 3 | 3 | 0 | 0 |
| `tests/p26-xlsx-hardening.test.mjs` | Node.js `v22.24.0` + VM | 7 | 7 | 0 | 0 |
| `tests/p27-xlsx-zip-integrity.test.mjs` | Node.js `v22.24.0` + VM | 8 | 8 | 0 | 0 |
| `tests/p28-deflate-boundary.test.mjs` | Node.js `v22.24.0` + VM | 4 | 4 | 0 | 0 |
| `tests/p29-rfc1951-compliance.test.mjs` *(Mới)* | Node.js `v22.24.0` + VM + `node:zlib` | 5 | 5 | 0 | 0 |
| **Tổng `npm test`** | **Node.js `v22.24.0` (KHÔNG phải Browser E2E)** | **48** | **48** | **0** | **0** |

### 3.3. Kiểm thử trình duyệt thật — Headless Chromium Preview Studio (KHÔNG phải UMS Live)
- **Trình duyệt:** `HeadlessChrome/155.0.8059.12` (`1280×800`), nạp `http://localhost:3000/preview/` (UMS Sandbox chạy core thật `v2026.12.26.0736`).
- **Kết quả nạp 4 fixture `.xlsx` tổng hợp (15 SV demo `24Y1001..24Y1015`, 0 dữ liệu thật, 0 POST ra ngoài):**
  1. `aud29_hdist30.xlsx` (`HDIST = 30`): **PASS** (`15/15` SV khớp, `8.555` và `0` nguyên vẹn).
  2. `aud29_hdist31_zero.xlsx` (`HDIST = 31`, `sym 30` len = `0`): **PASS** (`15/15` SV khớp — vượt qua giới hạn `ndist > 30` của `DecompressionStream` Chromium 155).
  3. `aud29_hdist32_nonzero_unused.xlsx` (`HDIST = 32`, `sym 30, 31` len > `0`, không dùng): **PASS** (`15/15` SV khớp, hiển thị `8.0 → 8.555 (!)` và `7.5 → 0`).
  4. `aud29_hdist32_emit31.xlsx` (`HDIST = 32` phát ra reserved symbol `31`): **REJECT** với hộp lỗi đỏ `Lỗi đọc tệp .xlsx: XLSX: ZIP deflate lỗi: xl/worksheets/sheet1.xml`, `misclassified = false`, `leakedData = false`.
- **Browser Console:** `0` Errors, `0` Warnings.

### 3.4. UMS Production Live
- **Trạng thái:** **`NOT VERIFIED`** (không gửi bất kỳ request POST ghi dữ liệu nào lên UMS production).

---

## 4. Kiểm Tra Bất Biến AUD-26/27/28 & Trạng Thái CI

- **Các hằng số & bất biến giữ nguyên 100%:** `MAX_XLSX_BYTES = 15 MiB`, `MAX_XML_BYTES = 20 MiB`, `MAX_XLSX_TOTAL_XML_BYTES = 24 MiB`, `MAX_XLSX_COLS = 500`, `MAX_XLSX_ROWS = 5,000`, `MAX_XLSX_CELLS = 100,000`, native streaming decompression + mid-stream `rd.cancel()`/`w.abort()`, incremental CRC32, Data Descriptor 12/16B, ZIP span overlap protection, UTF-8 fatal/bit 11/Extra Field TLV, OOXML relationship routing, `normScore()`, empty vs `0`, `8.555`, `sharedStrings`/`inlineStr`/cached formula, và MV3 `permissions: ["activeTab", "scripting"]` (không `host_permissions` / `<all_urls>`).
- **Trạng thái CI:**
  - **AUD-28 CI Run #5 (`51869528060`):** **SUCCESS** trên commit `1cec9026a01cfc7e2f51ec5793c223724d07e0a7` (đã cập nhật đầy đủ vào `docs/audit/AUD-28-REPORT.md` cùng đính chính `MAX_XML_BYTES = 20 MiB` và mục Addendum).
  - **Kiểm tra cục bộ AUD-29:** `npm ci --no-audit --no-fund` PASS (lockfile bất biến), `npm audit --omit=dev` **0 vulnerabilities**, `npm test` **48/48 PASS**, `npm run verify` **4/4 PASS**.
  - **CI Run #6 cho AUD-29:** **SUCCESS** (`51875523784` trên commit `73da1a4a4471f68585a05d7390b7c142ef0436fc` — xem Mục 7 Addendum).

---

## 5. Kích Thước Artifact, Headroom Bookmarklet & Tính Tái Lập Build

| Artifact | Kích thước | Giới hạn / Headroom | Build #1 SHA-256 | Build #2 SHA-256 | Kết quả |
| --- | --- | --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.26.0736_Bookmarklet.js` | `65,046` chars (`1` line, `0` `%XX`, `0` non-ASCII) | `< 65,536` chars (**còn trống `490` chars**) | `0b7ec926a822c070ce5c88315889f91dff702ed4ae24e415e3b8c406a68ef076` | `0b7ec926a822c070ce5c88315889f91dff702ed4ae24e415e3b8c406a68ef076` | **PASS** (khớp `docs/`) |
| `docs/NhapDiem_v2026.12.26.0736_Bookmarklet.js` | `65,046` chars | Byte-for-byte parity với `dist/` | `0b7ec926a822c070ce5c88315889f91dff702ed4ae24e415e3b8c406a68ef076` | `0b7ec926a822c070ce5c88315889f91dff702ed4ae24e415e3b8c406a68ef076` | **PASS** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.26.0736.zip` | `63,423` bytes | Chrome Extension MV3 | `4a181cdc02772b4399ced4b72d1639867512416138f1896915dfe4b855f50bdf` | `4a181cdc02772b4399ced4b72d1639867512416138f1896915dfe4b855f50bdf` | **PASS** |

> **Ghi chú Bookmarklet constraint:** Sau khi bổ sung nhánh fallback RFC 1951 cho `HDIST = 31/32` mà không xóa bất kỳ kiểm tra bảo mật nào, bản build trung gian đạt `65,726` ký tự. Thay vì giảm bảo mật hay cắt tính năng, `scripts/build.mjs` được nâng cấp nén từ điển chuỗi lossless cho Bookmarklet từ 1 tiền tố (`~X`, 87 khe) lên 2 tiền tố an toàn (`~X` & `^X`, 174 khe, tự kiểm chứng 1:1 round-trip lúc build, 0 `eval`/`new Function`) đồng thời vá lỗi tokenizer bỏ qua regex literal (`/["']/`) — đưa Bookmarklet xuống **`65,046` ký tự** (headroom **`490` ký tự**). Dù vậy, do giới hạn URL 64 KB vẫn rất chật, **`Bookmarklet LTS` tiếp tục giữ `NO-GO`**; khuyến nghị sử dụng Extension MV3 cho dài hạn.

---

## 6. Release Gate Matrix

| Hạng mục / Cổng phát hành | Trạng thái | Ghi chú |
| --- | --- | --- |
| RFC 1951 Dynamic Huffman `HDIST = 1..32` & Edge-Case Validation (AUD-29) | **PASS** | 48/48 Node VM tests PASS + Headless Chromium Preview Studio PASS |
| AUD-26/27/28 XLSX Resource Safety, CRC32 & DEFLATE Boundary Invariants | **PASS** | Không regression, giữ nguyên toàn bộ hạn mức & nghiệp vụ |
| Reproducible Build & Artifact Parity (`dist/` === `docs/`) | **PASS** | Build #1 === Build #2 SHA-256 cho cả Bookmarklet & Extension ZIP |
| MV3 Least-Privilege (`["activeTab", "scripting"]`, no `host_permissions`) | **PASS** | Đã xác minh bởi `npm run verify` |
| `P0-04 Global AJAX Hooks` | **NOT VERIFIED** | Không chạy trên UMS production |
| `P0-04 Live Request / CSRF` | **NOT VERIFIED** | Không gửi POST ghi dữ liệu lên UMS production |
| `CourseList Write` | **NO-GO** | Ngoài phạm vi an toàn |
| `MiddleCourseMarkInput Write` (Production UMS Live) | **NO-GO** | Chưa xác minh P0-04 Live Request / CSRF |
| `Bookmarklet LTS` | **NO-GO** | Headroom còn `490` chars dưới trần `65,536` |
| `Extension v2.0 Write Adapter` | **NO-GO** | Ngoài phạm vi AUD-29 |

---

## 7. Post-AUD-29 Addendum (Đồng bộ kết quả CI Run #6 — AUD-30.5)

- **Thời điểm ghi nhận:** 2026-12-26 (trong phiên kiểm định AUD-30).
- **Nguồn xác minh:** GitHub Actions CI Run #6 trên nhánh `main` (số liệu cung cấp làm baseline AUD-30).
- **Commit:** `73da1a4a4471f68585a05d7390b7c142ef0436fc`
- **GitHub Actions Run #6:** `51875523784` — **SUCCESS**
- **Tests:** `48/48` PASS, `0` fail, `0` skip
- **`npm audit --omit=dev`:** `0 vulnerabilities`
- **Bookmarklet SHA-256 (bản AUD-29 tại commit trên):** `0b7ec926a822c070ce5c88315889f91dff702ed4ae24e415e3b8c406a68ef076`
- **Extension ZIP SHA-256:** `4a181cdc02772b4399ced4b72d1639867512416138f1896915dfe4b855f50bdf`
- **Lưu ý lịch sử:** Các số liệu Bookmarklet của AUD-29 ở Mục 1 và Mục 5 được giữ nguyên làm hồ sơ lịch sử tại commit `73da1a4a...`. Sau đó, AUD-30 thay tokenizer regex heuristic bằng Acorn AST trong `scripts/bookmarklet-compress.mjs` (chi tiết tại `docs/audit/AUD-30-REPORT.md`).
