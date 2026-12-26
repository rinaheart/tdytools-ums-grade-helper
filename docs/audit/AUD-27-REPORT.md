# AUD-27 — XLSX ZIP INTEGRITY, CRC32 & DATA DESCRIPTOR HARDENING REPORT

- **Repository:** `rinaheart/tdytools-ums-grade-helper`
- **Branch:** `main` (local review-ready — **KHÔNG commit, push, tag, tạo Release hay deploy**)
- **Baseline AUD-26:** Commit `82e9482b1df6d67450e6b87101f740debd1f8bd4` (`v2026.12.25.1827`), GitHub Actions CI Run #3 `51845551219` — **SUCCESS** (`31/31` tests PASS)
- **Phiên bản AUD-27:** `v2026.12.26.0428` (`version: "2026.12.26.428"`, `version_name: "2026.12.26.0428"`, `updated_at: "2026-12-26T04:28:30+07:00"`)
- **Môi trường xác minh:** Node.js `v22.24.0` (`.node-version`), `terser@5.51.4`, `express@5.3.0`, Headless Chromium Preview Studio

---

## 1. Baseline & SHA-256 Nguồn (Trước / Sau AUD-27)

| Tệp | SHA-256 Baseline (AUD-26 `v2026.12.25.1827`) | SHA-256 Sau AUD-27 (`v2026.12.26.0428`) | Ghi chú |
| --- | --- | --- | --- |
| `src/core/ums-grade-helper.js` | `374ddb0833938fbbe866435fe3221d58c82417434f4d8125a6a326502bf64298` | `b7158f1f72b37d86816f9b4e037f18faf566489a18268321d2fa87bb2b3efd41` | Bổ sung CRC32 gia tăng, xác thực Data Descriptor (bit 3), chống chồng lấn span/biên, fatal UTF-8 & extra field TLV |
| `scripts/build.mjs` | *(AUD-26)* | `23707f46d4e62011398f15e793e6f2842ffbabe718e12630079110eca36992dc` | Bổ sung `compressBookmarkletUnicodeStrings()` nén từ điển tiếng Việt `\uXXXX` không mất dữ liệu chỉ cho Bookmarklet |
| `package-lock.json` | `1db562b4ee864380f67736f6c0998281329abb13d08200abe8bb573617db9f61` | `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82` | Chỉ đồng bộ trường `"version"` gốc (`2026.12.25` -> `2026.12.26`), **0 thay đổi dependency**; bất biến trước/sau `npm ci` |
| Published Bookmarklet (`docs/`) | `757842d5bb8186be819e4a55c2a2f97e81a32daf118aca8b2bcd476e59bae155` (`1827`) | `2d4d2c1f50722afdf4a82f5946429f989f4dab0d7955b6be812295764f353969` (`0428`) | Thay tệp cũ `1827`, khớp byte-for-byte với `dist/` |

---

## 2. Nguyên nhân gốc của từng rủi ro đã xử lý

1. **P1 — Thiếu tính toán và đối chiếu CRC32 thực tế trong `readZipXml()`**:
   - *Nguyên nhân gốc:* Sau AUD-26, trình phân tích đọc trường `crc` từ Central Directory và kiểm tra độ dài giải nén (`entryBytes === us`), nhưng chưa tính IEEE 802.3 CRC32 từ dữ liệu thực tế (cả STORE lẫn luồng DEFLATE) để so sánh với Central Directory. Một tệp `.xlsx` bị hỏng bit trong payload hoặc có nội dung bị thay thế cùng độ dài vẫn có thể vượt qua bước đọc ZIP.
2. **P1 — Xử lý Data Descriptor (bit 3 = `0x0008`) còn bỏ qua kiểm tra**:
   - *Nguyên nhân gốc:* Khi bit 3 được bật trên tệp ZIP xuất theo kiểu streaming (nhiều công cụ tạo `.xlsx` ghi `0` vào LFH crc/compSize/uncompSize và đặt Data Descriptor sau dữ liệu nén), nhánh kiểm tra cũ bỏ qua đối chiếu LFH/CD và không kiểm tra sự tồn tại, kích thước hay giá trị của Data Descriptor nằm sau payload. Điều này tạo khoảng hở cho việc giả mạo cờ bit 3, thiếu/cắt cụt Data Descriptor hoặc ghi giá trị mâu thuẫn giữa LFH, Data Descriptor và Central Directory.
3. **P2 — Chưa kiểm tra chồng lấn (overlap) và biên toàn bộ entry trước giải nén**:
   - *Nguyên nhân gốc:* AUD-26 kiểm tra LFH/offset cục bộ theo từng entry khi đọc `readZipXml()`, chưa kiểm tra toàn bộ entry trong Central Directory ngay từ pha lập chỉ mục và chưa sắp xếp kiểm tra khoảng `[lfhOffset, entryEnd]` giữa các entry với nhau. Các kỹ thuật ZIP polyglot/smuggling (nhúng LFH của entry B bên trong payload hoặc extra field của entry A, hoặc để Data Descriptor đè lên LFH kế tiếp) không bị phát hiện sớm trước khi giải nén.
4. **P2 — Giải mã tên tệp dùng chế độ không-fatal và chưa kiểm tra cấu trúc Extra Field**:
   - *Nguyên nhân gốc:* Dùng `TextDecoder("utf-8")` mặc định (thay thế âm thầm byte lỗi bằng `U+FFFD`), không kiểm tra cờ bit 11 (`0x0800`) cho non-ASCII, không so khớp byte tên gốc giữa LFH và CD, và không phân tích khối TLV của Extra Field để chặn extra field cắt cụt, ZIP64 extra (`0x0001`), hay Info-ZIP Unicode Path (`0x7075`) giả mạo.

---

## 3. Triển khai CRC32 gia tăng (Zero-Copy)

Trong `parseXlsxBuffer()` (`src/core/ums-grade-helper.js`):
- Khởi tạo bảng tra 256 phần tử `crcTbl = new Uint32Array(256)` theo đa thức đảo IEEE 802.3 (`0xedb88320`) và hàm `crcStep(c, buf)` + `crcOf(buf)`.
- **Nhánh STORE (`mth === 0`)**: Tính trực tiếp `crcOf(raw)` trên `Uint8Array` view (`bytes.subarray(dsOff, dsOff + cs)`) — không cấp phát bản sao mới. Nếu `crcOf(raw) !== crc`, ném lỗi `"XLSX: ZIP CRC32 sai: " + entryName` ngay lập tức trước khi giải mã XML.
- **Nhánh DEFLATE (`mth === 8`)**:
  - Khởi tạo `let crcAcc = 0xffffffff`.
  - Trong vòng lặp `while (true)` đọc từng `value` chunk từ `DecompressionStream("deflate-raw")`, sau khi kiểm tra hạn mức `MAX_XML_BYTES` (`20 MB`) và `MAX_XLSX_TOTAL_XML_BYTES` (`24 MB`), cập nhật trực tiếp `crcAcc = crcStep(crcAcc, value)` trước khi chuyển chunk sang `sDec.decode(value, { stream: true })`.
  - Không lưu trữ mảng binary chunk riêng để tính CRC32 về sau (zero extra binary retention).
  - Sau khi hoàn tất giải nén và `await writeDone`: kiểm tra `writeErr || entryBytes !== us`, sau đó kiểm tra `((crcAcc ^ 0xffffffff) >>> 0) !== crc`. Nếu sai lệch, xóa sạch `parts.length = 0` và từ chối bằng `"XLSX: ZIP CRC32 sai: " + entryName` — **không trả XML, không rò rỉ dữ liệu sinh viên hay thẻ XML trong thông báo lỗi**.

---

## 4. Xử lý Data Descriptor (Bit 3 = `0x0008`)

- Bắt buộc đối xứng cờ bit 3 giữa Local File Header và Central Directory: `(lf & 8) === (gp & 8)`.
- Khi `gp & 8` được bật:
  - Các trường `lCrc`, `lCs`, `lUs` trong LFH chỉ được phép bằng `0` **hoặc** khớp chính xác giá trị tương ứng trong Central Directory (`(lCrc && lCrc !== crc) || (lCs && lCs !== cs) || (lUs && lUs !== us)` -> từ chối `ZIP LFH/CD không khớp`).
  - Tại vị trí ngay sau dữ liệu nén (`ddOff = dsOff + cs`), hỗ trợ cả 2 chuẩn hợp lệ theo PKWARE APPNOTE:
    1. **16 byte có chữ ký `0x08074b50`**: kiểm tra `ddOff + 16 <= cdOffset && u32(ddOff) === 0x08074b50 && u32(ddOff + 4) === crc && u32(ddOff + 8) === cs && u32(ddOff + 12) === us` -> `entryEnd = ddOff + 16`.
    2. **12 byte không chữ ký**: kiểm tra `ddOff + 12 <= cdOffset && u32(ddOff) === crc && u32(ddOff + 4) === cs && u32(ddOff + 8) === us` -> `entryEnd = ddOff + 12`.
  - Nếu thiếu, bị cắt cụt trước `cdOffset`, hoặc sai bất kỳ trường nào (`crc`, `cs`, `us`) -> từ chối `"XLSX: ZIP Data Descriptor lỗi: " + name`.
- Khi `gp & 8` tắt: bắt buộc `lCs === cs && lUs === us && lCrc === crc`.

---

## 5. Kiểm tra Chồng lấn Entry & Biên Archive

- Thực hiện kiểm tra toàn bộ cho **mọi entry** trong Central Directory ngay ở pha lập chỉ mục, trước khi chạy bất kỳ `readZipXml()` nào:
  - Xác nhận EOCD hợp lệ (`cdOffset <= eocd && cdEnd <= eocd`), độ dài từng bản ghi CD không vượt `cdEnd`, và con trỏ kết thúc `pos === cdEnd`.
  - Với mỗi entry: xác nhận `lo + 30 <= cdOffset`, chữ ký LFH `0x04034b50`, không mã hóa (`(lf & 1) === 0`), phương thức nén LFH === CD, `lo + 30 + lfhNl <= cdOffset`, `dsOff <= cdOffset`, `dsOff + cs <= cdOffset`, và `entryEnd <= cdOffset` (bao gồm cả 12/16 byte Data Descriptor nếu có).
  - Lưu khoảng `[lo, entryEnd]` vào mảng `spans`.
- Sau khi duyệt hết Central Directory: sắp xếp `spans.sort((a, b) => a[0] - b[0])` và kiểm tra mọi cặp kề nhau `spans[i][0] < spans[i - 1][1]`. Bất kỳ sự chồng lấn nào (entry chồng lấn, LFH chồng lấn, LFH extra field chứa entry khác, hay Data Descriptor đè lên LFH kế tiếp) đều bị từ chối bằng `"XLSX: ZIP entry chồng lấn."`.

---

## 6. Mã hóa Tên tệp & Kiểm tra Extra Field

- **Giải mã tên tệp (`decodeEntryName`)**:
  - Khởi tạo `decFatal = new TextDecoder("utf-8", { fatal: true })` (tuyệt đối không thay thế âm thầm `U+FFFD`).
  - Kiểm tra từng byte tên tệp: từ chối ký tự điều khiển (`b < 0x20 || b === 0x7f`), dấu `\` (`0x5c`), và từ chối mọi byte `> 0x7f` khi bit 11 (`0x0800`) **không** được bật (chặn mơ hồ CP437/legacy encoding).
  - Khi bit 11 được bật, bắt buộc chuỗi byte là UTF-8 hợp lệ (tương thích hoàn toàn với tên worksheet Unicode hợp chuẩn như `xl/worksheets/bảng_điểm.xml`). Khi bit 11 tắt, tên thuần 7-bit ASCII (chuẩn xuất mặc định của Excel) được chấp nhận bình thường.
- **Đối xứng tên tệp & cờ bit 11 giữa LFH và CD**:
  - Bắt buộc `(lf & 0x0800) === (gp & 0x0800)`, `lfhNl === nl`, và so khớp từng byte `lfhRawName[k] === rawName[k]`.
- **Phân tích khối TLV Extra Field (`checkExtra`) trên cả CD và LFH**:
  - Duyệt từng khối `[headerId (u16), dataSize (u16), data (dataSize bytes)]`; từ chối ngay nếu header `< 4` byte hoặc `dOff + esz > end`.
  - Chặn `0x0001` (ZIP64 Extra Field) ở cả CD và LFH.
  - Với `0x7075` (Info-ZIP Unicode Path Extra Field): yêu cầu `esz >= 5`, `version === 1`, `u32(dOff + 1) === crcOf(rawName)`, giải mã UTF-8 `fatal: true`, và tên Unicode phải khớp tuyệt đối với `expectedName`.
  - Các extra field hợp lệ vô hại (ví dụ `0x5455` Extended Timestamp của Excel/macOS/Linux) được bỏ qua an toàn theo đúng độ dài TLV.

---

## 7. Ma trận Kiểm thử Đối kháng & Phân tách Môi trường

> **Lưu ý minh bạch kiểm thử:** Các kiểm thử Node VM dưới đây dùng `MiniDOMParser` kết hợp `DecompressionStream` thật của Node `v22.24.0` và **KHÔNG** bị gắn nhãn nhầm là Browser E2E hay UMS Live test. Trình duyệt thật được kiểm chứng riêng trên Headless Chromium Preview Studio, còn luồng ghi UMS thật (`P0-04`) giữ nguyên trạng thái **`NOT VERIFIED`**.

| Nhóm kiểm thử | Môi trường | Phạm vi & Ca kiểm thử | Kết quả |
| --- | --- | --- | --- |
| **AUD-27 ZIP Integrity (`tests/p27-xlsx-zip-integrity.test.mjs`)** | Node `v22.24.0` (`node --test`) | **8/8 suites PASS (`0` skip, 100% fixture tổng hợp):** Valid STORE & multi-chunk DEFLATE (`> 280 KB`, 3,000 hàng); CRC32 mismatch (STORE, DEFLATE, multi-chunk DEFLATE, `workbook.xml`, zero leak); Data Descriptor hợp lệ cả 16B (`0x08074b50`) & 12B (không sig); DD sai CRC/compSize/uncompSize, DD cắt cụt/thiếu, LFH/CD lệch bit 3 & LFH khác 0; Entry overlap, LFH overlap, LFH extra overlap, DD overlap next LFH, OOB vượt `cdOffset`; UTF-8 bit 11 hợp lệ, ASCII không bit 11, invalid UTF-8 fatal, non-ASCII thiếu bit 11, ký tự điều khiển/`\`, LFH/CD khác tên gốc, `0x5455` benign, `0x7075` hợp lệ vs giả mạo/sai CRC/invalid UTF-8, TLV cắt cụt, `0x0001` ZIP64; duplicate entry (case-insensitive), EOCD/CD hỏng, tương thích ngược `sharedStrings`/formula/empty-vs-`0`/`8.555`/`normScore()`. | **8/8 PASS** |
| **AUD-26 & toàn bộ bộ test hồi quy (`npm test`)** | Node `v22.24.0` (`node --test`) | Toàn bộ `preview-logic`, `p0`, `p1`, `p21`, `p25`, `p26` (`XLSX-01..07`) + `p27` | **39/39 PASS** (`0` fail, `0` skip) |
| **Static, ZIP extraction, Artifact Parity & Privacy (`npm run verify`)** | Node `v22.24.0` | MV3 manifest (`["activeTab", "scripting"]`, không `host_permissions`), CWS version (`2026.12.26.428`), tự giải nén & xác minh CRC32/timestamp ZIP, Bookmarklet `< 65,536` ký tự / 1 dòng / 0 `%XX` / pure ASCII / khớp `docs/` byte-for-byte, kiểm tra hằng số & chữ ký AUD-27 (`0xedb88320`, `0x08074b50`, `fatal: true`, `0x7075`), 0 rò rỉ dữ liệu cá nhân. | **4/4 PASS** |
| **Headless Chromium Preview Studio** | Headless Chromium (`1280×800`, `http://localhost:3000/preview/`) | Nạp trực tiếp tệp tổng hợp `.xlsx` dùng **DEFLATE + Data Descriptor 16B (`0x08074b50`) + CRC32 hợp lệ** -> hiển thị đủ 15 SV demo (`24Y1001..24Y1015`), bảo toàn `8.555 (!)` và điểm `0`; nạp tệp `.xlsx` **sai CRC32** -> khung báo lỗi đỏ `Lỗi đọc tệp .xlsx: XLSX: ZIP CRC32 sai: xl/worksheets/sheet1.xml`, không rò rỉ XML/MSSV; `0` console errors, `0` console warnings. | **PASS** (Preview Sandbox) |
| **UMS Production Live (`P0-04`)** | UMS thật (`cd.huemed-univ.edu.vn`) | Global AJAX hooks, live POST/CSRF `SaveMiddleCoureMarkConfig` & `MiddleCourseMarkInput` | **NOT VERIFIED** (không gửi POST lên production) |

---

## 8. Tính Tương thích Ngược

- Giữ nguyên 100% các hạn mức tài nguyên AUD-26: `MAX_XLSX_BYTES = 15 MB`, `MAX_XML_BYTES = 20 MB`, `MAX_XLSX_TOTAL_XML_BYTES = 24 MB`, `MAX_XLSX_COLS = 500`, `MAX_XLSX_ROWS = 5,000`, `MAX_XLSX_CELLS = 100,000`.
- Giữ nguyên 100% quy tắc nghiệp vụ: `normScore()`, phân biệt ô trống và điểm `0`, đọc `sharedStrings`, `inlineStr`, công thức có giá trị lưu sẵn (`<f> + <v>`), định tuyến worksheet theo `workbook.xml` + `workbook.xml.rels`, thứ tự hàng/cột, payload UMS POST, và quyền MV3 tối thiểu (`["activeTab", "scripting"]`, không `host_permissions`).
- **Ngân sách Bookmarklet `< 65,536` ký tự**: Không cắt bỏ bất kỳ tính năng hay kiểm tra bảo mật nào. Thay vào đó, `scripts/build.mjs` bổ sung hàm `compressBookmarkletUnicodeStrings()` nén từ điển các từ tiếng Việt lặp lại sau khi chuyển sang escape `\uXXXX` (chỉ áp dụng cho Bookmarklet, kiểm chứng round-trip 1:1 ngay lúc build, không dùng `eval`/`new Function`, không ảnh hưởng Extension MV3 hay Preview Studio), giúp Bookmarklet giảm xuống `65,035` ký tự (dư `501` ký tự dưới trần `65,536`).

---

## 9. Số liệu Build & Xác minh SHA-256 (Build #1 vs Build #2)

- `npm ci --no-audit --no-fund`: PASS (`package-lock.json` SHA-256 bất biến `119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82`).
- `npm audit --omit=dev`: `0 vulnerabilities`.

| Artifact | Kích thước | Build #1 SHA-256 | Build #2 SHA-256 | Parity |
| --- | --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.26.0428_Bookmarklet.js` | `65,035` chars (`< 65,536`, dư `501`) | `2d4d2c1f50722afdf4a82f5946429f989f4dab0d7955b6be812295764f353969` | `2d4d2c1f50722afdf4a82f5946429f989f4dab0d7955b6be812295764f353969` | **100% IDENTICAL** |
| `docs/NhapDiem_v2026.12.26.0428_Bookmarklet.js` | `65,035` chars | `2d4d2c1f50722afdf4a82f5946429f989f4dab0d7955b6be812295764f353969` | *(không đổi sau dev build)* | **MATCHES `dist/` BYTE-FOR-BYTE** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.26.0428.zip` | `61,355` bytes | `abc799c26eacf64da93f8d5e5e6ab1b93f3d47e45848744abc229ee1c2121d1f` | `abc799c26eacf64da93f8d5e5e6ab1b93f3d47e45848744abc229ee1c2121d1f` | **100% IDENTICAL** |
| `docs/latest.json` | — | `a9ef060e4e3a319f6c7272bf38c92b6d7976cde5df4ba09a0936361689c8a04f` | `a9ef060e4e3a319f6c7272bf38c92b6d7976cde5df4ba09a0936361689c8a04f` | **UNCHANGED BY DEV BUILD** |

---

## 10. Giới hạn còn lại

1. **ZIP64 & ZIP mã hóa (Encrypted / AES / Traditional PKWARE)**: Cố ý bị từ chối (`fail(...)`) để giữ bề mặt tấn công tối thiểu trong trình duyệt và đúng phạm vi bảng điểm `.xlsx` giảng viên (`<= 15 MB`).
2. **Legacy CP437 / mã hóa không gắn bit 11 cho ký tự ngoài ASCII**: Cố ý bị từ chối thay vì đoán mã hóa nhằm ngăn tấn công nhập nhằng tên entry; mọi tệp Excel chuẩn (ASCII hoặc UTF-8 bật bit 11) đều hoạt động bình thường.
3. **Ngân sách Bookmarklet (`65,536` ký tự)**: Còn dư `501` ký tự nhờ nén từ điển tiếng Việt không mất dữ liệu; về dài hạn Bookmarklet vẫn không thể gánh thêm tính năng lớn (`Bookmarklet LTS = NO-GO`), mọi mở rộng kiến trúc mới cần ưu tiên Extension MV3.
4. **Hợp đồng UMS Production (`P0-04`)**: Chưa kiểm chứng trực tiếp Global AJAX hooks và live POST/CSRF trên `cd.huemed-univ.edu.vn`.

---

## 11. Release Gate Matrix (Cập nhật sau AUD-27)

| Hạng mục / Gate | Trạng thái | Ghi chú & Bằng chứng |
| --- | --- | --- |
| **XLSX ZIP Integrity, CRC32 & Data Descriptor (AUD-27)** | **PASS** | `39/39` Node tests PASS (`8/8` AUD-27 suites) + Headless Chromium Preview Studio verified (`0` console errors; Preview Sandbox, không phải CI E2E) |
| **XLSX Resource Safety & OOXML (`XLSX-01..07`, AUD-26)** | **PASS** | Bảo toàn 100% hạn mức `15MB / 20MB / 24MB / 500 cols / 5,000 rows / 100,000 cells` & CI Run #3 `51845551219` PASS |
| **Build Reproducibility & Artifact Integrity** | **PASS** | Build #1 === Build #2 (Bookmarklet `65,035` chars, ZIP `61,355` bytes); `docs/` === `dist/`; `npm run verify` `4/4` PASS; `npm audit --omit=dev` `0` vulns (chạy local) |
| **GitHub Actions CI (AUD-27 `v2026.12.26.0428`)** | **PASS (CI Run #4)** | CI Run #4 **`51865951075` — SUCCESS** trên commit `d62baa7d67df552d62a1ac99b41f81b1a74fa34c` (`2026-12-26`): đã chạy `npm ci` + lockfile immutability, `npm test` (`39/39` PASS), Build #1/#2 & `npm run verify`. *(Lưu ý: CI Run #4 chưa gồm bước `npm audit` và không chạy Browser E2E; `npm audit --omit=dev` được bổ sung vào `.github/workflows/ci.yml` từ AUD-28.)* |
| **`P0-04` Global AJAX Hooks (UMS Live)** | **NOT VERIFIED** | Chưa kiểm chứng trên UMS thật |
| **`P0-04` Live Request / CSRF (UMS Live)** | **NOT VERIFIED** | Chưa kiểm chứng trên UMS thật (không gửi POST production) |
| **`CourseList` Write Gate** | **NO-GO** | Bị chặn cho tới khi `P0-04` được xác minh trực tiếp |
| **`MiddleCourseMarkInput` Write Gate** | **NO-GO** | Bị chặn cho tới khi `P0-04` được xác minh trực tiếp |
| **Bookmarklet LTS** | **NO-GO** | Chặn cứng bởi trần `65,536` ký tự (còn dư `501` ký tự) |
| **Extension v2.0 Write Adapter** | **NO-GO** | Ngoài phạm vi AUD-27 và chờ `P0-04` |

---

## 12. Post-AUD-27 Addendum (CI Run #4 & Chuyển tiếp sang AUD-28)

- **Xác nhận GitHub Actions CI Run #4 (`51865951075` — SUCCESS)**:
  - Commit trên `main`: `d62baa7d67df552d62a1ac99b41f81b1a74fa34c` (`v2026.12.26.0428`, `2026-12-26`).
  - Các bước thực sự chạy trên CI Run #4: `npm ci` + kiểm tra bất biến `package-lock.json`, `npm test` (Node.js `22.24.0`, `39/39` PASS), Build #1 + `npm run verify`, Build #2 đối chiếu SHA-256. *(Không bao gồm `npm audit` và không chạy Headless Browser E2E — cả hai đã được kiểm chứng cục bộ trong AUD-27.)*
- **Chuyển tiếp sang AUD-28 (`v2026.12.26.0702`)**:
  - Đã xử lý triệt để điểm hở biên luồng DEFLATE (`DecompressionStream("deflate-raw")` trên Node `v22.24.0` bỏ qua byte dư sau final block và thiếu EOB) bằng bộ kiểm tra biên RFC 1951 đầy đủ `verifyDeflateBoundary()` và làm rõ phạm vi CRC32 (chỉ xác minh các entry XML được `readZipXml()` đọc, CRC32 là mã phát hiện lỗi không phải chữ ký mật mã) tại `docs/audit/AUD-28-REPORT.md`.

