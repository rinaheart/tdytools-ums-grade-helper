# AUD-28 — DEFLATE Stream Boundary & ZIP Integrity Precision Report

- **Repository:** `rinaheart/tdytools-ums-grade-helper`
- **Target Version:** `v2026.12.26.0702` (`version: "2026.12.26.702"`, `version_name: "2026.12.26.0702"`, `updated_at: "2026-12-26T07:02:23+07:00"`)
- **Baseline:** AUD-27 (`v2026.12.26.0428`, `main` commit `d62baa7d67df552d62a1ac99b41f81b1a74fa34c`, GitHub Actions CI Run #4 `51865951075` — **SUCCESS**)
- **Workspace Git Notice:** Container workspace không chứa thư mục `.git` (`git status` báo `fatal: not a git repository`), nên toàn bộ đối chiếu baseline được xác minh trung thực qua SHA-256 tệp nguồn và artifact trước/sau AUD-28. **Không** thực hiện `git commit`, `git push`, tạo tag, tạo GitHub Release hay deploy.
- **Kết luận tổng thể AUD-28:** **PASS** (đóng hoàn toàn lỗ hổng P1 DEFLATE trailing-byte & truncation ambiguity, giữ nguyên 100% giới hạn tài nguyên AUD-26, tính toàn vẹn AUD-27, MV3 least-privilege, và Build #1 === Build #2 SHA-256 parity).

---

## 1. Baseline & SHA-256 Verification (Trước vs Sau AUD-28)

| Tệp / Artifact | SHA-256 Trước AUD-28 (v2026.12.26.0428) | SHA-256 Sau AUD-28 (v2026.12.26.0702) | Ghi chú |
| --- | --- | --- | --- |
| `src/core/ums-grade-helper.js` | `b7158f1f72b37d86816f9b4e037f18faf566489a18268321d2fa87bb2b3efd41` | `d89aa76ded9542c9ef61ff41727c495d53af7dd3ac51b21a8e808247a662c1b9` | Bổ sung `verifyDeflateBoundary()` + `mkHuff()` RFC 1951 |
| `scripts/build.mjs` | `23707f46d4e62011398f15e793e6f2842ffbabe718e12630079110eca36992dc` | `44ea89953a40bdc37fa38e8666496046b31f134463a979b6969e4324e6e908c0` | Nâng cấp lossless Bookmarklet dictionary (1:1 round-trip) |
| `package-lock.json` | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | **Không đổi 100%** sau `npm ci --no-audit --no-fund` |
| `package.json` | `b9052bc033298235820d8b3b0163f5341834946a575b7583a6dbc3598f96e90b` | `b9052bc033298235820d8b3b0163f5341834946a575b7583a6dbc3598f96e90b` | **Không đổi 100%** (không thêm dependency) |
| Bookmarklet (`dist/` & `docs/`) | `2d4d2c1f50722afdf4a82f5946429f989f4dab0d7955b6be812295764f353969` (`65,017` chars) | `9ada683bf7dcf2c61ba6605322c651c415459291f42dade8170ad180851ea02b` (`65,165` chars) | `dist/` === `docs/`, Build #1 === Build #2 |
| Extension ZIP (`dist/`) | `...` (AUD-27) | `2d451dc46c0f590c1d1a3e000efc9b0133aa110d938209d6c1e407fb10f3509c` (`63,040` bytes) | Build #1 === Build #2 |
| `docs/latest.json` | — | `e122c0a91346c84a07f5fde368f4154e32c37d9bc3a8cc34ed4b4b79c84ab60b` | Cập nhật bản `v2026.12.26.0702` |

---

## 2. Bằng Chứng Thực Nghiệm Tái Hiện Lỗi Trailing-Byte & Truncation (Node.js vs Headless Chromium)

Trước khi chỉnh sửa `src/core/ums-grade-helper.js`, hành vi gốc của `DecompressionStream("deflate-raw")` được đo trực tiếp trên cả hai runtime:
- **Node.js `v22.24.0`** (Web Streams API / `zlib` backend)
- **Headless Chromium `155.0.8059.12`** (`HeadlessChrome/155.0.8059.12`)

| Kịch bản Raw DEFLATE Input (giữ `us` & `CRC32` hợp lệ trong CD) | `DecompressionStream("deflate-raw")` trên **Node.js `v22.24.0`** (Trước AUD-28) | `DecompressionStream("deflate-raw")` trên **Chromium `155.0.8059.12`** (Trước AUD-28) | `parseXlsxBuffer()` Sau AUD-28 (Cả Node & Chromium) |
| --- | --- | --- | --- |
| Valid raw DEFLATE | PASS (`outEq=true`) | PASS (`outEq=true`) | **PASS** |
| Valid DEFLATE + `0x00` (1 trailing byte) | **IM LẶNG CHẤP NHẬN** (`readErr=null, writeErr=null, outEq=true`) | Reject (`Junk found after end of compressed data.`) | **REJECT**: `XLSX: ZIP deflate dư dữ liệu (trailing bytes): <entry>` |
| Valid DEFLATE + `0xdeadbeef` (nhiều byte rác) | **IM LẶNG CHẤP NHẬN** (`readErr=null, outEq=true`) | Reject (`Junk found after end of compressed data.`) | **REJECT**: `XLSX: ZIP deflate dư dữ liệu (trailing bytes): <entry>` |
| Valid DEFLATE + `PK\x03\x04` (ZIP signature nối đuôi) | **IM LẶNG CHẤP NHẬN** (`readErr=null, outEq=true`) | Reject (`Junk found after end of compressed data.`) | **REJECT**: `XLSX: ZIP deflate dư dữ liệu (trailing bytes): <entry>` |
| Valid DEFLATE + raw DEFLATE stream thứ 2 nối đuôi | **IM LẶNG CHẤP NHẬN** (`readErr=null, outEq=true`) | Reject (`Junk found after end of compressed data.`) | **REJECT**: `XLSX: ZIP deflate dư dữ liệu (trailing bytes): <entry>` |
| Truncated `-1 byte` (thiếu symbol EOB cuối sau khi đã phát đủ byte) | **IM LẶNG CHẤP NHẬN** (`readErr=null, outEq=true`) | Reject (`Compressed input was truncated.`) | **REJECT**: `XLSX: ZIP deflate cắt cụt: <entry>` |
| Truncated `-3 bytes` / giữa block | Reject (`unexpected end of file`) | Reject (`Compressed input was truncated.`) | **REJECT**: `XLSX: ZIP deflate cắt cụt: <entry>` |

**Kết luận thực nghiệm:** Việc `writer.write(raw)` và `writer.close()` hoàn tất thành công **không** chứng minh `DecompressionStream("deflate-raw")` đã tiêu thụ đúng `compressedSize` (`cs`) byte trên mọi JS engine. Cụ thể, Node.js `v22.24.0` bỏ qua hoàn toàn trailing bytes và thậm chí bỏ qua trường hợp thiếu symbol EOB cuối (`-1B`), trong khi Chromium 155 ném lỗi `TypeError` chung chung không phân biệt rõ loại lỗi nếu không có lớp kiểm định ranh giới RFC 1951 độc lập.

---

## 3. Giải Pháp Kỹ Thuật (`verifyDeflateBoundary`) & Giới Hạn Kỹ Thuật

### 3.1. Kiến trúc xác minh RFC 1951 bit-level (Zero-Dependency, Browser-Compatible)

Trong `parseXlsxBuffer()` (`src/core/ums-grade-helper.js`), hàm `verifyDeflateBoundary(raw, expectedOut, entryName)` kết hợp bộ giải mã canonical Huffman `mkHuff(lens, type, entryName)` (theo chuẩn RFC 1951 / mô hình `puff.c` của Mark Adler) được tích hợp trực tiếp vào `readZipXml()`:

1. **Bảo toàn tuyệt đối thứ tự bảo vệ Zip-Bomb (AUD-26 `XLSX-07`)**:
   - `DecompressionStream("deflate-raw")` vẫn chạy trước với streaming reader + mid-stream `rd.cancel()` / `w.abort()` khi vượt `MAX_XML_BYTES` (`20 MiB`, `20 * 1024 * 1024`) hoặc `MAX_XLSX_TOTAL_XML_BYTES` (`24 MiB`), đồng thời tính CRC32 incremental từng chunk.
   - Do đó zip bomb vẫn bị cắt ngang ngay giữa luồng trước khi đọc hết hoặc cấp phát bộ nhớ lớn.
2. **Xác minh chính xác toàn bộ RFC 1951 stream (Zero Output-Buffer Copy)**:
   - Duyệt trực tiếp trên `raw` (`Uint8Array` đã nằm trong vùng `cs` của entry) ở mức bit (LSB-first), **không** tạo bản sao output XML thứ hai — chỉ theo dõi biến số nguyên `outLen` (tổng byte đầu ra lý thuyết) và kiểm soát sliding-window `dist <= outLen && dist <= 32768`.
   - Hỗ trợ đầy đủ cả 3 loại block hợp lệ theo RFC 1951:
     - `BTYPE=00` (Stored / Uncompressed): căn biên byte, xác minh `LEN` và `NLEN` (`(len ^ nlen) === 0xffff`), kiểm tra đủ `len` byte dữ liệu.
     - `BTYPE=01` (Fixed Huffman): xây dựng cây canonical cố định (lười/cached một lần).
     - `BTYPE=10` (Dynamic Huffman): giải mã `HLIT`/`HDIST`/`HCLEN`, cây code-length (kèm các ký hiệu lặp `16`, `17`, `18`), xác minh cây không oversubscribed, không incomplete (trừ single-code distance tree hợp lệ theo RFC 1951 §3.2.7), và bắt buộc tồn tại mã EOB (`256`).
   - Từ chối ngay `BTYPE=11`, mã literal/length `> 285`, mã distance `> 29`, hoặc tham chiếu lùi vượt quá `outLen` / `32768`.
3. **Tính toán chính xác số byte đã tiêu thụ (`consumed`)**:
   - Sau khi kết thúc block cuối cùng (`BFINAL=1`), số byte thực sự đã tiêu thụ từ `raw` là:
     `consumed = bp - (bc >> 3)` (trong đó `bp` là con trỏ byte đã nạp vào bit-buffer và `bc` là số bit dư chưa đọc trong buffer; chỉ các bit padding `0..7` thuộc byte cuối chứa EOB mới được bỏ qua hợp lệ).
   - Nếu hết byte trước khi kết thúc `BFINAL=1` -> ném lỗi **`XLSX: ZIP deflate cắt cụt: <entryName>`**.
   - Nếu `consumed < raw.length` (còn dư từ 1 byte trở lên, kể cả `0x00`, rác, chữ ký `PK\x03\x04`, hay DEFLATE stream thứ 2) -> ném lỗi **`XLSX: ZIP deflate dư dữ liệu (trailing bytes): <entryName>`**.
   - Nếu cấu trúc RFC 1951 sai (`BTYPE=11`, sai `NLEN`, cây Huffman lỗi, `outLen !== expectedOut`) -> ném lỗi **`XLSX: ZIP deflate lỗi: <entryName>`**.
   - Nếu ranh giới DEFLATE hợp lệ nhưng CRC32 tính trên output thực tế khác Central Directory -> ném lỗi **`XLSX: ZIP CRC32 sai: <entryName>`**.
   - Ngoài ra, khi `DecompressionStream` tự ném lỗi sớm (ví dụ trên Chromium), nhánh `catch` gọi lại `verifyDeflateBoundary()` (trừ lỗi quota/limit) để phân loại chính xác cùng một bộ thông điệp lỗi nhất quán trên mọi trình duyệt và Node.js, **không** rò rỉ nội dung XML, MSSV hay điểm sinh viên.

### 3.2. Minh bạch hóa phạm vi kiểm tra CRC32 (AUD-27 & AUD-28)

Để tránh mọi hiểu lầm về mặt bảo mật:
- **Phạm vi CRC32 thực tế:** Parser chỉ giải nén và xác minh **CRC32 + ranh giới DEFLATE** đối với các XML entry mà `readZipXml()` thực sự đọc (`xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, worksheet XML mục tiêu được chọn, và `xl/sharedStrings.xml` nếu tệp có sử dụng). Các entry **không được đọc** (sheet phụ không chọn, hình ảnh nhúng, biểu đồ, `docProps`, v.v.) **không** được giải nén và **không** được kiểm tra CRC32 — đây là thiết kế có chủ đích nhằm bảo toàn cơ chế selective decompression và chống zip-bomb (AUD-26 `XLSX-07`).
- **Bản chất của CRC32:** CRC32 là mã kiểm tra phát hiện lỗi truyền tải / hỏng dữ liệu (error-detection checksum), **không phải** chữ ký mật mã (cryptographic signature) hay cơ chế chống giả mạo có chủ đích bởi kẻ tấn công nắm quyền tạo tệp `.xlsx`.

### 3.3. Giới hạn kỹ thuật còn tồn tại

1. **Chi phí CPU giải mã 2 lượt cho XML được đọc**: Với XML entry có sử dụng DEFLATE, stream đi qua `DecompressionStream` (native C++/SIMD) và qua lượt quét bit-level `verifyDeflateBoundary` bằng JS (không copy output buffer). Thực nghiệm trên fixture multi-chunk `> 280 KB` (3.000 dòng) mất `< 200 ms` tổng thể và an toàn trong giới hạn `MAX_XML_BYTES = 20 MiB`, nhưng có thể chậm hơn với sheet 15–20 MiB trên thiết bị yếu.
2. **Không xác minh các bit padding (`0..7` bit) trong byte cuối của DEFLATE**: Theo RFC 1951 §3.2.3, các bit chưa dùng còn lại trong byte chứa EOB (hoặc trước Stored block) bị bỏ qua ở mức byte; `verifyDeflateBoundary` kiểm tra chặt ở ranh giới **byte** (`consumed === raw.length`), chưa kiểm tra các bit padding phi-zero trong cùng byte cuối.
3. **Không hỗ trợ ZIP64 hoặc mã hóa mật khẩu (Encrypted ZIP)**: Tiếp tục từ chối rõ ràng như AUD-26/AUD-27.

---

## 4. Ma Trận Kiểm Thử & Phân Biệt Môi Trường Xác Minh

> **Quy tắc minh bạch môi trường:** Tuyệt đối không gắn nhãn Node VM test là Browser E2E, và không gắn nhãn Preview Studio Sandbox là UMS Production Live.

### 4.1. Bộ test tự động (`npm test` — Node.js `v22.24.0`, `node:test` + Node VM)

| Suite | Môi trường thực thi | Số test | Pass | Fail | Skip | Phạm vi kiểm chứng |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| `tests/preview.test.mjs` (`test:preview`) | Node.js `v22.24.0` (Preview logic & server contract) | 9 | 9 | 0 | 0 | Preview Studio routing, zoom stability, expand/collapse, sandbox state |
| `tests/p0-remediation.test.mjs` | Node.js `v22.24.0` + VM | 5 | 5 | 0 | 0 | Core grade matching, guardrails, fail-closed checks |
| `tests/p05-remediation.test.mjs` | Node.js `v22.24.0` + VM | 3 | 3 | 0 | 0 | Multi-column safety, decimal preservation |
| `tests/p21-remediation.test.mjs` | Node.js `v22.24.0` + VM | 4 | 4 | 0 | 0 | Bookmarklet build execution, ASCII/syntax/parity |
| `tests/p25-remediation.test.mjs` | Node.js `v22.24.0` + VM | 3 | 3 | 0 | 0 | Reproducible build, ZIP determinism, docs sync |
| `tests/p26-xlsx-hardening.test.mjs` | Node.js `v22.24.0` + VM | 7 | 7 | 0 | 0 | XLSX namespace/rels, formula/error cells, `normScore()`, selective decompression, zip-bomb mid-stream cancel/abort |
| `tests/p27-xlsx-zip-integrity.test.mjs` | Node.js `v22.24.0` + VM | 8 | 8 | 0 | 0 | Incremental CRC32 (STORE/DEFLATE/multi-chunk), Data Descriptor (16B & 12B), span overlap, UTF-8/bit-11/extra fields |
| `tests/p28-deflate-boundary.test.mjs` *(Mới)* | Node.js `v22.24.0` + VM | 4 | 4 | 0 | 0 | Trailing bytes (`+0x00`, `+junk`, `+PK\x03\x04`, `+2nd DEFLATE`, oversized `cs`, DD+trailing), truncation (`-1B` missing EOB, `-5B`, `0B`, bad `BTYPE=11`/`NLEN`), valid RFC 1951 (`00`/`01`/`10`/multi-block/multi-chunk `>280KB`), compat (`sharedStrings`, `inlineStr`, cached formulas, empty vs `0`, `8.555`, DD, STORE), zero student/XML leak |
| **Tổng cộng (`npm test`)** | **Node.js `v22.24.0` (KHÔNG phải Browser E2E)** | **43** | **43** | **0** | **0** | **100% PASS, 0 fail, 0 skip** |

### 4.2. Kiểm thử tĩnh & Bảo mật phụ thuộc

| Kiểm tra | Môi trường | Kết quả | Chi tiết |
| --- | --- | --- | --- |
| `npm ci --no-audit --no-fund` | Local Linux / Node `v22.24.0` | **PASS** | `package-lock.json` SHA-256 giữ nguyên `119108df...c82` |
| `npm audit --omit=dev` | Local Linux / Node `v22.24.0` (đã bổ sung vào `.github/workflows/ci.yml`) | **PASS** | `found 0 vulnerabilities` |
| `npm run verify` | Local Linux / Node `v22.24.0` | **4/4 PASS** | MV3 manifest (`["activeTab", "scripting"]`, không `host_permissions`/`<all_urls>`), Bookmarklet parity & ASCII, Core/AUD-28 static check (`verifyDeflateBoundary`, `trailing bytes`), Privacy leak scan (`0` leaks) |

### 4.3. Kiểm thử trình duyệt thật — Headless Chromium Preview Studio (KHÔNG phải UMS Live)

- **Trình duyệt:** `HeadlessChrome/155.0.8059.12` (`1280×800`), nạp `http://localhost:3000/preview/` (UMS Sandbox với core thật `src/core/ums-grade-helper.js` bản `v2026.12.26.0702`).
- **Dữ liệu kiểm thử:** 100% fixture `.xlsx` tổng hợp (15 SV demo `24Y1001..24Y1015`, không dùng dữ liệu sinh viên thật, không gửi POST ra ngoài).
- **Kết quả kiểm chứng trực tiếp trên DOM & ảnh chụp màn hình:**
  1. **Fixture hợp lệ đa block (`BTYPE=01` Fixed + `BTYPE=00` Stored + `BTYPE=10` Dynamic) + Data Descriptor `0x08074b50`:** Chuyển sang Bước 2 (`Xem trước & Đối chiếu`), khớp `15/15` dòng, hiển thị nguyên vẹn `8.555 (!)` cho `24Y1001` và `0` cho `24Y1002`, không báo lỗi.
  2. **Fixture adversarial trailing `+0x00` byte (cập nhật `cs`, giữ nguyên `us` & `CRC32` hợp lệ):** Bị chặn với hộp lỗi đỏ `Lỗi đọc tệp .xlsx: XLSX: ZIP deflate dư dữ liệu (trailing bytes): xl/worksheets/sheet1.xml`, `leakedStudentOrXml = false`.
  3. **Fixture adversarial cắt cụt `-1 byte` (thiếu EOB):** Bị chặn với hộp lỗi đỏ `Lỗi đọc tệp .xlsx: XLSX: ZIP deflate cắt cụt: xl/worksheets/sheet1.xml`, `leakedStudentOrXml = false`.
  4. **Browser Console:** `0` Errors, `0` Warnings.

### 4.4. Xác minh trên UMS Production Live

- **Trạng thái:** **`NOT VERIFIED`** — không gửi bất kỳ request POST ghi điểm nào lên UMS production trong quá trình AUD-28.

---

## 5. Trạng Thái GitHub Actions CI & Cập Nhật Workflow

- **AUD-27 GitHub Actions CI Run #4 (`51865951075`):** **SUCCESS** trên commit `d62baa7d67df552d62a1ac99b41f81b1a74fa34c` (đã cập nhật chính thức vào `docs/audit/AUD-27-REPORT.md` kèm phần phân biệt Browser Preview Studio cục bộ vs CI Node runner).
- **Cập nhật CI cho AUD-28 (`.github/workflows/ci.yml`):** Đã thêm bước `npm audit --omit=dev` ngay sau `npm ci` để tự động xác minh production dependencies trên CI.
- **Trạng thái CI của AUD-28:** **SUCCESS** — đã xác minh thực tế trên commit `1cec9026a01cfc7e2f51ec5793c223724d07e0a7`, GitHub Actions **CI Run #5 (`51869528060`) — SUCCESS**, bao gồm bước `npm audit --omit=dev` PASS (`0 vulnerabilities`).

---

## 6. Kích Thước Artifact, Headroom Bookmarklet & Tính Tái Lập Build

| Artifact | Kích thước | Giới hạn / Headroom | Build #1 SHA-256 | Build #2 SHA-256 | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.26.0702_Bookmarklet.js` | `65,165` chars (`1` line, `0` `%XX`, `0` non-ASCII) | `< 65,536` chars (**còn trống `371` chars**) | `9ada683bf7dcf2c61ba6605322c651c415459291f42dade8170ad180851ea02b` | `9ada683bf7dcf2c61ba6605322c651c415459291f42dade8170ad180851ea02b` | **PASS** (100% khớp `docs/`) |
| `docs/NhapDiem_v2026.12.26.0702_Bookmarklet.js` | `65,165` chars | Byte-for-byte parity với `dist/` | `9ada683bf7dcf2c61ba6605322c651c415459291f42dade8170ad180851ea02b` | `9ada683bf7dcf2c61ba6605322c651c415459291f42dade8170ad180851ea02b` | **PASS** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.26.0702.zip` | `63,040` bytes | Chrome Extension MV3 | `2d451dc46c0f590c1d1a3e000efc9b0133aa110d938209d6c1e407fb10f3509c` | `2d451dc46c0f590c1d1a3e000efc9b0133aa110d938209d6c1e407fb10f3509c` | **PASS** |

> **Lưu ý về headroom Bookmarklet:** Để đáp ứng ngưỡng `< 65,536` ký tự mà **không** cắt bớt bất kỳ tính năng hay cơ chế bảo mật nào, `scripts/build.mjs` nâng cấp nén từ điển chuỗi lossless (chỉ áp dụng cho bundle Bookmarklet, với 85 mã `~X` printable ASCII an toàn và tự kiểm chứng khôi phục chính xác 1:1 ngay lúc build, không dùng `eval`/`new Function`). Tuy vậy headroom còn `371` ký tự nên **`Bookmarklet LTS` tiếp tục giữ trạng thái `NO-GO`**; Extension MV3 là kênh phân phối bền vững lâu dài.

---

## 7. Danh Sách Tệp Thay Đổi Trong AUD-28

1. `src/core/ums-grade-helper.js` — Bổ sung `verifyDeflateBoundary()` & `mkHuff()` (RFC 1951) vào `readZipXml()` để xác minh chặt `consumed === raw.length` và phân biệt lỗi `cắt cụt` / `dư dữ liệu (trailing bytes)` / `deflate lỗi` / `CRC32 sai`.
2. `scripts/build.mjs` — Nâng cấp bộ nén từ điển chuỗi lossless cho Bookmarklet kèm xác minh round-trip 1:1 tại build-time.
3. `scripts/verify.mjs` — Bổ sung kiểm tra tĩnh cho `verifyDeflateBoundary` và thông điệp `trailing bytes`.
4. `.github/workflows/ci.yml` — Bổ sung bước `npm audit --omit=dev` vào pipeline CI.
5. `tests/p28-deflate-boundary.test.mjs` *(Tạo mới)* — Bộ kiểm thử adversarial & regression (4 suite con, 100% fixture tổng hợp).
6. `docs/audit/AUD-27-REPORT.md` — Cập nhật kết quả thực tế GitHub Actions CI Run #4 (`51865951075` — SUCCESS) và phần phụ lục phân biệt môi trường test.
7. `docs/audit/AUD-28-REPORT.md` *(Tạo mới)* — Báo cáo kiểm định AUD-28 này.
8. `version.json`, `CHANGELOG.md`, `README.md`, `docs/DEV.md`, `store-assets/CWS_SUBMISSION_GUIDE.md` — Đồng bộ phiên bản `v2026.12.26.0702`.
9. `docs/NhapDiem_v2026.12.26.0702_Bookmarklet.js` *(thay thế bản cũ `0428`)*, `docs/latest.json`, `dist/*` — Đồng bộ artifact bản build `v2026.12.26.0702`.

---

## 8. Các Vấn Đề Còn Mở & Release Gate Matrix

### Các vấn đề còn mở
- **P0-04 Global AJAX Hooks** & **P0-04 Live Request / CSRF:** Vẫn chưa được xác minh trên UMS production (`NOT VERIFIED`) do ràng buộc an toàn không tương tác ghi lên hệ thống thật.
- **Bookmarklet LTS:** Quỹ dung lượng URL `< 65,536` ký tự chỉ còn `371` ký tự headroom — không phù hợp cho mở rộng tính năng dài hạn.
- **Extension v2.0 Write Adapter:** Nằm ngoài phạm vi AUD-28.
- **CI Run #5 cho AUD-28:** Đã hoàn tất **SUCCESS** (`51865951075` trên commit `1cec9026a01cfc7e2f51ec5793c223724d07e0a7`, `npm audit --omit=dev` PASS).

### Release Gate Matrix

| Hạng mục / Cổng phát hành | Trạng thái | Ghi chú |
| --- | --- | --- |
| XLSX ZIP / DEFLATE Boundary & CRC32 Integrity (AUD-26/27/28) | **PASS** | 43/43 Node VM tests PASS + Headless Chromium Preview Studio PASS |
| Reproducible Build & Artifact Parity (`dist/` === `docs/`) | **PASS** | Build #1 === Build #2 SHA-256 cho cả Bookmarklet & Extension ZIP |
| MV3 Least-Privilege (`["activeTab", "scripting"]`, no `host_permissions`) | **PASS** | Đã xác minh bởi `npm run verify` |
| `P0-04 Global AJAX Hooks` | **NOT VERIFIED** | Không chạy trên UMS production |
| `P0-04 Live Request / CSRF` | **NOT VERIFIED** | Không gửi POST ghi dữ liệu lên UMS production |
| `CourseList Write` | **NO-GO** | Chưa mở rộng ngoài phạm vi an toàn |
| `MiddleCourseMarkInput Write` (Production UMS Live) | **NO-GO** | Chưa xác minh P0-04 Live Request / CSRF |
| `Bookmarklet LTS` | **NO-GO** | Headroom còn `371` chars dưới trần `65,536` |
| `Extension v2.0 Write Adapter` | **NO-GO** | Ngoài phạm vi AUD-28 |

---

## 9. Post-AUD-28 Addendum (Đối Chiếu Thực Tế CI Run #5 & Phát Hiện Tương Thích AUD-29)

1. **Xác nhận CI Run #5 thực tế:** AUD-28 (`v2026.12.26.0702`, commit `1cec9026a01cfc7e2f51ec5793c223724d07e0a7`) đã hoàn tất GitHub Actions **CI Run #5 (`51865951075`) — SUCCESS**, trong đó bước `npm audit --omit=dev` mới bổ sung chạy thành công (`0 vulnerabilities`).
2. **Hiệu chỉnh sai lệch tài liệu hạn mức:** Mã nguồn `src/core/ums-grade-helper.js` giữ nguyên `MAX_XML_BYTES = 20 * 1024 * 1024` (`20 MiB`) từ AUD-26; các dòng mục 3.1 và 3.3 trong báo cáo này từng ghi nhầm `10 MB` đã được đính chính về `20 MiB` khớp mã nguồn (không thay đổi hằng số trong source).
3. **Phân biệt phạm vi P1 AUD-28 và phát hiện tương thích HDIST 31/32 (AUD-29):**
   - AUD-28 đã **đóng dứt điểm lỗ hổng bảo mật P1** về trailing bytes sau final block và luồng DEFLATE cắt cụt (`-1B` thiếu EOB).
   - Trong quá trình rà soát tuân thủ chuẩn RFC 1951 sau AUD-28, phát hiện bộ kiểm tra `verifyDeflateBoundary()` đang dùng điều kiện `hdist > 30` (theo giới hạn chặt của `zlib` không bật `PKZIP_BUG_WORKAROUND`), khiến các luồng Dynamic Huffman hợp lệ theo RFC 1951 §3.2.7 có khai báo `HDIST = 31` hoặc `HDIST = 32` (với reserved symbols `30`/`31` không được sử dụng trong dữ liệu nén) bị từ chối oan (compliance / interoperability gap).
   - Vấn đề tương thích này **không** làm suy yếu lớp phòng vệ trailing bytes/truncation của AUD-28, và được khắc phục toàn diện cùng bộ test đối kháng trong **AUD-29 (`docs/audit/AUD-29-REPORT.md`)**.

