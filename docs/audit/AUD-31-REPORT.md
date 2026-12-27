# AUD-31 — XLSX Strict UTF-8, XML & OOXML Data Integrity Audit Report

- **Repository:** `rinaheart/tdytools-ums-grade-helper`
- **Candidate Version:** `v2026.12.26.0915` (`version: "2026.12.26.915"`, `version_name: "2026.12.26.0915"`, `file_tag: "v2026.12.26.0915"`)
- **Baseline:** AUD-30 — `main` commit `4d02b87f6d66b7477b1230436a43edd9adf47973`, version `v2026.12.26.0736`, GitHub Actions CI Run #7 **`51881345620`** (**SUCCESS**), `56/56 PASS`
- **Workspace Git Notice:** Container không có thư mục `.git`; baseline được kiểm chứng qua SHA-256 trước/sau chỉnh sửa. **Không** commit, push, tạo tag, tạo GitHub Release, hay deploy.
- **Kết luận tổng thể AUD-31:** **PARTIAL** — toàn bộ hạng mục bảo mật & toàn vẹn dữ liệu XLSX (`AUD-31.1`..`31.4`, `p31` 7/7 PASS, Headless Chromium Preview Studio 12/12 PASS, Extension MV3 ZIP `64,772` bytes PASS, Build #1/#2 byte-for-byte PASS, `0` lỗ hổng `npm audit`) đều đạt; **tuy nhiên bản candidate Bookmarklet `v2026.12.26.0915` đạt `66,840` ký tự (`+1,305` ký tự vượt trần `65,535`)** do không được cắt bỏ kiểm tra bảo mật hay sửa `scripts/bookmarklet-compress.mjs`. Không đồng bộ đè `docs/NhapDiem_v2026.12.26.0736_Bookmarklet.js` (`64,719` ký tự).

---

## 1. Baseline, Phạm Vi & Bất Biến An Toàn

- **Đã xác nhận không thay đổi (byte-for-byte):**
  - `scripts/bookmarklet-compress.mjs`: `59a93f1c1394b5d89ac1e74b402693a05ca54d5c076d36b2c2299853d0c3a608`
  - `scripts/build.mjs`: `a965e75990747d2bd8476e1970baca2c67808485bea7f2ba007c3b48e582879c`
  - `scripts/verify.mjs`: `babeaa13bd6398b743775ff584c38c7bd349db20e52275a1f989e8446221f255`
  - `package.json`: `b9052bc033298235820d8b3b0163f5341834946a575b7583a6dbc3598f96e90b`
  - `package-lock.json`: `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82`
  - `docs/NhapDiem_v2026.12.26.0736_Bookmarklet.js` (bản Bookmarklet hợp lệ `< 65,536` gần nhất): `49b7a468b5467fb8cb9230bb201241c54416627c268b6d3154ff2632159b8e7c` (`64,719` chars)
  - `docs/latest.json`: `c040b6d3394714861b6b847bed9d1adfca0f39cd3cfcda10711bb63ac4c4e368`
  - Toàn bộ fixture test cũ `tests/p26`–`p30` giữ nguyên.
  - Nghiệp vụ nhập điểm (`normScore()`, ghép cột, đối chiếu MSSV, preview, payload POST UMS) và MV3 `permissions: ["activeTab", "scripting"]` giữ nguyên.
  - Không gửi POST lên UMS production; không dùng dữ liệu sinh viên thật.

---

## 2. AUD-31.1 — Strict UTF-8 Decoding

### Root Cause Trước Sửa
Trong `src/core/ums-grade-helper.js`, cả 3 decoder XML trong `parseXlsxBuffer()` đều dùng `new TextDecoder("utf-8")` mặc định non-fatal:
1. Stored ZIP entries (`mth === 0`): `decXml`
2. Native `DecompressionStream("deflate-raw")` path: `sDec`
3. RFC 1951 fallback path (`HDIST = 31/32`): `fDec`

Hệ quả: byte UTF-8 không hợp lệ có thể bị âm thầm thay bằng `U+FFFD`, và lỗi ném từ nhánh native `catch` có nguy cơ rơi nhầm sang fallback hoặc bị gán nhãn lỗi DEFLATE.

### Remediation Đã Áp Dụng
- Chuyển cả 3 đường sang **`new TextDecoder("utf-8", { fatal: true })`** thông qua helper `decU(dec, buf, nm, opt, onErr)` và hằng số `U_ERR = "XML UTF-8 lỗi: "`.
- Stored (`mth === 0`): giải mã nghiêm ngặt *trước* khi cộng `totalXmlBytes`.
- Native streaming (`DecompressionStream`): `sDec.decode(value, { stream: true })` và flush `sDec.decode()` cuối luồng; khi lỗi UTF-8 sẽ `abortStreams()` và **rethrow `U_ERR` trước khi gọi `verifyDeflateBoundary(..., true)`** (không bao giờ rơi sang fallback).
- Fallback RFC 1951 (`HDIST = 31/32`): `fDec.decode(sl, { stream: true })` theo từng lát vòng đệm 32 KiB + flush cuối luồng, hủy sạch `fParts.length = 0` khi lỗi.
- Giữ nguyên: streaming chunk-boundary decoding (đã kiểm chứng tách ký tự 3-byte `ể` và 4-byte `😀`), CRC32 gia tăng, hạn mức tài nguyên, không rò rỉ dữ liệu.

---

## 3. AUD-31.2 — XML Parser & OOXML Namespace Hardening

### Pre-parse Guard (`checkXmlSafe`) & Strict Parsing (`parseXmlStrict`)
- **`checkXmlSafe(xml, label)`** — quét O(n) 1 lượt trước khi gọi `DOMParser`:
  - Bỏ qua đúng comment `<!--...-->`, `<![CDATA[...]]>`, và processing instruction `<?...?>` (từ chối nếu không đóng).
  - Từ chối ngay `<!DOCTYPE>`, `<!ENTITY>`, `<!ATTLIST>`, `<!NOTATION>` (`XLSX: XML DTD: <entry>`).
  - Giới hạn **`MAX_XML_NODES = 500,000`**, **`MAX_XML_DEPTH = 64`**, **`MAX_XML_ATTRS = 128`** mỗi thẻ.
  - Từ chối thẻ không đóng/không cân bằng và chuỗi thuộc tính chưa đóng.
- **`parseXmlStrict(xml, label, expRoot, expNs)`**:
  - Từ chối `parsererror`.
  - Xác thực `root.localName === expRoot` và namespace thuộc tập OOXML Transitional/Strict hợp lệ (`http://schemas.openxmlformats.org/spreadsheetml/2006/main`, `http://purl.oclc.org/ooxml/spreadsheetml/main`, `http://schemas.openxmlformats.org/package/2006/relationships`).
  - **Ngoại lệ tương thích hẹp có chủ đích:** cho phép `root.namespaceURI === null` *duy nhất khi* `root.localName === expRoot` để tương thích với các fixture legacy không khai báo `xmlns` trong `tests/p26-xlsx-hardening.test.mjs` (lines 567–568, 816–823) mà không sửa fixture cũ. **Mọi** foreign/spoofed namespace (ví dụ `http://evil.example/ns`) hoặc sai root đều bị từ chối (`XML ns/root: <entry>`).
- **Chặn trùng cấu trúc:** từ chối `Relationship` trùng `Id` khớp `rid`, từ chối thiếu hoặc trùng `<sheetData>`.
- **Tra cứu an toàn namespace:** dùng `byNs(doc, ns, tag)`.

### Thực Nghiệm `DOMParser` Trên Headless Chromium Thật (`HeadlessChrome/155.0.8059.12`)

| Probe XML | `hasParserError` | Kết quả thực tế trong Chromium 155 | Hàm ý bảo mật |
| --- | --- | --- | --- |
| Internal DTD entity `<!ENTITY a "XYZ"><r>&a;</r>` | **`false`** | **`"XYZ"` (CÓ giải nén entity nội bộ!)** | Khẳng định tiền kiểm `checkXmlSafe()` chặn `<!DOCTYPE>`/`<!ENTITY>` là **bắt buộc** |
| External entity `SYSTEM "file:///etc/passwd"` | `false` | `""` (bị Chromium chặn nạp ngoài) | Vẫn bị `checkXmlSafe()` chặn cứng từ trước |
| Invalid char ref `&#x0;` | **`true`** | `xmlParseCharRef: invalid xmlChar value` | Bị `parseXmlStrict()` từ chối (`XLSX: XML lỗi:`) |
| Invalid char ref `&#xD800;` | **`true`** | `xmlParseCharRef: invalid xmlChar value` | Bị `parseXmlStrict()` từ chối (`XLSX: XML lỗi:`) |
| Valid supplementary char ref `&#x1F600;` | `false` | `"a😀b"` | Bảo toàn bình thường |

---

## 4. AUD-31.3 — OOXML `sharedStrings`, Tọa Độ Ô, Dòng & Kiểu Dữ Liệu

### Các Lỗi Thực Chất Đã Phát Hiện & Khắc Phục
1. **`sharedStrings` (`t="s"`):**
   - Trước đây: `shared[Number("")]` âm thầm biến ô `<c t="s"><v/></c>` hoặc thiếu `<v>` thành **`shared[0]`**; chỉ số âm/ngoài biên/thiếu `sharedStrings.xml` âm thầm thành `""`.
   - Sau sửa: bắt buộc `!fEl && hasSs && vEl`, chỉ số khớp `/^\d+$/` và nằm trong biên `[0, shared.length)`, đồng thời giới hạn `siEls.length <= MAX_XLSX_CELLS`.
2. **Chỉ số dòng & tọa độ ô (`parseRef`):**
   - Chỉ số `<row r="...">` bắt buộc khớp `/^[1-9]\d*$/` và **duy nhất** (chặn trùng dòng / dòng `0`).
   - Tọa độ `<c r="...">` bắt buộc hợp lệ, cột `1..500`, **khớp đúng dòng cha `<row>`**, và **không trùng cột trong cùng dòng**.
   - Kiểm tra `seenCells === totalCells` để từ chối `<c>` mồ côi nằm ngoài `<row>`.
3. **Trùng `<f>`/`<v>` & kiểu dữ liệu `t`:**
   - Từ chối ô chứa nhiều hơn một `<f>` hoặc `<v>`.
   - `inlineStr`: bắt buộc có `<is>`, không được có `<f>` hoặc `<v>`.
   - `b`: chỉ chấp nhận `1`/`0` -> `"TRUE"`/`"FALSE"` (từ chối giá trị bool lạ).
   - `d`, `str`, `n`, `""`: giữ nguyên chuỗi gốc (không làm tròn sớm `8.555`, phân biệt rõ rỗng `""` với `"0"`).
   - `e`: giữ cơ chế từ chối mã lỗi Excel AUD-26.
   - Kiểu `t` không xác định: từ chối tường minh (`type: <t>`).

---

## 5. AUD-31.4 — Hạn Mức Tài Nguyên & Tính Nhất Quán Quota

- Giữ nguyên toàn bộ hạn mức AUD-26–29 (`MAX_XLSX_BYTES = 15 MiB`, `MAX_XML_BYTES = 20 MiB`, `MAX_XLSX_TOTAL_XML_BYTES = 24 MiB`, `MAX_XLSX_ROWS = 5,000`, `MAX_XLSX_CELLS = 100,000`, `MAX_COL = 500`).
- Đọc cả `shXml` và `ssXml` *trước* khi `parseXmlStrict` để kiểm tra hạn mức tổng `24 MiB` ngay trước khi cấp phát DOM.
- Bổ sung kiểm tra `totalXmlBytes` khi lỗi UTF-8 (Stored không cộng trước khi decode thành công; Deflate/Fallback khôi phục `totalXmlBytes = startTotal` khi ném lỗi).
- Đã kiểm chứng thực nghiệm payload `500,001` phần tử `<a/>` bị chặn trước `DOMParser` (`tests/p31-xlsx-xml-integrity.test.mjs`).

---

## 6. Kết Quả Kiểm Thử Tự Động (Node.js `v22.24.0` + `node:vm`)

> **Phân biệt môi trường:** Bộ `npm test` chạy trên **Node.js `v22.24.0` + `node:vm`**, tách biệt hoàn toàn với Headless Chromium (Mục 7) và UMS Production Live (`NOT VERIFIED`).

- **`tests/p31-xlsx-xml-integrity.test.mjs`:** **`7/7 PASS`** (`543ms`)
  - Valid UTF-8 (ASCII, tiếng Việt BMP, supplementary `😀`/`🎯`) trên Stored, Deflate, `HDIST=32`.
  - Invalid UTF-8 (continuation lỗi, lead lỗi, overlong, surrogate `U+D800`, truncated) trên Stored, Deflate, `HDIST=32` + zero leak.
  - Chunk-boundary UTF-8 (`ể` 3-byte + `😀` 4-byte) trên native splitter và biên 32 KiB `HDIST=32`.
  - Transitional & Strict OOXML PASS; `<!DOCTYPE>`, `<!ENTITY>`, spoofed namespace, wrong root, trùng `<sheetData>`, trùng `Relationship Id`, depth `> 64`, attrs `> 128` REJECT.
  - 9 ca lỗi `sharedStrings` REJECT.
  - 15 ca lỗi cell ref/row/orphan/duplicate `<v>`/`<f>`/bad `inlineStr`/`bool`/unknown `t` REJECT; bảo toàn `TRUE`/`FALSE`/`2026-12-26`/`OK`/`8.555`/`0`/`""`.
  - Node-count bomb `500,001` chặn trước `DOMParser` & kiểm soát `totalXmlBytes`.
- **Toàn bộ `npm test`:** **`60/63 PASS, 3 FAIL`** (`0 skip`):
  - Toàn bộ **`p05`, `p26`, `p27`, `p28`, `p29`, `p30`, `p31`, `preview-logic`** đều **PASS**.
  - **3 FAIL có chủ đích do giữ ngưỡng `65,535` & giữ nguyên `docs/0736`:**
    1. `tests/p0-remediation.test.mjs:271` — `README.md must reference current file_tag` (`README.md` vẫn trỏ bản Bookmarklet hợp lệ `v2026.12.26.0736`).
    2. `tests/p21-remediation.test.mjs:224` — `Bookmarklet length 66840 must stay below 65,536` (`+1,305` ký tự).
    3. `tests/p25-remediation.test.mjs:122` — `Missing docs/NhapDiem_v2026.12.26.0915_Bookmarklet.js` (không ghi đè `docs/NhapDiem_v2026.12.26.0736_Bookmarklet.js`).
- **`npm run verify`:**
  - Mục 1 (Manifest V3, CWS version/limits, icons, release isolation, syntax, ZIP extraction): **PASS** (`64,772` bytes, `sha256=dbf417af2143d8ee16db503d41d2d5adc325781ebf8e594adbfddfbaaa7855c1`).
  - Mục 2 (Bookmarklet static/parity/ceiling): **FAIL** (`AssertionError: Bookmarklet length 66840 exceeds 64KB safety limit` tại `scripts/verify.mjs:140`).
- **`npm audit` (full) & `npm audit --omit=dev`:** **`found 0 vulnerabilities`**.
- **`npm ci --no-audit --no-fund`:** **PASS** (`package-lock.json` SHA-256 bất biến).

---

## 7. Kết Quả Kiểm Thử Thực Tế Trên Headless Chromium Preview Studio (`playwright-cli`)

- **Trình duyệt:** `HeadlessChrome/155.0.8059.12` (Linux x86_64) trên `http://localhost:3000/preview/sandbox.html?screen=markInput` (tải trực tiếp `src/core/ums-grade-helper.js` qua `/preview/api/core.js`).
- **Console:** `0 Errors, 0 Warnings`.

| Fixture tổng hợp (0 dữ liệu thật) | Kết quả thực tế trong UI Preview Studio | Đánh giá |
| --- | --- | --- |
| `t.xlsx` (Transitional, Stored, `8.555` / `0` / empty, tiếng Việt + `😀`) | Bước 2: `Khớp MSSV: 3/3 dòng`, `8.0 → 8.555 (!)` (`1 ô ≥2 thập phân`), `7.5 → 0`, `—`, `Lưu 1 cột (2 ô) lên UMS` | **PASS** |
| `s.xlsx` (Strict OOXML, Deflate) | Bước 2: `Khớp MSSV: 3/3 dòng`, `8.0 → 8.555 (!)`, `7.5 → 0`, `—`, `Lưu 1 cột (2 ô) lên UMS` | **PASS** |
| `h.xlsx` (Dynamic Huffman **`HDIST=32`**, UTF-8 + `😀`) | Bước 2: `Khớp MSSV: 3/3 dòng`, `8.0 → 8.555 (!)`, `7.5 → 0`, `—`, `Lưu 1 cột (2 ô) lên UMS` | **PASS** |
| `bad_utf8_stored.xlsx` (`0xC3 0x28`) | `Lỗi đọc tệp .xlsx: XLSX: XML UTF-8 lỗi: xl/worksheets/sheet1.xml` | **PASS** |
| `bad_utf8_deflate.xlsx` (`0xFF 0xFE`) | `Lỗi đọc tệp .xlsx: XLSX: XML UTF-8 lỗi: xl/worksheets/sheet1.xml` | **PASS** |
| `bad_utf8_hdist32.xlsx` (`0xED 0xA0 0x80`) | `Lỗi đọc tệp .xlsx: XLSX: XML UTF-8 lỗi: xl/worksheets/sheet1.xml` | **PASS** |
| `bad_dtd.xlsx` (`<!DOCTYPE>` + `<!ENTITY>`) | `Lỗi đọc tệp .xlsx: XLSX: XML DTD: xl/worksheets/sheet1.xml` | **PASS** |
| `bad_charref_null.xlsx` (`&#x0;`) | `Lỗi đọc tệp .xlsx: XLSX: XML lỗi: xl/worksheets/sheet1.xml` | **PASS** |
| `bad_charref_surrogate.xlsx` (`&#xD800;`) | `Lỗi đọc tệp .xlsx: XLSX: XML lỗi: xl/worksheets/sheet1.xml` | **PASS** |
| `bad_spoof_ns.xlsx` (`http://evil.example/ns`) | `Lỗi đọc tệp .xlsx: XLSX: XML ns/root: xl/worksheets/sheet1.xml` | **PASS** |
| `bad_sharedstring_empty.xlsx` (`t="s"` `<v/>`) | `Lỗi đọc tệp .xlsx: XLSX: Ô A1 sharedString` | **PASS** |
| `bad_dup_cellref.xlsx` (trùng `A1`) | `Lỗi đọc tệp .xlsx: XLSX: Ô A1 ref` | **PASS** |
| Built-in `scenario=xlsx_demo` (`preview/mock-ums.js`) | `Lỗi đọc tệp .xlsx: XLSX: Thiếu xl/workbook.xml` *(xem Mục 10 — finding ngoài phạm vi)* | **Ghi nhận** |

---

## 8. Tính Tái Lập Build & SHA-256 Artifact (`v2026.12.26.0915`)

- **Build #1 vs Build #2 (`TDY_DIST_DIR=.tmp_build2 npm run build`):** `cmp` byte-for-byte **`BUILD_PARITY: OK`** cho cả Bookmarklet và Extension ZIP.

| Tệp / Artifact | Kích thước | SHA-256 | Ghi chú |
| --- | --- | --- | --- |
| `src/core/ums-grade-helper.js` | đã cập nhật | `3bbbd45576d44bd5520a476935d8f26baf2d06c322e8284e0c789dece1b06b6b` | Chỉ sửa `parseXlsxBuffer()` |
| `version.json` | candidate | `8f0664857663a49d24341127447827aa039d04515ab98a4f29999e1cc3ee2ab1` | `v2026.12.26.0915` |
| `CHANGELOG.md` | đã cập nhật | `b23eaf2dc7b00c026e374b7a6ed4957c74a45ba74f4a546bb9b84e210da080b8` | Mục `v2026.12.26.0915` |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.26.0915.zip` | **`64,772` bytes** | `dbf417af2143d8ee16db503d41d2d5adc325781ebf8e594adbfddfbaaa7855c1` | MV3 `["activeTab","scripting"]`, **PASS** |
| `dist/NhapDiem_v2026.12.26.0915_Bookmarklet.js` | **`66,840` chars** | `0b9e9b553f0201b92bb6edd8ea10b0a00f4a6eafd53446cd294ca52d6d902aeb` | **`+1,305` chars vượt `65,535` — FAIL** |
| `docs/NhapDiem_v2026.12.26.0736_Bookmarklet.js` | `64,719` chars | `49b7a468b5467fb8cb9230bb201241c54416627c268b6d3154ff2632159b8e7c` | **Giữ nguyên** (không ghi đè) |

---

## 9. Phân Tích Trần Kích Thước Bookmarklet (`66,840 > 65,535`)

- Baseline AUD-30 (`v2026.12.26.0736`): `64,719` chars (chỉ còn **`817` chars** headroom dưới `65,535`).
- Các kiểm tra bảo mật tối thiểu không thể cắt bỏ của AUD-31 (strict UTF-8 trên 3 nhánh, pre-parse `checkXmlSafe`, namespace/root check, `sharedStrings` chặt, cell/row/orphan/type validation) làm tăng **`+2,121` chars** sau minify/nén.
- Không sửa `scripts/bookmarklet-compress.mjs`, không hạ giới hạn `65,536` trong `scripts/verify.mjs`, không bỏ bất kỳ kiểm tra bảo mật nào.
- Do đó: **`Bookmarklet Size Gate = FAIL`** (`Bookmarklet LTS = NO-GO`), trong khi **Chrome Extension MV3 ZIP (`64,772` bytes)** không chịu trần 64 KB và vượt toàn bộ kiểm định MV3.

---

## 10. Files Changed & Follow-up Findings

- **Chỉnh sửa:** `src/core/ums-grade-helper.js` (`parseXlsxBuffer()`), `version.json`, `CHANGELOG.md`, `docs/audit/AUD-30-REPORT.md` (bỏ `PENDING PUSH` + thêm Mục 11 Addendum CI Run #7 `51881345620`).
- **Tạo mới:** `tests/p31-xlsx-xml-integrity.test.mjs`, `docs/audit/AUD-31-REPORT.md`.
- **Phát hiện tồn dư (ngoài phạm vi AUD-31, nên xử lý đợt sau):**
  1. `preview/mock-ums.js` (`createDemoXlsxFile()`) tạo file `.xlsx` demo tối giản thiếu `xl/workbook.xml` & `xl/_rels/workbook.xml.rels`, nên kịch bản `scenario=xlsx_demo` trong Preview Studio bị parser cứng từ chối đúng quy tắc (`XLSX: Thiếu xl/workbook.xml`).
  2. Bookmarklet không còn headroom để chứa thêm các lớp phòng thủ bảo mật OOXML/ZIP; hướng phát hành chính thức nên ưu tiên **Chrome Extension MV3** (giữ Bookmarklet ở nhánh `v2026.12.26.0736` hoặc tách tính năng).
  3. Ngoại lệ `root.namespaceURI === null` trên đúng thẻ gốc để tương thích fixture `p26` legacy; nên cân nhắc bổ sung `xmlns` chuẩn OOXML vào fixture `p26` ở một đợt audit riêng để siết chặt tuyệt đối.
  4. Chưa có GitHub Actions CI run cho AUD-31 (container không chứa `.git`).

---

## 11. Bảng Đánh Giá Tổng Hợp & Release Gate Matrix

| Hạng mục / Cổng phát hành | Trạng thái | Ghi chú |
| --- | --- | --- |
| AUD-31.1 — Strict UTF-8 (Stored, Native, `HDIST=32` Fallback) | **PASS** | Đã chặn mọi lỗi UTF-8, zero fallback nhầm, zero leak |
| AUD-31.2 — XML Pre-parse Guard, DTD/ENTITY, Namespace & Structural Checks | **PASS** | Đã chứng minh Chromium 155 giải nén internal entity; `checkXmlSafe()` chặn cứng |
| AUD-31.3 — `sharedStrings`, Cell Refs, Rows, Orphans & Strict Cell Types | **PASS** | Đã vá lỗi `<v/>` -> `shared[0]`, trùng ô/dòng, `<c>` mồ côi, `t="b"`/`t` lạ |
| AUD-31.4 — Quota Consistency & Node Bomb Protection | **PASS** | `24 MiB` trước DOM parse, chặn `500,001` nodes trước `DOMParser` |
| AUD-31.5 — Unit Tests `tests/p31-xlsx-xml-integrity.test.mjs` | **PASS** | `7/7 PASS` (Node `v22.24.0` + `node:vm`) |
| AUD-31.6 — Headless Chromium Preview Studio E2E (12 synthetic `.xlsx`) | **PASS** | `HeadlessChrome/155.0.8059.12`, 12/12 đúng kỳ vọng, 0 console errors |
| AUD-31.7 — Reproducible Build #1 / #2 Parity & `npm audit` | **PASS** | `BUILD_PARITY: OK`, `0` vulns (full & `--omit=dev`) |
| AUD-31.8 — Extension MV3 ZIP (`v2026.12.26.0915`) | **PASS** | `64,772` bytes, `verify.mjs` Mục 1 PASS |
| AUD-31.8 — Bookmarklet 64 KB Ceiling (`v2026.12.26.0915`) | **FAIL** | `66,840` chars (`+1,305` vượt `65,535`); giữ `docs/0736` nguyên vẹn |
| AUD-31.9 — Sync `AUD-30-REPORT.md` Addendum (CI Run #7 `51881345620`) | **PASS** | Đã xóa `PENDING PUSH` và thêm Mục 11 Addendum |
| `npm test` (toàn suite) | **PARTIAL** | `60/63 PASS` (3 FAIL do Bookmarklet `> 65,535` & giữ `docs/0736` / `README.md`) |
| `GitHub Actions CI` (AUD-31) | **NOT RUN** | Không commit/push trong container |
| `P0-04 Global AJAX Hooks` | **NOT VERIFIED** | Không chạy trên UMS production |
| `P0-04 Live Request / CSRF` | **NOT VERIFIED** | Không gửi POST ghi dữ liệu lên UMS production |
| `CourseList Write` | **NO-GO** | Giữ nguyên |
| `MiddleCourseMarkInput Write` | **NO-GO** | Giữ nguyên |
| `Bookmarklet LTS` | **NO-GO** | Vượt trần `65,535` ký tự (`66,840`) |
| `Extension v2.0 Write Adapter` | **NO-GO** | Giữ nguyên |

---

## 12. Tóm Tắt Thực Thi (Không Rủi Ro Môi Trường Thật)

- Không có bất kỳ thao tác ghi nào lên UMS production, không sử dụng dữ liệu sinh viên thật, không thay đổi `package.json`, `package-lock.json`, `scripts/bookmarklet-compress.mjs`, `scripts/verify.mjs`, hay `docs/NhapDiem_v2026.12.26.0736_Bookmarklet.js`.
- Đề xuất bước tiếp theo cho maintainer: xem xét chuyển mục tiêu phát hành chính thức cho bản AUD-31 sang **Chrome Extension MV3** (giữ nhánh Bookmarklet tại `v2026.12.26.0736` hoặc quyết định kiến trúc riêng trước khi push), đồng thời cập nhật `createDemoXlsxFile()` trong `preview/mock-ums.js` bổ sung `xl/workbook.xml` + `xl/_rels/workbook.xml.rels`.

---

## 13. Addendum — Cập Nhật Hậu AUD-31 (Commits `706399e` & `94ebcf4`, CI Run #8 & #9)

Phần bổ sung này ghi nhận chuỗi cập nhật sau thời điểm lập báo cáo candidate `v2026.12.26.0915` (giữ nguyên toàn bộ lịch sử đánh giá gốc ở Mục 1–12):

1. **Chuỗi commit trên nhánh `main`:**
   - Commit `706399e3748c14f4914adaf5f110583c70025069` (CI Run #8): thử nghiệm chuyển đóng gói Bookmarklet sang Deflate + Base64 + `DecompressionStream("deflate")` / `new Function()` (`v2026.12.26.1148`) để giải quyết trần `65,535` ký tự; sau đó đã được đánh giá rủi ro CSP (`'unsafe-eval'`) và thay thế hoàn toàn.
   - Commit `94ebcf45599ea593bcf6b640af5c1c9c22502e46` (**`v2026.12.27.0554`**): quay về cơ chế nén **Legacy** (từ điển chuỗi AST không mất dữ liệu trong `scripts/bookmarklet-compress.mjs`, **0 `eval` / `new Function()` / `DecompressionStream("deflate")` bootstrap**), rút gọn kích thước hợp lệ xuống **`64,834` ký tự** (`< 65,536`) mà vẫn giữ trọn toàn bộ lớp bảo vệ XLSX/ZIP/XML của AUD-26–AUD-31.
2. **Kết quả GitHub Actions CI Run #9 (`52055113078` — `SUCCESS` trên `94ebcf4`):**
   - `npm test`: `63/63 PASS` (`0 fail`, `0 skip`) — phạm vi kiểm thử tự động Node.js (`v22.24.0` + `node:vm`).
   - `npm run build` & `npm run verify`: **PASS** (đồng bộ `docs/` === `dist/`).
   - Bookmarklet `NhapDiem_v2026.12.27.0554_Bookmarklet.js`: **`64,834` chars**, SHA-256 `0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465`.
   - Extension ZIP `TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip`: **`66,462` bytes**, SHA-256 `36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189` (MV3 `["activeTab", "scripting"]`).
3. **Phân tách rõ kiểm thử tự động CI vs kiểm thử trình duyệt:**
   - CI Run #9 xác minh tĩnh, cú pháp (`vm.Script`), unit test Node.js và tính tái lập build; CI **không** chạy trình duyệt thực.
   - Kiểm thử thực thi thực tế trên Headless Chromium cho bản `0554` (gồm `javascript:` URI, CSP không `'unsafe-eval'`, Trusted Types riêng biệt, `CourseList` + `OTHER PAGES` + `MiddleCourseMarkInput`) được thực hiện và ghi chi tiết trong **`docs/audit/AUD-32C-REPORT.md`**.
4. **Trạng thái cổng phát hành & đối soát P0-04 (cập nhật AUD-33.1 theo `docs/audit/CSRF-CONTRACT.md` Mục 1–5):**
   - Commit đóng gói closeout AUD-32C tiếp theo trên `main`: [`7f81d22c53645f86b04b8fa8675ac5616e0d5796`](https://github.com/rinaheart/tdytools-ums-grade-helper/commit/7f81d22c53645f86b04b8fa8675ac5616e0d5796) — GitHub Actions CI Run #10 [`52062172842`](https://github.com/rinaheart/tdytools-ums-grade-helper/actions/runs/52062172842) (`SUCCESS`, `78/78` tests PASS, artifact hashes trùng khớp `0554`).
   - Giữ nguyên lịch sử ghi nhận gốc tại Mục 11 và đối soát phân loại P0-04 chính xác theo `docs/audit/CSRF-CONTRACT.md`:
     - `P0-04 Source + DOM`: **`VERIFIED`** (chỉ phạm vi source/DOM inventory).
     - `P0-04 Global AJAX Hooks — Source/DOM inventory`: **`VERIFIED`** (chỉ phạm vi source/DOM inventory).
     - `P0-04 Live POST Write — Wire Capture`: **`NOT VERIFIED`** (không gửi POST ghi lên UMS production).
   - Các cổng phát hành giữ nguyên **`NO-GO`**: `CourseList Write`, `MiddleCourseMarkInput Write`, `Bookmarklet LTS`, `Extension v2.0 Write Adapter`.

