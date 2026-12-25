# AUD-26 — XLSX Parser Hardening, Resource Safety & Post-AUD-25 Verification Report

- **Repository:** `rinaheart/tdytools-ums-grade-helper`
- **Audit ID:** `AUD-26`
- **Ngày thực hiện:** `2026-12-25` (UTC+7)
- **Phiên bản baseline (AUD-25):** `v2026.12.25.1616` (GitHub `main` commit `3e811cc29112900573dfb9cef0de064df600e75f`, CI Run #2 `51765283491` — `SUCCESS`, Artifact `17839987854`)
- **Phiên bản sau khắc phục (AUD-26):** `v2026.12.25.1827` (`2026-12-25T18:27:33+07:00`)
- **Toolchain xác minh:** Node `v22.24.0`, npm `10.9.9`, `terser@5.51.4`, `express@5.3.0`
- **Trạng thái Git:** Không commit, không push, không tạo tag, không tạo GitHub Release, không deploy. *(Lưu ý môi trường: thư mục workspace không chứa `.git`, nên baseline được đối chiếu trực tiếp qua `version.json`, SHA-256 nguồn/artifact và báo cáo `AUD-25-REPORT.md`.)*

---

## 1. Xác minh Baseline & Post-AUD-25 Addendum

1. Đã bổ sung **Section 13 — Post-AUD-25 Verification Addendum** và cập nhật dòng `GitHub CI` trong bảng Release Gate Matrix của `docs/audit/AUD-25-REPORT.md` với số liệu thực tế từ GitHub Actions CI Run #2 (`51765283491`, commit `3e811cc29112900573dfb9cef0de064df600e75f`, Artifact `17839987854`), giữ nguyên lịch sử Sections 1–12.
2. Đối chiếu SHA-256 của tệp lõi trước và sau AUD-26:
   - `src/core/ums-grade-helper.js` (trước AUD-26 / baseline `v2026.12.25.1616`): `7d523b4a208d3be88f0579b883e07eab4de10af974f9e871f8cb07cf1c027e48`
   - `src/core/ums-grade-helper.js` (sau AUD-26 / `v2026.12.25.1827`): `374ddb0833938fbbe866435fe3221d58c82417434f4d8125a6a326502bf64298`

---

## 2. Risk Register trước khi khắc phục (`parseXlsxBuffer()`)

| ID | Mức độ | Tên rủi ro | Tác động trước AUD-26 | Trạng thái sau AUD-26 |
| --- | --- | --- | --- | --- |
| **XLSX-01** | P2 | Không có giới hạn số dòng XML (`<row>`) | Bảng tính hàng chục nghìn dòng có thể cấp phát `matrix` khổng lồ, gây treo/OOM tab trình duyệt | **CLOSED (PASS)** |
| **XLSX-02** | P2 | Không có giới hạn tổng số ô XML (`<c>`) | Một bảng tính ít dòng nhưng hàng trăm nghìn ô (hoặc ô rỗng/tham chiếu ngoài biên) gây cạn bộ nhớ và treo main thread | **CLOSED (PASS)** |
| **XLSX-03** | P2 | Không phân giải `workbook.xml` + `workbook.xml.rels` | Dò cứng `sheet1.xml` hoặc `sheet\d+.xml` theo thứ tự chữ cái → đọc nhầm sheet ẩn/sheet phụ khi worksheet đích nằm ở `sheet2.xml`/`sheet3.xml` hoặc chấp nhận cấu trúc OOXML hỏng | **CLOSED (PASS)** |
| **XLSX-04** | P1 | Không chặn ô lỗi Excel (`t="e"`, `#REF!`, `#DIV/0!`, ...) | Mã lỗi công thức bị bỏ lọt vào pipeline phân tích điểm thay vì dừng sớm tại tọa độ ô lỗi | **CLOSED (PASS)** |
| **XLSX-05** | P1 | Không chặn công thức `<f>` thiếu giá trị lưu sẵn `<v>` | Công thức chưa tính/chưa cache (`<f>` không có `<v>`) bị đọc thành chuỗi rỗng `""` và bị bỏ qua ngầm (mất dữ liệu điểm) | **CLOSED (PASS)** |
| **XLSX-06** | P2 | Làm tròn sớm `num.toFixed(2)` ngay trong `parseXlsxBuffer()` | Biến đổi ngầm điểm như `8.555` thành `8.56` trước khi tới `normScore()`, tạo sai lệch giữa nạp `.xlsx` và dán thủ công từ Excel | **CLOSED (PASS)** |
| **XLSX-07** | P1 | Giải nén toàn bộ entry ZIP không kiểm soát tổng dung lượng & metadata ZIP lỏng lẻo | Zip bomb / nhiều entry XML cộng dồn vượt RAM; giải nén cả sheet không dùng; không chặn ZIP mã hóa, chuẩn nén lạ, ZIP64, LFH/CD lệch hoặc entry trùng tên | **CLOSED (PASS)** |

---

## 3. Phân tích nguyên nhân gốc (Root Cause)

- **XLSX-01 & XLSX-02:** Phiên bản cũ chỉ giới hạn `MAX_XLSX_COLS = 500` ở bước ánh xạ cột nhưng không đếm tổng `<row>` và `<c>` trước khi duyệt và cấp phát `matrix`.
- **XLSX-03:** Phiên bản cũ quét mọi entry trong ZIP rồi tìm khóa `xl/worksheets/sheet1.xml` hoặc khóa đầu tiên khớp `/^xl\/worksheets\/sheet\d+\.xml$/i`, bỏ qua hoàn toàn ánh xạ OOXML chuẩn giữa `xl/workbook.xml` (`<sheet r:id="...">`) và `xl/_rels/workbook.xml.rels` (`<Relationship Id="..." Target="...">`).
- **XLSX-04 & XLSX-05:** Phiên bản cũ chỉ đọc `vEl.textContent` mà không kiểm tra thuộc tính `t="e"`, không kiểm tra tập mã lỗi Excel chuẩn và không phân biệt ô có `<f>` thiếu `<v>` với ô trống/ô `<f>` có `<v/>`.
- **XLSX-06:** Nhánh `t !== "s"` từng gọi `Number(rawV)` rồi `num.toFixed(2)` cho số nhiều hơn 2 chữ số thập phân để xử lý sai số IEEE-754, nhưng lại làm tròn sớm các giá trị hợp lệ (ví dụ `8.555`, `8.5555`, ký pháp khoa học) trước bước chuẩn hóa `normScore()`.
- **XLSX-07:** Phiên bản cũ giải nén mọi entry khớp `/^xl\/.*\.xml$/i` ngay khi quét Central Directory mà không có hạn mức tổng byte giải nén, không kiểm tra nhất quán LFH vs CD, không chặn cờ mã hóa (`gpFlag & 1` / `lfhFlag & 1`), không chặn ZIP64 (`0xffffffff`), không chặn trùng tên entry (phân biệt/không phân biệt hoa thường), và không hủy stream (`rd.cancel()` / `w.abort()`) ngay khi vượt ngưỡng.

---

## 4. Thay đổi cụ thể đã triển khai

### 4.1. Lõi `src/core/ums-grade-helper.js`
- Bổ sung hằng số an toàn: `MAX_XLSX_TOTAL_XML_BYTES = 24 * 1024 * 1024`, `MAX_XLSX_ROWS = 5000`, `MAX_XLSX_CELLS = 100000` (giữ nguyên `MAX_XLSX_BYTES = 15 * 1024 * 1024`, `MAX_XML_BYTES = 20 * 1024 * 1024`, `MAX_XLSX_COLS = 500`).
- **XLSX-07 (ZIP CD Indexing & Selective Streaming Decompression):**
  - Xác thực EOCD chính xác (`eocd + 22 + commentLen === bytes.length`), kiểm tra single-disk, `1 <= cdCount <= 4096`, chặn ZIP64 sentinel, duyệt chặt Central Directory đến đúng `pos === cdEnd`, chặn cờ mã hóa (`gp & 1`) và từ chối entry trùng tên (kể cả khác hoa/thường qua `seenLower`).
  - Lập chỉ mục `zipIndex` hoàn toàn **không giải nén**; chỉ giải nén lười (`readZipXml`) các entry cần thiết: `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, worksheet đích đã phân giải và `xl/sharedStrings.xml` (nếu có).
  - Kiểm tra chặt Local File Header (`0x04034b50`, không mã hóa, khớp method/tên/kích thước/CRC32 với CD khi không có cờ data descriptor bit 3, trong ranh giới `cdOffset`).
  - Hỗ trợ phương thức nén `0` (STORE) và `8` (DEFLATE), từ chối mọi method khác.
  - Theo dõi `entryBytes` (`<= 20 MB`) và `totalXmlBytes` (`<= 24 MB`) **trước** khi giữ chunk sau giải nén; khi vượt ngưỡng lập tức xóa mảng `parts`, gọi `rd.cancel()` và `w.abort()`, và ném lỗi rõ ràng; sau khi hoàn tất xác minh `entryBytes === uncompSize`.
- **XLSX-03 (OOXML Workbook & Relationship Resolution):**
  - Parse nghiêm ngặt `xl/workbook.xml` và `xl/_rels/workbook.xml.rels` (chặn `parsererror`).
  - Chọn `<sheet>` hiển thị đầu tiên (`state` không phải `hidden`/`veryHidden`, fallback `sheets[0]` chỉ khi mọi sheet đều ẩn).
  - Đọc `r:id` an toàn namespace cho cả Transitional OOXML (`http://schemas.openxmlformats.org/officeDocument/2006/relationships`) và Strict OOXML (`http://purl.oclc.org/ooxml/officeDocument/relationships`) với mọi tiền tố namespace (`r:`, `rel:`, `ns1:`, ...).
  - Đối chiếu `<Relationship Id="...">`, chặn `TargetMode="External"`, chặn URI scheme (`/^[a-z][a-z0-9+.-]*:/i`), dấu `\` và NUL, chuẩn hóa đường dẫn tương đối/dẫn đầu `/`, chặn mọi đoạn `..` (path traversal), buộc đích nằm trong `xl/*.xml` (khác `workbook.xml`/`sharedStrings.xml`) và có mặt trong `zipIndex`. Tuyệt đối không fallback mù sang `sheet1.xml`.
- **XLSX-01 & XLSX-02 (Row & Cell Quotas):**
  - Kiểm tra `byTag(shDoc, "row").length > MAX_XLSX_ROWS` và `byTag(shDoc, "c").length > MAX_XLSX_CELLS` (tính tất cả hàng/ô kể cả trống, lỗi, hoặc tham chiếu ngoài biên) trước khi cấp phát `matrix`, kèm bộ đếm `seenCells` trong vòng lặp.
- **XLSX-04 & XLSX-05 (Error Cells & Uncached Formulas):**
  - Chặn `t="e"` và mọi chuỗi khớp `EXCEL_ERR_RX` (`#NULL!`, `#DIV/0!`, `#VALUE!`, `#REF!`, `#NAME?`, `#NUM!`, `#N/A`, `#GETTING_DATA`, `#SPILL!`, `#CALC!`, `#FIELD!`, `#BLOCKED!`, `#CONNECT!`, `#EXTERNAL!`, `#UNKNOWN!`), báo rõ tọa độ ô (`Ô D12 lỗi Excel (#DIV/0!).`) mà không làm rò rỉ MSSV/tên sinh viên.
  - Chặn mọi ô chứa `<f>` nhưng không có `<v>` (`if (fEl && !vEl)`), kể cả ngoài cột điểm (ví dụ `Z10`), đồng thời chấp nhận hợp lệ `<f>...<v/>` (giá trị rỗng đã được Excel tính sẵn).
- **XLSX-06 (Raw Precision Preservation):**
  - Gỡ bỏ hoàn toàn nhánh `num.toFixed(2)` trong `parseXlsxBuffer()`; trả về chuỗi XML gốc (sau `.trim()`) để `normScore()` xử lý đồng nhất tuyệt đối giữa nạp `.xlsx` và dán thủ công.

### 4.2. Tối ưu nén lớp CSS 1 lượt cho Bookmarklet (`scripts/build.mjs`) & Kiểm định (`scripts/verify.mjs`)
- Nâng cấp bước tạo Bookmarklet trong `scripts/build.mjs` từ bảng `BM_CLS_MAP` bán phần sang bộ rút gọn 1 lượt tất định (sắp xếp theo tần suất giảm dần, hòa theo thứ tự từ điển, bảo toàn nguyên vẹn ID `#tdy-nhapdiem-overlay` và `#tdy-ums-theme`) chỉ áp dụng cho bản Bookmarklet (không ảnh hưởng Extension MV3 hay Preview Studio). Nhờ đó Bookmarklet sau khi tích hợp đầy đủ `XLSX-01..07` đạt **`65,285` ký tự (`< 65,536`)** mà không hạ bất kỳ giới hạn an toàn nào.
- Cập nhật `scripts/verify.mjs` xác minh đủ 6 hằng số XLSX (`MAX_XLSX_BYTES`, `MAX_XML_BYTES`, `MAX_XLSX_TOTAL_XML_BYTES`, `MAX_XLSX_COLS`, `MAX_XLSX_ROWS`, `MAX_XLSX_CELLS`), sự hiện diện của `xl/workbook.xml` + `xl/_rels/workbook.xml.rels`, và cấm sự tồn tại của `num.toFixed(2)` trong `content.js`.

---

## 5. Bảng giới hạn tài nguyên mới & Cơ sở thiết kế

| Hằng số | Giá trị | Ý nghĩa & Cơ sở |
| --- | --- | --- |
| `MAX_XLSX_BYTES` | `15 MB` (`15,728,640` bytes) | Chặn tệp đầu vào quá lớn ngay trước khi đọc ZIP; đủ rộng cho danh sách lớp đại học thực tế (thường `< 500 KB`) |
| `MAX_XML_BYTES` | `20 MB` (`20,971,520` bytes) | Chặn 1 entry XML đơn lẻ bung nén quá lớn (zip bomb 1 entry) ngay trong luồng `DecompressionStream` |
| `MAX_XLSX_TOTAL_XML_BYTES` | `24 MB` (`25,165,824` bytes) | Chặn tấn công cộng dồn nhiều entry XML (`workbook.xml` + `rels` + `sheet` + `sharedStrings.xml`) gây OOM trình duyệt |
| `MAX_ZIP_ENTRIES` (CD) | `4,096` entries | Chặn ZIP chứa hàng chục nghìn entry rác gây nghẽn duyệt Central Directory |
| `MAX_XLSX_COLS` | `500` cột | Giới hạn bề rộng bảng tính an toàn cho ánh xạ cột |
| `MAX_XLSX_ROWS` | `5,000` dòng XML | Đủ gấp ~50 lần sĩ số một lớp học phần thực tế nhưng chặn hẳn bảng tính hàng trăm nghìn dòng gây treo UI |
| `MAX_XLSX_CELLS` | `100,000` ô XML | Chặn ma trận quá lớn (`rows × cols` hoặc 1 hàng chứa trăm nghìn ô rỗng) trước khi cấp phát `matrix` |

---

## 6. Ma trận kết quả kiểm thử (Test Matrix)

> **Phân biệt rõ tầng kiểm chứng:** Không gộp kết quả Node VM/mock thành browser E2E và không gán trạng thái đã kiểm chứng cho UMS production.

| Tầng kiểm chứng | Bộ kiểm thử / Công cụ | Phạm vi xác minh | Kết quả thực tế |
| --- | --- | --- | --- |
| **Tầng 1 — Node Unit / Integration / Adversarial** | `npm test` (`node --test`, Node `v22.24.0`, `DecompressionStream` thật + `MiniDOMParser` hỗ trợ namespace, 100% fixture tổng hợp) | Toàn bộ `tests/p0`, `p05`, `p21`, `p25`, `preview/preview-logic.test.mjs`, và `tests/p26-xlsx-hardening.test.mjs` (XLSX-01..07: 4999/5000/5001 dòng + dòng trống; 99999/100000/100001 ô + ô trống/1 dòng/không đều/invalid-ref; `sheet2.xml`/`sheet3.xml`/renamed/prefix `rel:`/Strict OOXML/missing workbook/missing rels/missing target/`External`/URI/traversal `..`; cached formula/`<v/>`/missing `<v>` ở `D12` & `Z10`/7 mã lỗi `#REF!`..`#NULL!`/zero data leak; bảo toàn độ chính xác `8.5`..`8.123456789012345` + đối chiếu `normScore()`; selective decompression bỏ qua sheet 25 MB không dùng, zip bomb 21 MB & tổng > 24 MB bị hủy `cancel()`/`abort()` giữa luồng, STORE method, encrypted CD/LFH, method `9`, ZIP64, LFH/CD mismatch, out-of-bounds, malformed CD/EOCD, duplicate entries hoa/thường, XML hỏng) | **31/31 PASS, 0 fail, 0 skip** (`6.4s`) |
| **Tầng 2 — Static, Security, Parity & Reproducibility** | `npm ci`, `npm audit --omit=dev`, Build #1 → `npm run verify` → Build #2 | Lockfile bất biến, `0` lỗ hổng `npm audit`, Manifest V3 permissions `["activeTab","scripting"]` (không `host_permissions`), ZIP CRC32/headers/timestamps, Bookmarklet `65,285` chars (`< 65,536`, 1 line, `0 %XX`, `0` non-ASCII), `docs/` === `dist/` byte-for-byte, Build #1 === Build #2 SHA-256, `0` rò rỉ dữ liệu riêng tư | **PASS (4/4 verify + 100% SHA-256 parity)** |
| **Tầng 3 — Headless Chromium Browser Check (Preview Studio)** | `playwright-cli` trên `http://localhost:3000/preview/` (`1280×800`, `DecompressionStream` + `DOMParser` thật của Chromium, fixture `.xlsx` nhị phân tổng hợp) | (1) Nạp `DSSV_AUD26_sheet2.xlsx` (có `sheet1.xml` ẩn và `sheet2.xml` hiển thị): khớp `15/15` SV mẫu (`24Y1001`–`24Y1015`), giữ nguyên `8.555 (!)` kèm badge `1 ô ≥2 thập phân`, giữ nguyên điểm `0` và công thức đã cache `8.5`. (2) Nạp `DSSV_AUD26_err.xlsx` (ô `D12` `#DIV/0!`): chặn sạch với thông báo `Lỗi đọc tệp .xlsx: XLSX: Ô D12 lỗi Excel (#DIV/0!).`. Kiểm tra console trình duyệt: `0` errors, `0` warnings. | **PASS (0 console errors)** |
| **Tầng 4 — UMS Production Live (`P0-04`)** | Không thực thi (theo ràng buộc an toàn) | `P0-04 Global AJAX Hooks` & `P0-04 Live Request` trên `cd.huemed-univ.edu.vn` | **`NOT VERIFIED`** |

---

## 7. Chứng minh tương thích ngược (Backward Compatibility)

- `normScore()` và `isExistingScoreEmpty()` không thay đổi bất kỳ dòng mã nào (được xác minh tự động trong cả `scripts/verify.mjs` lẫn `tests/p26-xlsx-hardening.test.mjs`).
- Mọi giá trị mẫu (`8.5`, `8.50`, `8.555`, `8.5555`, `0`, `0.0`, `1.5e-2`, `8.5e0`, `8.123456789012345`, `vắng`) đi qua `parseXlsxBuffer()` cho ra kết quả `normScore()` **đồng nhất 100%** với dán thủ công từ bảng tính.
- Toàn bộ nghiệp vụ nhập điểm, ghép cột, chặn `< 80%` khớp MSSV, phân biệt ô trống vs `0`, khóa trùng MSSV nguồn/DOM, `buildMarkInputPayload()`, luồng lưu nhiều cột và cấu hình MV3 (`permissions: ["activeTab", "scripting"]`, không `host_permissions`) không bị thay đổi.
- Toàn bộ 24 test hồi quy trước AUD-26 (`p0`, `p05`, `p21`, `p25`, `preview-logic`) tiếp tục PASS 100%.

---

## 8. Giới hạn còn tồn tại (Ngoài phạm vi AUD-26)

1. **Multi-sheet UI selector:** Trình đọc hiện chọn worksheet hiển thị đầu tiên theo `xl/workbook.xml`; chưa có giao diện chọn sheet thủ công nếu giảng viên có nhiều sheet hiển thị trong cùng tệp `.xlsx`.
2. **Định dạng đặc biệt không hỗ trợ:** Tệp `.xlsx` mã hóa mật khẩu, định dạng ZIP64 (`> 4 GB` / `0xffffffff`), chuẩn nén ngoài STORE/DEFLATE, và quy đổi tự động serial date Excel không thuộc phạm vi hỗ trợ (bị từ chối rõ ràng hoặc giữ chuỗi thô).
3. **Dư địa dung lượng Bookmarklet hẹp:** Bookmarklet hiện ở mức `65,285 / 65,536` ký tự (chỉ còn dư `251` ký tự) — tiếp tục khẳng định không thể mở rộng dài hạn cho Bookmarklet (LTS = `NO-GO`).
4. **Xác minh UMS Production (`P0-04`):** Chưa thực hiện kiểm chứng `Global AJAX Hooks` và `Live Request` trên cổng UMS thật (`NOT VERIFIED`).

---

## 9. Tóm tắt Diff, Tệp thay đổi & Số liệu Build

### Danh sách tệp tạo mới / chỉnh sửa trong AUD-26
- `src/core/ums-grade-helper.js` — Hardening toàn diện `parseXlsxBuffer()` (`XLSX-01..07`) + hằng số giới hạn mới.
- `scripts/build.mjs` — Rút gọn lớp `.tdy-*` 1 lượt tất định chỉ dành cho Bookmarklet.
- `scripts/verify.mjs` — Cập nhật kiểm định hằng số XLSX, OOXML rels và cấm `num.toFixed(2)`.
- `tests/p26-xlsx-hardening.test.mjs` *(tạo mới)* — 7 nhóm test đối kháng & hồi quy XLSX (`XLSX-01..07`, 100% fixture tổng hợp).
- `docs/audit/AUD-25-REPORT.md` — Bổ sung Section 13 Post-AUD-25 Addendum (CI Run #2 `51765283491`) và cập nhật dòng `GitHub CI`.
- `docs/audit/AUD-26-REPORT.md` *(tạo mới)* — Báo cáo kiểm định & khắc phục AUD-26.
- `version.json`, `docs/latest.json`, `docs/NhapDiem_v2026.12.25.1827_Bookmarklet.js` *(thay bản `1616`)*, `CHANGELOG.md`, `README.md`, `docs/DEV.md`, `store-assets/CWS_SUBMISSION_GUIDE.md` — Đồng bộ phiên bản `v2026.12.25.1827` và tài liệu giới hạn XLSX.

### Số liệu Build & Xác minh tái lập (Build #1 vs Build #2)

| Artifact | Kích thước | Build #1 SHA-256 | Build #2 SHA-256 | Parity |
| --- | --- | --- | --- | --- |
| `dist/NhapDiem_v2026.12.25.1827_Bookmarklet.js` | `65,285` chars (`< 65,536`) | `757842d5bb8186be819e4a55c2a2f97e81a32daf118aca8b2bcd476e59bae155` | `757842d5bb8186be819e4a55c2a2f97e81a32daf118aca8b2bcd476e59bae155` | **100% IDENTICAL** |
| `docs/NhapDiem_v2026.12.25.1827_Bookmarklet.js` | `65,285` chars | `757842d5bb8186be819e4a55c2a2f97e81a32daf118aca8b2bcd476e59bae155` | *(không đổi sau build)* | **MATCHES `dist/` BYTE-FOR-BYTE** |
| `dist/TdyTools-UMS-Grade-Helper-v2026.12.25.1827.zip` | `60,268` bytes | `8bf7504257ccb335fa89dd6b30e611cd44faef3a7b760bcfdf2a90b28773391f` | `8bf7504257ccb335fa89dd6b30e611cd44faef3a7b760bcfdf2a90b28773391f` | **100% IDENTICAL** |
| `docs/latest.json` | — | `bcd7672a0e8ad336afa10e594b7f21ba7bdf7fca24a8e61fac2bb4b9a1a47a13` | `bcd7672a0e8ad336afa10e594b7f21ba7bdf7fca24a8e61fac2bb4b9a1a47a13` | **UNCHANGED BY DEV BUILD** |

---

## 10. Release Gate Matrix (Cập nhật sau AUD-26)

| Hạng mục / Gate | Trạng thái | Ghi chú & Bằng chứng |
| --- | --- | --- |
| **XLSX Parser Hardening (`XLSX-01..07`)** | **PASS** | 31/31 Node tests PASS + Headless Chromium Preview Studio verified (`0` console errors) |
| **Build Reproducibility & Artifact Integrity** | **PASS** | Local Build #1 === Build #2 (Bookmarklet `65,285` chars, ZIP `60,268` bytes); `docs/` === `dist/`; `npm run verify` 4/4 PASS |
| **GitHub Actions CI (AUD-25 Baseline)** | **PASS** | CI Run #2 `51765283491` PASS trên commit `3e811cc29112900573dfb9cef0de064df600e75f` |
| **GitHub Actions CI (AUD-26 `v2026.12.25.1827`)** | **PENDING PUSH** | Chờ người dùng review & commit/push lên `main` |
| **`P0-04` Global AJAX Hooks (UMS Live)** | **NOT VERIFIED** | Chưa kiểm chứng trên UMS thật |
| **`P0-04` Live Request / CSRF (UMS Live)** | **NOT VERIFIED** | Chưa kiểm chứng trên UMS thật (không gửi POST production) |
| **Write Gate (UMS Production Release)** | **NO-GO** | Bị chặn cho tới khi `P0-04` được xác minh trực tiếp |
| **Bookmarklet LTS** | **NO-GO** | Chặn cứng bởi trần `65,536` ký tự (còn dư `251` ký tự) |
| **Extension v2.0 Write Adapter** | **NO-GO** | Ngoài phạm vi AUD-26 và chờ `P0-04` |

---

## 11. Post-AUD-26 Addendum (CI Run #3 & Chuyển tiếp sang AUD-27)

- **Kết quả GitHub Actions CI thực tế cho AUD-26 (`v2026.12.25.1827`)**:
  - Commit trên `main`: `82e9482b1df6d67450e6b87101f740debd1f8bd4`
  - GitHub Actions Workflow Run #3: **`51845551219` — SUCCESS** (`31/31` tests PASS, Build #1/#2 & `npm run verify` PASS).
- **Đóng các điểm còn mở về tính toàn vẹn ZIP trong AUD-27 (`v2026.12.26.0428`)**:
  - Các giới hạn còn lại sau AUD-26 ở lớp ZIP của `parseXlsxBuffer()` — gồm **tính và đối chiếu CRC32 thực tế theo luồng (STORE + DEFLATE)**, **xác thực đầy đủ Data Descriptor (bit 3 có/không chữ ký `0x08074b50`) thay vì bỏ qua đối chiếu LFH/CD**, **kiểm tra chống chồng lấn span/LFH/DD và biên `cdOffset` toàn archive**, cùng **giải mã tên tệp fatal UTF-8 / bit 11 và kiểm tra TLV extra field (`0x7075`, `0x0001`)** — đã được khắc phục và kiểm thử đầy đủ trong `AUD-27` (xem chi tiết tại `docs/audit/AUD-27-REPORT.md`).

