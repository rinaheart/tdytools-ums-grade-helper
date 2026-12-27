# Changelog

## v2026.12.27.0554 (2026-12-27)
- **Quay về cơ chế đóng gói Bookmarklet Legacy (từ điển chuỗi AST, không `eval` / `new Function()` / `DecompressionStream("deflate")` bootstrap)**:
  - Áp dụng nén từ điển chuỗi lossless có kiểm chứng Acorn AST (`scripts/bookmarklet-compress.mjs`, 2 tiền tố `~X`/`^X` tối đa 174 mục, vòng lặp round-trip nguồn + runtime) kết hợp rút gọn tên lớp CSS `.tdy-*` và tối ưu kích thước helper trong `src/core/ums-grade-helper.js` mà không hạ bất kỳ lớp bảo mật XLSX/ZIP/XML nào của AUD-26–AUD-31.
  - Đưa Bookmarklet về **`64,834` ký tự** (dư `702` ký tự dưới ngưỡng `65,536`, 1 dòng, thuần ASCII in được, 0 `%XX`, 0 `__TDY_`), đồng bộ byte-for-byte giữa `dist/` và `docs/NhapDiem_v2026.12.27.0554_Bookmarklet.js`; Extension MV3 ZIP **`66,462` bytes** giữ nguyên quyền tối thiểu `["activeTab", "scripting"]`.
- **Hoàn thiện helper nội bộ & UI trên `src/core/ums-grade-helper.js`**:
  - Gom helper yêu cầu mạng `getUms()` / `postUms()` giữ nguyên hợp đồng HTTP (`credentials: "include"`, `Content-Type: application/x-www-form-urlencoded; charset=UTF-8`, `X-Requested-With: XMLHttpRequest`, timeout 20s, 0 auto-retry POST, phân loại lỗi `classifyHttpResponse`).
  - Bổ sung bộ chuyển học kỳ `mkSemesterSwitcher()` trên cả `CourseList` (bật/tắt từ badge học kỳ) và `OTHER PAGES` khi có `#formThietLapHocKy`, đưa `qs`/`qsa` ra phạm vi dùng chung của core (khắc phục triệt để lỗi `ReferenceError: qs is not defined`), và bổ sung quy tắc CSS `.tdy-b-ok` / `.tdy-b-warn`.
- **Kiểm định đóng gói & closeout AUD-32C**:
  - Bổ sung 2 bộ test hồi quy `tests/p32-bookmarklet-compressor.test.mjs` (10 nhóm biên compressor AST) và `tests/p32-request-ui-contract.test.mjs` (hợp đồng `getUms`/`postUms` + UI helper `qs`/`qsa`/`mkSemesterSwitcher`/CSS), xác minh thực tế Bookmarklet `0554` trên Headless Chromium với CSP không có `'unsafe-eval'` và thử nghiệm riêng Trusted Types (`docs/audit/AUD-32C-REPORT.md`), cùng addendum hậu AUD-31 trong `docs/audit/AUD-31-REPORT.md`.
  - *(Release gates đối soát theo `docs/audit/CSRF-CONTRACT.md`: `P0-04 Source + DOM` & `P0-04 Global AJAX Hooks — Source/DOM inventory` = `VERIFIED` [chỉ phạm vi source/DOM inventory]; `P0-04 Live POST Write — Wire Capture` = `NOT VERIFIED`; `CourseList Write`, `MiddleCourseMarkInput Write`, `Bookmarklet LTS`, `Extension v2.0 Write Adapter` = `NO-GO`.)*

## v2026.12.26.0915 (2026-12-26) *(candidate — Extension PASS, Bookmarklet vượt trần 65,535 ký tự)*
- **Giải mã UTF-8 nghiêm ngặt trên mọi nhánh đọc XML (`parseXlsxBuffer`, AUD-31.1)**:
  - Chuyển toàn bộ 3 decoder XML (`decXml` Stored, `sDec` native `DecompressionStream`, `fDec` RFC 1951 fallback `HDIST 31/32`) sang `TextDecoder("utf-8", { fatal: true })`; ngăn lỗi UTF-8 ở nhánh native rơi nhầm sang fallback và tách biệt thông báo lỗi (`XML UTF-8 lỗi: <entry>`) không rò rỉ dữ liệu.
- **Tăng cường bảo mật XML parser & namespace OOXML (AUD-31.2)**:
  - Bổ sung bộ tiền kiểm `checkXmlSafe()` O(n) trước `DOMParser`: từ chối `<!DOCTYPE>` / `<!ENTITY>` / `<!ATTLIST>` / `<!NOTATION>` (`XML DTD:`), giới hạn độ sâu `<= 64`, tổng số phần tử `<= 500,000`, số thuộc tính `<= 128` mỗi thẻ, và thẻ đóng mở cân bằng.
  - Xác thực `root.localName` & namespace Transitional/Strict OOXML (giữ tương thích có giới hạn với `namespaceURI === null` đúng thẻ gốc trên fixture AUD-26 legacy; từ chối mọi namespace lạ/giả mạo), chặn trùng `<sheetData>` và trùng `Relationship Id`.
- **Toàn vẹn dữ liệu `sharedStrings`, tọa độ ô, dòng & kiểu dữ liệu OOXML (AUD-31.3–31.4)**:
  - Từ chối thiếu `sharedStrings.xml` khi gặp `t="s"`, `<v/>` rỗng/thiếu `<v>` (chấm dứt lỗi đọc nhầm thành `shared[0]`), chỉ số âm/thập phân/khoa học/ngoài biên và ô công thức `<f>` giả `t="s"`.
  - Kiểm tra chặt chỉ số dòng duy nhất `>= 1`, tọa độ ô `1..500` cột khớp dòng, chặn trùng ô trong dòng, chặn `<c>` mồ côi ngoài `<row>`, chặn trùng `<f>`/`<v>`, kiểm tra nghiêm ngặt `t` (`inlineStr`, `s`, `b`, `d`, `str`, `n`, `""`, `e`; từ chối `t` lạ).
  - Đọc `shXml` & `ssXml` trước khi parse để kiểm tra hạn mức tổng `24 MiB` sớm; giữ nguyên `normScore()`, mapping, preview và logic ghi UMS.
- **Kiểm thử & Trạng thái phát hành Bookmarklet**:
  - Bổ sung bộ test đối kháng `tests/p31-xlsx-xml-integrity.test.mjs`, kiểm thử thực tế trên Headless Chromium Preview Studio, cập nhật Addendum CI Run #7 (`51881345620`) trong `docs/audit/AUD-30-REPORT.md`, và lập báo cáo `docs/audit/AUD-31-REPORT.md`.
  - **Không đồng bộ `docs/`**: bản candidate Bookmarklet `v2026.12.26.0915` vượt trần URL `65,535` ký tự do không cắt bỏ kiểm tra bảo mật hay sửa `scripts/bookmarklet-compress.mjs`; giữ nguyên `docs/NhapDiem_v2026.12.26.0736_Bookmarklet.js` (`64,719` ký tự) làm bản Bookmarklet hợp lệ gần nhất. Extension MV3 ZIP đạt chuẩn bình thường. *(Release gates: `P0-04 Global AJAX Hooks` / `Live Request` = `NOT VERIFIED`; Write Gate, Bookmarklet LTS, Extension v2.0 Write Adapter = `NO-GO`.)*

## v2026.12.26.0736 (2026-12-26)
- **Tuân thủ đầy đủ RFC 1951 Dynamic Huffman `HDIST = 1..32` (`parseXlsxBuffer`, AUD-29)**:
  - Sửa giới hạn `HDIST` trong `verifyDeflateBoundary()` từ `1..30` sang trọn miền **`1..32`** đúng RFC 1951 §3.2.5 & §3.2.7; giữ nguyên cơ chế từ chối nghiêm ngặt khi reserved distance symbol `30` hoặc `31` thực sự xuất hiện trong dữ liệu nén (`ds > 29` -> `XLSX: ZIP deflate lỗi: <entry>`), không nhầm lẫn với việc khai báo độ dài mã (0 hoặc > 0 chưa dùng) trong header Dynamic Huffman.
  - Do cả `node:zlib` lẫn `DecompressionStream("deflate-raw")` trên Node `v22.24.0` và Chromium `155` đều dùng `zlib` không bật `PKZIP_BUG_WORKAROUND` (từ chối `HDIST = 31/32` với `"too many length or distance symbols"`), bổ sung nhánh fallback RFC 1951 streaming vòng đệm 32 KiB có kiểm soát hạn mức mid-stream (`MAX_XML_BYTES = 20 MiB`, `MAX_XLSX_TOTAL_XML_BYTES = 24 MiB`), CRC32 gia tăng và kiểm tra biên tiêu thụ `consumed === raw.length` chỉ kích hoạt khi phát hiện `HDIST > 30`.
- **Nâng cấp bộ nén chuỗi không mất dữ liệu cho Bookmarklet, Kiểm thử đối kháng & Tài liệu AUD-29**:
  - Mở rộng từ điển nén chuỗi lossless trong `scripts/build.mjs` lên 2 tiền tố an toàn (`~X` & `^X`, 174 khe, tự kiểm chứng round-trip 1:1 lúc build) đồng thời khắc phục tokenizer bỏ qua regex literal (`/["']/`); giữ Bookmarklet `< 65,536` ký tự mà không cắt giảm bất kỳ tính năng hay lớp kiểm tra bảo mật nào.
  - Bổ sung bộ test đối kháng `tests/p29-rfc1951-compliance.test.mjs` (đối chiếu chéo `node:zlib.inflateRawSync`), cập nhật CI Run #5 (`51869528060`) & đính chính `MAX_XML_BYTES = 20 MiB` trong `docs/audit/AUD-28-REPORT.md`, và lập báo cáo `docs/audit/AUD-29-REPORT.md`. *(Lưu ý: `P0-04 Global AJAX Hooks` & `Live Request` giữ `NOT VERIFIED`; Write Gate, Bookmarklet LTS và Extension v2.0 Write Adapter giữ `NO-GO`.)*

## v2026.12.26.0702 (2026-12-26)
- **Xác minh chính xác biên luồng DEFLATE RFC 1951 (`verifyDeflateBoundary`, AUD-28)**:
  - Bổ sung bộ kiểm tra biên bit-level chuẩn RFC 1951 cho toàn bộ 3 loại khối (`BTYPE=00` Stored, `BTYPE=01` Fixed Huffman, `BTYPE=10` Dynamic Huffman; chặn `BTYPE=11`, bảng Huffman sai, `LEN ^ NLEN !== 0xffff`, khoảng cách sliding window không hợp lệ) trực tiếp trong `parseXlsxBuffer()` (0 dependency bổ sung, không cấp phát bản sao bộ đệm đầu ra).
  - Xác nhận decompressor tiêu thụ đúng trọn vẹn `compressedSize` byte (`consumed === raw.length`) và kết thúc đúng tại `BFINAL=1` + EOB `256` / kết thúc khối Stored; phân biệt rõ 3 nhóm lỗi: luồng cắt cụt (`ZIP deflate cắt cụt`), dữ liệu dư sau final block (`ZIP deflate dư dữ liệu (trailing bytes)`), và sai CRC32 (`ZIP CRC32 sai`), tuyệt đối không rò rỉ XML hay dữ liệu sinh viên.
  - Khắc phục sai lệch hành vi giữa các runtime (`DecompressionStream("deflate-raw")` trên Node `v22.24.0` bỏ qua âm thầm byte dư `+0x00`/rác/luồng thứ 2 và thiếu byte EOB cuối, trong khi Chromium 155 báo lỗi chung).
- **CI, nén chuỗi không mất dữ liệu cho Bookmarklet & Tài liệu kiểm định**:
  - Bổ sung bước `npm audit --omit=dev` vào `.github/workflows/ci.yml`, nâng cấp nén từ điển chuỗi không mất dữ liệu (atomic escape-safe, kiểm chứng round-trip 1:1) chỉ dành cho Bookmarklet trong `scripts/build.mjs` để giữ Bookmarklet `< 65,536` ký tự mà không cắt bỏ tính năng hay giảm kiểm tra bảo mật.
  - Bổ sung bộ test đối kháng `tests/p28-deflate-boundary.test.mjs`, cập nhật CI Run #4 (`51865951075`) vào `docs/audit/AUD-27-REPORT.md` và lập báo cáo `docs/audit/AUD-28-REPORT.md`. *(Lưu ý: `P0-04 Global AJAX Hooks` & `Live Request` giữ `NOT VERIFIED`; Write Gate, Bookmarklet LTS và Extension v2.0 Write Adapter giữ `NO-GO`.)*

## v2026.12.26.0428 (2026-12-26)
- **Hoàn thiện tính toàn vẹn ZIP cho trình đọc XLSX (`parseXlsxBuffer`, AUD-27)**:
  - **Xác minh CRC32 gia tăng không nhân bản bộ nhớ (`P1-CRC32`)**: Tính chuẩn IEEE 802.3 CRC32 trực tiếp theo từng chunk trong luồng giải nén DEFLATE (không giữ thêm mảng binary chunk) và trên `raw` với STORE; kiểm tra đồng thời tổng byte giải nén và CRC32 khớp Central Directory trước khi trả XML, hủy sạch bộ đệm `parts` và từ chối rõ ràng không rò rỉ dữ liệu sinh viên khi sai lệch.
  - **Xác thực đầy đủ Data Descriptor (bit 3 = `0x0008`) (`P1-DataDescriptor`)**: Hỗ trợ cả Data Descriptor 16 byte có chữ ký `0x08074b50` lẫn 12 byte không chữ ký; kiểm tra đối xứng cờ bit 3 LFH/CD, kiểm tra trường LFH (`0` hoặc khớp CD), đối chiếu CRC32/compressedSize/uncompressedSize ngay sau payload và chặn DD cắt cụt, thiếu hoặc tràn biên `cdOffset`.
  - **Kiểm tra chống chồng lấn & biên toàn archive (`P2-Boundaries`)**: Kiểm tra toàn bộ LFH, extra field, payload và Data Descriptor cho mọi entry trong Central Directory trước khi giải nén; sắp xếp mọi khoảng `[lfhOffset, entryEnd]` và từ chối mọi entry chồng lấn, LFH chồng lấn, DD đè LFH kế tiếp hoặc vượt biên `cdOffset`.
  - **Chuẩn hóa giải mã tên tệp & kiểm tra extra field (`P2-Encoding`)**: Dùng `TextDecoder("utf-8", { fatal: true })` (không thay thế âm thầm `U+FFFD`); bắt buộc UTF-8 hợp lệ khi bật bit 11 (`0x0800`) và chỉ chấp nhận 7-bit ASCII khi tắt bit 11 (chặn ký tự điều khiển, `\` và CP437 mơ hồ); đối chiếu byte tên tệp gốc LFH === CD; kiểm tra cấu trúc TLV extra field trên cả CD & LFH, chặn ZIP64 (`0x0001`) và xác thực Info-ZIP Unicode Path (`0x7075` — version 1, CRC32 khớp tên gốc, UTF-8 fatal và khớp tuyệt đối tên entry).
- **Nén từ điển chuỗi Unicode không mất dữ liệu cho Bookmarklet & Bộ test đối kháng AUD-27**: Bổ sung nén từ điển từ tiếng Việt `\uXXXX` tất định, có kiểm chứng round-trip 1:1 chỉ dành cho Bookmarklet trong `scripts/build.mjs` (giữ Bookmarklet `< 65,536` ký tự mà không cắt bỏ tính năng hay giảm kiểm tra bảo mật), bổ sung bộ test `tests/p27-xlsx-zip-integrity.test.mjs`, cập nhật addendum CI Run #3 trong `docs/audit/AUD-26-REPORT.md` và lập báo cáo `docs/audit/AUD-27-REPORT.md`. *(Lưu ý: `P0-04 Global AJAX Hooks` & `Live Request` giữ nguyên `NOT VERIFIED`; Write Gate, Bookmarklet LTS và Extension v2.0 Write Adapter giữ `NO-GO`.)*

## v2026.12.25.1827 (2026-12-25)
- **Tăng cường bảo mật & an toàn tài nguyên trình đọc XLSX (`parseXlsxBuffer`, AUD-26)**:
  - **Giới hạn hàng & tổng số ô (`XLSX-01`, `XLSX-02`)**: Áp hạn mức `MAX_XLSX_ROWS = 5,000` (tính mọi phần tử XML `<row>` kể cả hàng trống) và `MAX_XLSX_CELLS = 100,000` (tính mọi `<c>` kể cả ô trống/lỗi/tham chiếu ngoài biên) trước khi tạo `matrix`; từ chối rõ ràng, không cắt ngầm dữ liệu.
  - **Định tuyến worksheet chuẩn OOXML (`XLSX-03`)**: Đọc `xl/workbook.xml` + `xl/_rels/workbook.xml.rels` theo `r:id` an toàn namespace (hỗ trợ cả Transitional & Strict OOXML và mọi tiền tố namespace), chặn `TargetMode="External"`, URI scheme và path traversal (`..`), tuyệt đối không fallback mù sang `sheet1.xml`.
  - **Từ chối ô lỗi & công thức chưa có giá trị lưu sẵn (`XLSX-04`, `XLSX-05`)**: Phát hiện `t="e"` và mọi mã lỗi Excel (`#REF!`, `#DIV/0!`, `#VALUE!`, `#N/A`, `#NAME?`, `#NUM!`, `#NULL!`, ...); từ chối ô chứa `<f>` nhưng thiếu `<v>` kèm tọa độ ô (phân biệt rõ `<v/>` rỗng đã tính với thiếu `<v>`), không làm rò rỉ dữ liệu sinh viên trong thông báo lỗi.
  - **Bảo toàn độ chính xác số học (`XLSX-06`)**: Loại bỏ làm tròn sớm `num.toFixed(2)` trong `parseXlsxBuffer()`, giữ nguyên giá trị XML gốc để `normScore()` xử lý đồng nhất tuyệt đối giữa nạp `.xlsx` và dán thủ công.
  - **Giải nén chọn lọc & phòng thủ ZIP/OOM (`XLSX-07`)**: Chỉ lập chỉ mục Central Directory trước (không giải nén toàn bộ ZIP), chỉ giải nén chọn lọc các tệp XML cần thiết (bỏ qua sheet không dùng), áp hạn mức tổng `MAX_XLSX_TOTAL_XML_BYTES = 24 MB` cùng `MAX_XML_BYTES = 20 MB` ngay trong luồng đọc (`rd.cancel()` + `w.abort()` khi vượt ngưỡng); chặn ZIP mã hóa, chuẩn nén không hỗ trợ, ZIP64, sai lệch LFH/CD, vượt biên offset/length, CD hỏng và entry trùng tên (kể cả phân biệt hoa/thường).
- **Nén lớp CSS 1 lượt cho Bookmarklet & Bộ test đối kháng XLSX**: Chuẩn hóa rút gọn lớp `.tdy-*` 1 lượt tất định chỉ dành cho Bookmarklet trong `scripts/build.mjs` (giữ Bookmarklet `< 65,536` ký tự mà không hạ bất kỳ giới hạn an toàn nào), bổ sung bộ test `tests/p26-xlsx-hardening.test.mjs`, cập nhật addendum CI Run #2 trong `docs/audit/AUD-25-REPORT.md` và lập báo cáo `docs/audit/AUD-26-REPORT.md`. *(Lưu ý: `P0-04 Global AJAX Hooks` & `Live Request` giữ nguyên `NOT VERIFIED`; Write Gate, Bookmarklet LTS và Extension v2.0 Write Adapter giữ `NO-GO`.)*

## v2026.12.25.1616 (2026-12-25)
- **Tái lập bản build & khóa toolchain (AUD-25)**: Bổ sung `.node-version` (`22.24.0`), khóa chính xác `terser@5.51.4` và `express@5.3.0` trong `package.json` cùng `package-lock.json`; chuyển `.github/workflows/ci.yml` và `.github/workflows/release.yml` sang `node-version-file: ".node-version"` và `npm ci` (kèm kiểm tra bất biến `package-lock.json`).
- **Tính toàn vẹn & Single Source of Truth cho artifact**: Chuẩn hóa `createZip()` dùng sắp xếp code-point độc lập locale và mốc DOS hợp lệ cố định `1980-01-01 00:00:00` (`0x0021`); bổ sung cờ tường minh `--sync-docs` (`npm run sync:docs`) để đồng bộ Bookmarklet từ `dist/` sang `docs/` mà không làm thay đổi `docs/` khi chạy `npm run build` mặc định.
- **Tăng cường kiểm định tĩnh & CI**: `scripts/verify.mjs` tự giải nén và kiểm tra CRC32/header/timestamp của tệp `.zip`, đối chiếu byte-for-byte và SHA-256 giữa `dist/` và `docs/`, kiểm tra không còn Bookmarklet cũ trong `docs/` và khớp `docs/latest.json`; `.github/workflows/ci.yml` chạy Build #1/#2 xác minh SHA-256 tái lập 100% trên cùng toolchain.
- **Sửa 2 khai báo CSS `font:` shorthand tồn dư**: Thay `font:700 13px/1.3 inherit` không hợp lệ ở tiêu đề nhóm môn học (`CourseList`) và tiêu đề `"Ghép cột điểm"` (`MiddleCourseMarkInput`) bằng thuộc tính chuẩn `font-weight:700;font-size:13px;line-height:1.3;font-family:inherit;color:#0f172a`, bổ sung test hồi quy `tests/p25-remediation.test.mjs` và báo cáo `docs/audit/AUD-25-REPORT.md`. *(Lưu ý: `P0-04 Global AJAX Hooks` & `Live Request` giữ nguyên `NOT VERIFIED`; Write Gate và Bookmarklet LTS giữ `NO-GO`.)*

## v2026.12.25.1512 (2026-12-25)
- **Khắc phục toàn vẹn dữ liệu (Pha 0 / AUD-19)**: Chặn trùng MSSV trong tệp nguồn trước khi tạo kế hoạch ghi, ghép cặp `sinhvien[]` và `diem[]` theo từng hàng `<tr>` (`extractUmsFormRows`), và theo dõi trạng thái lưu từng cột (`succeeded` / `failed` / `unknown`, không retry mù cột `unknown`).
- **Khắc phục đồng thời, timeout và trùng MSSV DOM (Pha 0.5 / AUD-20)**: Bổ sung `createSaveGuard` khóa chống lưu chồng và khóa điều khiển UI khi đang lưu; nâng cấp `fetchWithTimeout` bao phủ cả response headers lẫn `res.text()` và thay thế toàn bộ `fetch()` thô trong `scanSingleClass`; bảo vệ trùng MSSV DOM (`buildUmsDomModel`) kể cả nhánh lưu một cột.
- **Chuẩn hóa hợp đồng serialization & dọn dẹp trước LTS (`AUD20-P0-01` & AUD-21)**: `buildMarkInputPayload` không bắt buộc `__RequestVerificationToken` khi `#formDiemQTHT` không có token và tuyệt đối không vay mượn token từ form khác; gỡ token giả trong Preview; tách `syncBar` khỏi Bookmarklet bằng cờ AST; chuẩn hóa `buildSavePlanFingerprint` bằng `JSON.stringify`; mặc định `npm run build` không ghi đè `docs/latest.json` (chỉ cập nhật khi truyền `--sync-latest`).
- **Tích hợp cải tiến Preview Studio & đồng bộ trạng thái Mở tất cả (commit `6b2ade8`)**: Hỗ trợ thu phóng theo cả chiều rộng lẫn chiều cao (`containerHeight`), `getStableStageSize`, `scheduleDesktopScale` (`requestAnimationFrame`), và đồng bộ nút Mở/Thu gọn tất cả khi bật/tắt từng nhóm lớp.
- **Kiểm thử, kiểm định & CI (AUD-19 đến AUD-24)**: Đưa toàn bộ bộ test hồi quy (`npm test` -> `node --test`), báo cáo kiểm định `docs/audit/AUD-19`..`AUD-24`, `docs/audit/CSRF-CONTRACT.md`, tài liệu kiến trúc chỉ-đọc `docs/architecture/EXTENSION-V2-READONLY.md`, và GitHub Actions CI (`.github/workflows/ci.yml`) vào baseline. *(Lưu ý: `P0-04 Global AJAX Hooks` và `P0-04 Live Request` vẫn giữ trạng thái `NOT VERIFIED`; Write Gate và Bookmarklet LTS giữ `NO-GO`.)*

## v2026.12.24.1630 (2026-12-24)
- **Sửa lỗi CSS `font:` shorthand & In đậm tiêu đề tool**: Thay `inherit` không hợp lệ trong `font:` shorthand của `THEME_CSS` bằng biến `var(--f)` (`$6`), giúp tiêu đề **TdyTools - UMS Grade Helper | v...** (`700 15.5px`), tiêu đề mục, badge học kỳ và các nút bấm hiển thị đậm rõ nét đúng thiết kế trên mọi trình duyệt. Bổ sung `flex-wrap: wrap` cho `.tdy-head` tránh vỡ tiêu đề khi cửa sổ hẹp.
- **Preview Studio hỗ trợ xem giao diện Desktop trên Mobile**:
  - Tự động thu phóng khung giả lập Desktop chuẩn (`1280×820`, tùy chọn `1366` / `1440`) vừa khít chiều ngang điện thoại (`Vừa màn`), kèm thanh thu phóng nhanh (`50%`, `75%`, `100%`, `−`, `+`) và cuộn chạm mượt (`-webkit-overflow-scrolling: touch`).
  - Gom bảng điều khiển thành ngăn kéo trượt (`Điều khiển`) và tách thanh 4 tab màn hình có thể cuộn ngang trên mobile để không che khuất khung xem trước.
  - Bổ sung hàm thuần `computeDesktopPreviewScale` và unit test tương ứng trong `preview/preview-logic.mjs` & `preview/preview-logic.test.mjs`.

## v2026.12.23 - 06:30 (`2026.12.23.0630`)

- **Variant C (TdyTools Hybrid) — 1:1 Structural Parity (`C1`–`C4`)**:
  - **Header**: Moved `#AA4400` semester badge `.tdy-year` to right cluster next to close `×` button.
  - **C1 (CourseList)**: Added quick filter pills (`Tất cả / Chưa cài / Đã cài`), inline active-highlighted preset weight chips (`1,2`, `1,1,2`, `1,1,1,2`, `1,2,2`), and full-grid bordered `.tdy-tbl` class table.
  - **C2 (GradeInput)**: Added CSP-safe upload SVG icon, `"Khuyên dùng · Nhanh & chính xác 1:1"` pill, teal upload CTA, shortcut key badge, safety hints, and local-privacy footer note.
  - **C3 (Preview)**: Added quick filter pills (`Tất cả / Chỉ ô thay đổi / Cần chú ý`), `← Quay lại` Step 1 button, and dynamic Save CTA count.
  - **C4 (Summary)**: Upgraded to 5-column full-grid table showing all `KT1`–`KT5` rows with muted italic `"Chưa mở hệ số"` for unconfigured columns.
  - **Preview Studio**: Fixed `buildPreviewCssOverrides` radius separation (`8px` panels vs `6px` controls) and live `.tdy-brand-svg` swatch sync.

Tất cả các thay đổi đáng chú ý của dự án được ghi nhận tại đây theo chuẩn [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) và quy ước phiên bản GMT+7 (`vyyyy.MM.dd.HHmm`).

## [2026.12.22.2306]
### Changed
- Áp dụng toàn bộ ngôn ngữ thiết kế **Variant C — TdyTools Hybrid** (`DESIGN.md`) cho 4 màn hình modal trong `src/core/ums-grade-helper.js` mà giữ nguyên 100% logic nghiệp vụ và quy tắc ô trống/điểm `0`:
  - **Header sáng thương hiệu:** Nền `#FFFFFF`, viền trên `3px solid #0B5D56`, biểu tượng `d>` nội tuyến dựng bằng `createElementNS` (không dùng `innerHTML`), giữ nguyên badge học kỳ `#AA4400`.
  - **Hệ màu & Bảng dữ liệu:** Nền modal `#F8FAFC`, nút chính & trạng thái điền mới `#0B5D56`, bảng kẻ ô đầy đủ `#CBD5E1` với tiêu đề dính `#E2E8F0` và font stack an toàn CSP (`Be Vietnam Pro` / `JetBrains Mono` / system fallback).
  - **Cấu trúc luồng 3 bước & KPI:** Thêm thanh tiến trình 3 bước (*Nạp dữ liệu → Xem trước & Đối chiếu → Lưu lên UMS*) và bố cục 2 cột (`.tdy-grid-2`) ở màn hình Nhập điểm; thêm lưới 3 thẻ KPI (`.tdy-kpi-grid`) và thanh tiến độ ngang (`.tdy-prog-track`) ở màn hình Xem tiến độ.
- Đồng bộ giao diện Preview Studio (`preview/*`) và trang tài liệu (`docs/index.html`) theo hệ token Variant C (`#0B5D56`, bo góc `8px`/`6px`).

## [2026.12.22.2150]
### Fixed
- Điều chỉnh quy tắc xử lý ô điểm từ Excel đúng nghiệp vụ thực tế UMS: chỉ **ô để trống** mới bỏ qua không nhập; ô ghi **`0`** luôn được coi là điểm `0` hợp lệ để gán `0` điểm (bỏ tùy chọn *"Bỏ qua ô 0 từ Excel"* và trạng thái `zero_conflict` *"Giữ X (file = 0)"*).
- Đồng bộ dữ liệu mô phỏng Preview Studio sát thực tế UMS (bỏ trạng thái giả lập khóa từng mã SV) và sửa lỗi chồng khung iframe khi bấm nút điều hướng trong Preview.

## [2026.12.22.1908]
### Changed
- Tinh giản 25 điểm UI/text (#1–#25) trên toàn bộ 4 màn hình mà giữ nguyên 100% logic nghiệp vụ và độ rõ nghĩa:
  - **Bảng Xem trước:** Bỏ tiền tố dư `"Mới: "` và `"= "` ở ô điểm (màu nền & badge đã phân biệt rõ), thay `"(trống)"` bằng `"—"`; rút gọn `"File = 0, giữ X"` → `"Giữ X (file = 0)"`, `"Khóa (X)"` → `"Khóa · X"`, bổ sung tooltip (`title`) chi tiết khi di chuột.
  - **Badge `statsBar`:** Chỉ hiển thị badge có số lượng `> 0` (hoặc 1 badge `"Không có thay đổi"` khi tất cả bằng 0).
  - **Khung Modal & Form:** Rút gọn subtitle, tiêu đề ghép cột (`"Ghép cột điểm"`), checkbox (`"Chỉ điền ô trống"`, `"Bỏ qua ô 0 từ Excel"`), nút hành động (`"Xem trước →"`, `"Lưu điểm"`, `"Copy bảng Excel"`, `"Điền theo Mã môn"`), bỏ đoạn mô tả dán trùng lặp (gộp vào placeholder).
  - **CourseList & Xem điểm:** Bỏ emoji trang trí và nhãn học kỳ trùng lặp trong banner, rút gọn badge trạng thái lớp, ẩn khối ghi chú trống của môn học, chuẩn hóa câu chữ các nút điều hướng.

## [2026.12.22.1830]
### Changed
- Đồng bộ toàn bộ giao diện modal, bảng xem trước, nhãn học kỳ `.hitec-year`, thẻ cấu hình và nút bấm Bootstrap 3 theo ngôn ngữ thiết kế phẳng thực tế của cổng UMS (`cd.huemed-univ.edu.vn`: header `#365f91`, thân `#f2f2f2`, card `#ffffff`, bảng kẻ ô `#dddddd` / header `#d2d2d2`, nút `#337ab7`, font `Tahoma, Arial, sans-serif`).
- Gom toàn bộ CSS dùng chung vào 1 thẻ `<style id="tdy-ums-theme">` phạm vi hóa trong `#tdy-nhapdiem-overlay` để không ảnh hưởng CSS gốc của UMS và giảm đáng kể dung lượng bản Bookmarklet.
- Tự động hiển thị phím tắt dán theo hệ điều hành (`⌘+V` trên macOS, `Ctrl+V` trên Windows/Linux).
- Đồng bộ màu nền badge cảnh báo sai trang trong `background.js` sang `#062f3c`.
- Thống nhất định dạng phiên bản sang `vyyyy.MM.dd.HHmm` (`v2026.12.22.1830`) cho cả tên hiển thị, manifest và tệp đóng gói.

## [2026.12.22.1600]
### Fixed
- Tách trạng thái `zero_conflict` khi tùy chọn *"Bỏ qua ô 0"* đang bật mà ô trên UMS đã có điểm `> 0`: hiển thị rõ `⚠️ File = 0, giữ <điểm cũ>` kèm badge cảnh báo thay vì hiện `(trống)` âm thầm.
- Khóa nút Lưu khi không có ô điểm nào thay đổi (`Điền mới + Ghi đè === 0`) và chỉ gửi POST cho những cột thực sự có thay đổi (`changedCols`).
- Báo số dòng lỗi khớp chính xác với số dòng Excel thực tế (`Dòng Excel N · MSSV ...`) khi file có dòng tiêu đề.

## [2026.12.22.1445]
### Added
- Khởi tạo cấu trúc Monorepo dùng chung 1 lõi cho cả **Chrome Extension (Manifest V3)** và **Bookmarklet**.
- Cơ chế kích hoạt tối thiểu quyền (`activeTab`, `scripting`, không xin `host_permissions`) chỉ chạy khi bấm icon trên thanh công cụ tại `cd.huemed-univ.edu.vn`.
- Bộ icon chuẩn `16/32/48/128px` PNG và SVG thương hiệu TdyTools (`#0b5d56`).
- Script `scripts/build.mjs` tự động đóng gói file `.zip` nộp CWS, nén Bookmarklet 1 dòng ASCII-only và cập nhật `docs/latest.json`.
- Script `scripts/verify.mjs` tự kiểm thử tĩnh, hồi quy logic và quét rò rỉ dữ liệu cá nhân cho repo công khai.
- Trang `docs/privacy-policy.html` (song ngữ Việt – Anh), `docs/index.html` cho GitHub Pages, bộ tài liệu nộp duyệt `store-assets/CWS_SUBMISSION_GUIDE.md` và GitHub Actions `.github/workflows/release.yml`.

## [2026.12.22.1130]
### Fixed
- Chặn cứng nhập nhầm lớp khi tỷ lệ khớp MSSV dưới 80% và thêm cột `MSSV (File)` cạnh `MSSV (UMS)` trong bảng xem trước.
- Đồng bộ nhận diện ô `0.0` chưa nhập điểm (`isExistingScoreEmpty`) giữa Preview và lưu đa cột khi bật *"Chỉ điền ô trống"*.
- Làm sạch sai số dấu phẩy động IEEE-754 từ Excel (`8.1999999999999993` → `8.2`).
- Mở rộng nhận diện sheet XML `xl/worksheets/sheet*.xml` và hiển thị rõ các cột KT bị tắt trong banner Preview.
