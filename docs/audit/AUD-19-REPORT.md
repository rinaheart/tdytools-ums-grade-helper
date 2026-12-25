# AUD-19: Post-Remediation Validation & CSRF Verification Preparation

**Dự án:** `tdytools-ums-grade-helper` (TdyTools - UMS Grade Helper)  
**Baseline đánh giá:** `v2026.12.24.1630` (sau Pha 0 Controlled Remediation)  
**Ngày thẩm định:** 2026-12-25 (UTC+7)  
**Chế độ thực hiện:** Independent Read-Only Audit (không sửa mã nguồn, test, build config, version hay gửi request ghi lên UMS production).

---

## 1. Executive Summary

Pha 0 Controlled Remediation đã giải quyết đúng trọng tâm 3 rủi ro cốt lõi về toàn vẹn dữ liệu (`P0-01` Duplicate MSSV, `P0-02` ghép cặp DOM theo hàng `<tr>`, `P0-03` phân biệt `failed` với `unknown` và theo dõi trạng thái từng cột) và bước đầu chuẩn hóa kiểm tra HTTP status (`P1-01`). Tuy nhiên, quá trình thẩm định độc lập phát hiện **3 lỗi mức P1**, **3 điểm tồn đọng mức P2** và **1 lỗi nhỏ mức P3** chưa được bao phủ trong Pha 0 — nổi bật là **race condition do không khóa điều khiển mapping/filter trong lúc đang lưu nhiều cột (`AUD19-P1-01`)**, **timeout chỉ đo đến lúc nhận response header mà không bao phủ `response.text()` kèm 2 hàm `fetch()` thô còn sót trong `scanSingleClass` (`AUD19-P1-02`)**, và **nhánh lưu 1 cột (`isSingleCurCol`) cùng lúc nạp DOM ban đầu chưa kiểm tra trùng MSSV trong bảng UMS (`AUD19-P1-03`)**. Ngoài ra, **P0-04 (CSRF Contract) vẫn ở trạng thái `NOT VERIFIED`** vì chưa có bằng chứng thực địa từ DevTools Network trên UMS thật.

Do đó, **chưa có cổng phát hành nào đạt `GO` tuyệt đối** ngoại trừ nền tảng kỹ thuật của Pha 0 đạt `PASS (CONDITIONAL GO cho các bước tiếp theo)`. Cần hoàn tất bước xác minh CSRF thực địa ngoài IDE và vá 3 lỗi P1 trước khi đóng băng Bookmarklet LTS.

---

## 2. Baseline xác minh

| Hạng mục | Giá trị đo thực tế | Trạng thái |
| :--- | :--- | :--- |
| Phiên bản baseline | `v2026.12.24.1630` | Khớp `version.json`, `package.json`, `README.md`, `CWS_SUBMISSION_GUIDE.md` |
| Core source (`src/core/ums-grade-helper.js`) | `2,624` dòng / `125,475` bytes | Read-only verified |
| Bookmarklet build (`dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js`) | `64,130` ký tự (`97.85%` ngưỡng `65,536`) | Bit-for-bit reproducible |
| Bookmarklet SHA-256 | `2125665a5c91bf1a3014ed1aa838c7374ff178708aeab2501b23028238c1e757` | Xác nhận nhất quán |
| Automated unit tests (`npm test` / `p0-remediation` + `preview`) | `11/11 PASS` (`5/5` Pha 0 + `6/6` Preview) | Đạt ở mức unit/logic, chưa phải E2E |
| Build & Verify (`npm run build`, `npm run verify`) | `PASS` | Cảnh báo: `npm run build` luôn ghi đè `docs/latest.json` (`scripts/build.mjs:183`) |

---

## 3. Kết quả review từng finding P0/P1 (AUD-19A)

| Finding | Thành phần kiểm tra | Kết luận thẩm định | Ghi chú bằng chứng |
| :--- | :--- | :--- | :--- |
| **P0-01** Duplicate MSSV | `detectDuplicateMsvs` (`src/core/ums-grade-helper.js:143–181`) & cổng chặn `bSave.disabled` (`L2204`, `L2209`) | **PASS có điều kiện** | Phát hiện đủ 3 loại trùng (cùng điểm, khác điểm, có dòng trống) trên toàn bộ dữ liệu đầu vào trước khi ghi. **Thiếu sót:** mới kiểm tra trùng ở dữ liệu nguồn (Excel/Clipboard), **chưa kiểm tra trùng MSSV trong chính DOM bảng UMS** tại `L1638` (`msvMap.set(r.msv, r)` ghi đè âm thầm). Xem `AUD19-P1-03`. |
| **P0-02** DOM Row Integrity | `extractUmsFormRows` (`L183–211`) | **PASS có điều kiện** | Ghép cặp từng `tr` lấy `maSinhVien` + `diem` trực tiếp trong cùng hàng, bỏ qua hàng header/phân cách không có cặp input hợp lệ. **Thiếu sót:** nhánh lưu 1 cột hiện hành (`isSingleCurCol`, `L2304–2320`) đi qua `teaching_LuuDiemQTHT()` của UMS và không dùng `extractUmsFormRows`; đồng thời khởi tạo `rows` tại `L1628–1639` vẫn dùng `msvMap.set` không chặn trùng. |
| **P0-03** Multi-col Save & Partial Retry | `createMultiColSaveSession` (`L213–228`), `bSave.onclick` (`L2302–2456`) | **PASS có điều kiện** | Phân tách trạng thái `pending` / `saved` / `failed` / `unknown` theo từng cột, không tự động retry cột `unknown`. **Thiếu sót:** tồn tại race condition khi người dùng thao tác UI trong lúc đang lưu (`AUD19-P1-01`) và thiếu một số trường trong `fingerprint` (`AUD19-P2-02`). |
| **P0-04** CSRF Contract | `docs/audit/CSRF-CONTRACT.md` | **NOT VERIFIED** | Giữ nguyên payload, chưa thêm token suy đoán — quyết định đúng nguyên tắc an toàn. Bắt buộc xác minh thực địa qua DevTools Network trước khi cho phép `GO` ghi dữ liệu. |
| **P1-01** HTTP Response & Timeout | `fetchWithTimeout` (`L82–98`), `classifyHttpResponse` (`L100–141`) | **PARTIAL PASS** | Thứ tự phân loại HTTP status (`401/403`, `404/405`, `5xx`, non-2xx, redirect/login HTML, JSON parse) hợp lý. **Thiếu sót:** `fetchWithTimeout` tắt timer ngay khi có response header (trước `res.text()`), không tách rõ `timeout` vs `network_error`, và `scanSingleClass` (`L746`, `L753`) vẫn gọi `fetch()` thô. Xem `AUD19-P1-02`. |

---

## 4. Timeout, Idempotency & Partial Retry Review (AUD-19B)

1. **Giới hạn bất khả kháng về Idempotency ở phía Client:**  
   UMS hiện không cung cấp `Idempotency-Key` cho endpoint lưu điểm và lưu hệ số. Do đó, **mọi cơ chế retry phía client không thể đảm bảo ngữ nghĩa *exactly-once***. Nếu request POST đã đến server và server ghi thành công nhưng phản hồi bị đứt kết nối hoặc quá thời gian chờ (`timeout`), client buộc phải đánh dấu là **`unknown`** và dừng tự động gửi lại — yêu cầu giảng viên tải lại trang UMS để đối chiếu trước khi thao tác tiếp. Thiết kế Pha 0 phân tách `unknown` khỏi `failed` là đúng hướng.
2. **Lỗ hổng đo Timeout trên body stream (`AUD19-P1-02`):**  
   Trong `fetchWithTimeout` (`L82–98`), `finally { clearTimeout(timer); }` chạy ngay khi `fetch()` giải quyết response headers. Nếu server UMS trả header `200 OK` rồi treo trong lúc truyền body (`await res.text()`), Promise sẽ treo vô thời hạn và không bao giờ kích hoạt `AbortController`.
3. **Thiếu phân tách `timeout` và `network_error`:**  
   Biến lỗi gộp chung trạng thái mạng/timeout khiến log và thông báo khó phân biệt rõ giữa lỗi mất mạng trước khi gửi (xác suất server chưa nhận cao hơn) với lỗi `AbortError` do quá giờ chờ (xác suất server đã nhận và đang xử lý cao hơn).
4. **Race condition khi đang lưu nhiều cột (`AUD19-P1-01`):**  
   Trong `bSave.onclick` (`L2302–2456`), code chỉ set `bSave.disabled = true` tại `L2337` mà không có cờ `isSaving` chặn gọi chồng ở đầu hàm, đồng thời **không khóa các dropdown trong `mapBar` và checkbox `onlyEmptyChk`** trong khi vòng lặp async đang chạy. Nếu người dùng đổi cột mapping hoặc tích `onlyEmptyChk` giữa chừng, `rebuildPreview()` sẽ chạy lại, ghi đè `currentPlan` và reset `saveSession` ngay giữa vòng lặp POST.

---

## 5. Fingerprint Completeness Review (AUD-19B)

Kiểm tra cấu tạo `fingerprint` tại `src/core/ums-grade-helper.js:2280–2295`:

| Thành phần cần có trong Fingerprint | Hiện trạng | Đánh giá |
| :--- | :--- | :--- |
| URL / đường dẫn lớp học phần hiện tại | Đã có (`location.pathname + location.search`) | Đạt |
| Chế độ `onlyEmpty` | Đã có | Đạt |
| Danh sách cột đích (`colCode`) + cặp `(msv, score)` sẽ ghi | Đã có | Đạt |
| Nguồn dữ liệu & cấu hình parse (`st.hasMsv`, `startRowIdx`, chỉ số cột nguồn `colMapping`) | **Chưa có** | Thiếu — nếu đổi cấu hình mapping nhưng vô tình ra cùng tập điểm hoặc đổi metadata nguồn, phiên không tự vô hiệu hóa rõ ràng |
| Học kỳ / năm học (`SEM_LABEL`) | **Chưa có** | Nên bổ sung để chống lẫn ngữ cảnh phiên |
| Ký tự phân tách & tránh va chạm (Delimiter collision) | Dùng `,` và `|` nối chuỗi thô (`fpParts.join("|")`) | Nên dùng `JSON.stringify` chuẩn hóa thay vì nối chuỗi bằng dấu phẩy/gạch đứng |
| Thứ tự khai báo biến `saveSession` | `let saveSession = null;` nằm ở `L2295` (sau closure `rebuildPreview` tại `L2289`) | Rủi ro Temporal Dead Zone (TDZ) nếu refactor gọi sớm; cần đưa lên trước `rebuildPreview` (`AUD19-P2-02`) |

---

## 6. AST / Build Isolation & `drop_console=true` (AUD-19C)

### Ma trận cách ly tính năng trên 3 target build

| Tính năng / Thành phần | Bookmarklet (`dist/NhapDiem_..._Bookmarklet.js`) | Chrome Extension (`dist/extension/content.js`) | Preview Studio (`preview/`) | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| `__TDY_ENABLE_MARK_VIEW__` (Xem điểm `MiddleCourseMark` KPI + nút mở nhanh) | `false` — **Đã loại bỏ sạch** (`Tiến độ trung bình`, `Mở trang Nhập điểm` không xuất hiện trong bundle) | `true` — Giữ nguyên đầy đủ | `true` — Giữ nguyên đầy đủ | **PASS** |
| `__TDY_ENABLE_DEPT_SYNC__` (Logic handler `Dept Sync` xuất TSV/Zalo/Import) | `false` — Logic handler (`L1260–1403`) đã bị loại bỏ | `true` — Giữ nguyên đầy đủ | `true` — Giữ nguyên đầy đủ | **PARTIAL** |
| DOM khởi tạo `syncBar` (`L902–944`, `L1592`: `bExpTsv`, `bExpZalo`, `bImpToggle`, `impBox`, `copyToClipboard`) | **VẪN TỒN TẠI TRONG BUNDLE** (chỉ bị ẩn bằng `syncBar.style.display = "none"` tại `L1403`) | Có (đúng yêu cầu) | Có (đúng yêu cầu) | **FAIL (`AUD19-P2-01`)** |
| Cờ `__TDY_ENABLE_*` chưa được thay thế | `0` lần xuất hiện | `0` lần xuất hiện | `0` lần xuất hiện | **PASS** |

### Kiểm tra an toàn `drop_console=true` (`scripts/build.mjs:159`)
- Toàn bộ `src/core/ums-grade-helper.js` chỉ có **duy nhất 1 lời gọi `console.*`** tại `L2621`: `console.error(e);` nằm ngay trước `alert(...)` trong khối `catch` ngoài cùng.
- Không có bất kỳ biểu thức nào mang side-effect bên trong `console.*`, không ảnh hưởng luồng xử lý lỗi hay thông báo người dùng.
- **Kết luận:** `drop_console=true` **AN TOÀN** cho Bookmarklet build hiện tại.

---

## 7. Bookmarklet Bundle Forensics (AUD-19D)

### Phân rã kích thước `dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js` (`64,130` ký tự)

- **Ngưỡng giới hạn `verify`:** `65,536` ký tự (còn dư **`1,406` ký tự = `2.15%`**).
- **Mục tiêu an toàn dài hạn:** `< 60,000` ký tự (hiện vượt `4,130` ký tự).

| Hạng mục thành phần trong bundle | Ước lượng dung lượng (ký tự) | Tỷ trọng | Ghi chú kỹ thuật |
| :--- | :--- | :--- | :--- |
| 1. Chuỗi ký tự tiếng Việt, nhãn UI, thông báo lỗi (`1,351` string literals) | `28,053` | `43.7%` | Thành phần chiếm dung lượng lớn nhất |
| 2. Chi phí escape `\uXXXX` do `ascii_only=true` (`1,026` chuỗi escape = `6,156` ký tự) | `~4,104` (phần dôi ra so với UTF-8 gốc) | `6.4%` | Đã nằm trong tổng string literals ở mục 1 |
| 3. CSS nhúng (`THEME_CSS` + inline style) | `~7,800` | `12.2%` | Đã nén shorthand nhưng còn lặp inline style ở một số phần tử |
| 4. XLSX parser thuần JS (`parseXlsxBuffer`, `L534–692`, ZIP/XML/inflate) | `~6,900` | `10.8%` | Cần thiết để đọc `.xlsx` offline không cần thư viện ngoài |
| 5. Logic nghiệp vụ `CourseList` (Set hệ số + quét lớp) | `~7,200` | `11.2%` | Cốt lõi MVP |
| 6. Logic nghiệp vụ `MiddleCourseMarkInput` (Nhập điểm + Preview + Multi-col Save) | `~9,600` | `15.0%` | Cốt lõi MVP |
| 7. Mã chết DOM `syncBar` chưa được tree-shake (`L902–944`, `L1592`) | `~1,650` | `2.6%` | Có thể loại bỏ hoàn toàn mà không ảnh hưởng tính năng |
| 8. Khung IIFE, helper DOM (`mkEl`, `mkCls`), SVG icon & wrapper `javascript:` | `~2,927` | `4.6%` | Tối thiểu cần thiết |

### Top 3 đề xuất tối ưu (xếp hạng theo hiệu quả / rủi ro hồi quy)

| Ưu tiên | Đề xuất | Tiết kiệm dự kiến | Rủi ro hồi quy | Tác động kiến trúc & bảo trì |
| :--- | :--- | :--- | :--- | :--- |
| **1** | Bọc toàn bộ phần khởi tạo DOM `syncBar` (`L902–944`), gắn DOM (`L1592`) và `copyToClipboard` vào trong `if (__TDY_ENABLE_DEPT_SYNC__)` (`AUD19-P2-01`) | `~1,500 – 1,800` ký tự | **Rất thấp** | Giảm ngay bundle xuống `~62,400` ký tự, dọn sạch dead DOM, đồng nhất 100% cơ chế AST isolation |
| **2** | Rút gọn một số chuỗi giải thích dài/lặp trong hộp thoại và thống nhất inline style về class CSS có sẵn (nhất là sửa luôn `L1655`, `L1672`) | `~1,000 – 1,500` ký tự | **Thấp** | Dễ bảo trì, không đụng logic nghiệp vụ |
| **3** | Đánh giá tắt `ascii_only=true` (dùng UTF-8 + `encodeURI` hợp lệ cho bookmark) — **CHỈ thử nghiệm riêng, không áp dụng mù quáng** | `~3,500 – 4,100` ký tự | **Trung bình – Cao** | Rủi ro lỗi copy-paste trên một số trình duyệt/quản lý bookmark cũ khi có ký tự Unicode |

**Khuyến nghị:** Sau khi áp dụng **Đề xuất 1** (loại bỏ dead DOM `syncBar`), kích thước Bookmarklet sẽ còn khoảng **`62,300 – 62,600` ký tự** (dư `~3,000` ký tự so với trần `65,536`). Vì Bookmarklet theo chiến lược là bản **LTS Fallback đóng băng** (không thêm tính năng mới), **không cần ép xuống dưới `60,000` ký tự bằng cách tắt `ascii_only=true`** để tránh rủi ro hỏng tương thích trình duyệt; ngưỡng `~62.5 KB` là đủ an toàn cho các bản vá P1 sắp tới.

---

## 8. CSRF Verification Checklist (AUD-19E)

### Đánh giá `docs/audit/CSRF-CONTRACT.md`
- Tài liệu hiện tại đã ghi rõ trạng thái `NOT VERIFIED`, liệt kê đủ 2 endpoint ghi (`CourseList` và `MiddleCourseMarkInput`), nhắc đúng nguyên tắc không gửi dữ liệu cá nhân thật và không tự ý thêm token suy đoán.
- **Điểm cần bổ sung trong quy trình kiểm tra thực địa:** cần chỉ rõ cách phân biệt request do **UMS gốc phát ra** với request do **TdyTools phát ra** (xem cột **Initiator** trong DevTools Network: UMS gốc đi qua hàm như `teaching_NhapCauHinhDiem` / `teaching_LuuDiemQTHT`, còn TdyTools đi qua `content.js` hoặc `VM...`), và cung cấp bảng mẫu thu thập bằng chứng đã ẩn danh để người dùng điền lại nhanh.

### Checklist thực địa trên Chrome DevTools (chạy ngoài IDE, 100% an toàn)

1. Mở trình duyệt trên máy thật, đăng nhập UMS bình thường (`https://cd.huemed-univ.edu.vn/giangvien/`).
2. Nhấn `F12` -> mở tab **Network** -> bật **Preserve log** và **Disable cache** -> lọc **Fetch/XHR** và **Doc**.
3. **Thao tác 1 (UMS gốc — Set hệ số):** Mở 1 lớp thử nghiệm hoặc lớp bạn có quyền chỉnh sửa hợp lệ -> bấm lưu cấu hình hệ số **bằng nút gốc của UMS** (chưa bật TdyTools). Chọn request POST tương ứng.
4. **Thao tác 2 (UMS gốc — Lưu điểm QTHT):** Mở 1 lớp ở `MiddleCourseMarkInput` -> bấm nút **Lưu** gốc của UMS (`teaching_LuuDiemQTHT`). Chọn request POST tương ứng.
5. **Chỉ trích xuất cấu trúc kỹ thuật (TUYỆT ĐỐI KHÔNG gửi giá trị Cookie, giá trị Token, MSSV thật hay họ tên sinh viên):**

| Trường cần ghi nhận | Endpoint 1: Set hệ số (`CourseList`) | Endpoint 2: Lưu điểm (`MiddleCourseMarkInput`) |
| :--- | :--- | :--- |
| Request URL (path only, bỏ ID lớp thật) | `/giangvien/...` | `/giangvien/...` |
| HTTP Method & Status Code | `POST` / `...` | `POST` / `...` |
| Content-Type (Request) | `application/x-www-form-urlencoded` hay `application/json`? | `...` |
| Có header CSRF không? (chỉ ghi TÊN header, VD: `RequestVerificationToken`, `X-CSRF-Token`, `X-Requested-With`) | Có / Không — Tên header: `...` | Có / Không — Tên header: `...` |
| Có field ẩn `__RequestVerificationToken` trong Form Data / HTML `<form>` không? | Có / Không (chỉ ghi `present` / `absent`) | Có / Không (chỉ ghi `present` / `absent`) |
| Có cookie CSRF riêng ngoài session cookie không? (chỉ ghi TÊN cookie, không ghi giá trị) | Có / Không — Tên cookie: `...` | Có / Không — Tên cookie: `...` |
| Request Initiator (hàm JS gọi) | `...` | `...` |
| Response Content-Type & cấu trúc JSON keys (ẩn giá trị) | VD: `{ Code, Msg, Data }` | VD: `{ Code, Msg, Data }` |

---

## 9. Test Coverage Gap Matrix (AUD-19F)

| Phạm vi / Kịch bản | Trạng thái hiện tại | Mức độ cần thiết |
| :--- | :--- | :--- |
| `detectDuplicateMsvs` (cùng điểm, khác điểm, có dòng trống, chuẩn hóa MSSV) | **Tested directly** (`tests/p0-remediation.test.mjs`) | Đã có |
| `extractUmsFormRows` (ghép cặp `<tr>`, bỏ hàng header/phân cách, thiếu input) | **Tested directly** (`tests/p0-remediation.test.mjs`) | Đã có |
| `classifyHttpResponse` (401/403, 5xx, login HTML, JSON lỗi/thành công) | **Tested directly** (`tests/p0-remediation.test.mjs`) | Đã có |
| `createMultiColSaveSession` (trạng thái `saved`/`failed`/`unknown`, đổi fingerprint) | **Tested directly** (`tests/p0-remediation.test.mjs`) | Đã có |
| `computeDesktopPreviewScale` (Mobile/Desktop Preview Studio) | **Tested directly** (`preview/` tests) | Đã có |
| `fetchWithTimeout` (timeout header vs timeout body stream `res.text()`, tách `timeout` vs `network_error`) | **Not tested** | Cao |
| Race condition UI khi `bSave` đang chạy (đổi `mapBar` / `onlyEmptyChk` / bấm đúp `bSave`) | **Requires E2E** (Playwright / JSDOM integration) | Rất cao |
| Nhánh lưu 1 cột (`isSingleCurCol` -> `teaching_LuuDiemQTHT`) & trùng MSSV ngay trong DOM UMS | **Not tested / Requires E2E** | Cao |
| `scanSingleClass` timeout & xử lý lỗi mạng khi quét hàng loạt ở `CourseList` | **Not tested** | Cao |
| Xác minh AST isolation thực sự loại bỏ cả DOM lẫn handler của `Dept Sync` & `Mark View` | **Tested indirectly** (chưa có test tự động kiểm tra `syncBar` trong bundle) | Trung bình |
| `parseXlsxBuffer` (file lỗi, nhiều sheet, ô công thức, dấu phẩy thập phân, encoding) | **Not tested** | Trung bình |
| Hợp đồng CSRF & session cookie thực tế trên máy chủ UMS | **Requires UMS manual verification** | Bắt buộc (P0-04) |

### 8 bài test giá trị cao nhất cần bổ sung ở Pha 0.5 / Pha 1
1. **E2E Multi-col Save UI Lock:** Giả lập POST chậm 300ms, thử đổi `mapBar` select, toggle `onlyEmptyChk` và double-click `bSave` — xác nhận UI bị khóa hoàn toàn và `saveSession` không bị reset giữa chừng.
2. **Timeout Body Stream Test:** Giả lập server trả header `200 OK` ngay lập tức nhưng treo `res.text()` vượt timeout — xác nhận `fetchWithTimeout` hủy thành công và trả đúng loại lỗi `timeout`.
3. **DOM Duplicate MSSV Guard Test:** Bảng UMS giả lập có 2 dòng `<tr>` trùng `maSinhVien` — xác nhận tool cảnh báo và chặn ghi thay vì ghi đè âm thầm trong `msvMap`.
4. **Single-col vs Multi-col Parity Test:** Kiểm thử nhánh `isSingleCurCol` đi qua cùng bước kiểm tra toàn vẹn dữ liệu và không cho lưu khi có lỗi chặn.
5. **CourseList `scanSingleClass` Timeout/HTTP Test:** Giả lập `Details` hoặc `MiddleCourseMark` trả `500` hoặc timeout — xác nhận không treo vô hạn và báo trạng thái lỗi lớp rõ ràng.
6. **AST Bundle Dead-Code Assertion Test:** Tự động kiểm tra `dist/*_Bookmarklet.js` không chứa `bExpTsv`, `bExpZalo`, `impBox`, `Tiến độ trung bình`, và `dist/extension/content.js` vẫn chứa đủ cả 2 tính năng.
7. **Fingerprint Collision & Completeness Test:** Kiểm tra đổi `hasMsv`, `startRowIdx`, hoặc chứa dấu `|` / `,` trong dữ liệu không gây va chạm fingerprint.
8. **Idempotency / Unknown Recovery E2E Test:** Giả lập cột 1 `saved`, cột 2 `unknown` (timeout), cột 3 `failed` (500) — xác nhận lần bấm Retry chỉ gửi lại cột 3, bỏ qua cột 1 và giữ cảnh báo đối chiếu cho cột 2.

---

## 10. Findings mới (P0–P3)

### `AUD19-P1-01` — Race condition & UI không bị khóa khi đang lưu nhiều cột
- **Severity:** `P1 (High)`
- **Evidence:** `src/core/ums-grade-helper.js`, hàm `bSave.onclick` (`L2302–2456`, chỉ khóa `bSave.disabled = true` tại `L2337`), `rebuildPreview` (`L2090`, `L2287–2295`).
- **Root cause:** Không có cờ trạng thái `isSaving` (re-entrancy guard) ở đầu `bSave.onclick`, và các điều khiển `mapBar` (`select`), `onlyEmptyChk` vẫn tương tác được trong suốt vòng lặp POST bất đồng bộ.
- **Impact:** Nếu người dùng đổi cột mapping hoặc tích/bỏ tích `onlyEmptyChk` trong khi tool đang lưu nhiều cột, `rebuildPreview()` sẽ ghi đè `currentPlan` và tạo `saveSession` mới giữa chừng — dẫn tới gửi sai tập điểm, lệch trạng thái retry hoặc lặp POST ngoài ý muốn.
- **Reproduction scenario:** Chọn nhập 3 cột điểm -> bấm Lưu -> trong lúc cột 1 đang chờ phản hồi mạng, thay đổi lựa chọn cột ở `mapBar` hoặc bấm `onlyEmptyChk`.
- **Recommended fix:** Thêm cờ `let isSaving = false;` ở đầu `bSave.onclick` (`if (isSaving) return; isSaving = true; try { ... } finally { isSaving = false; ... }`); đồng thời disable toàn bộ `mapBar` selects, `onlyEmptyChk`, nút nạp file/dán dữ liệu trong khối `try` và khôi phục trong `finally`.
- **Test acceptance criteria:** Khi `bSave` đang chạy async, mọi thao tác trên `mapBar`, `onlyEmptyChk` và click lặp `bSave` đều bị vô hiệu hóa; `currentPlan` và `saveSession` giữ nguyên bất biến cho tới khi vòng lặp kết thúc.

### `AUD19-P1-02` — `fetchWithTimeout` không bao phủ `response.text()` và `scanSingleClass` vẫn dùng `fetch()` thô
- **Severity:** `P1 (High)`
- **Evidence:** `src/core/ums-grade-helper.js`, `fetchWithTimeout` (`L82–98`, `L86`) và `scanSingleClass` (`L744–753`, raw `fetch()` tại `L746` và `L753`).
- **Root cause:** (1) `clearTimeout` chạy ngay khi `fetch()` nhận xong response headers, chưa bao gồm quá trình đọc body (`res.text()`); (2) không phân tách cờ lỗi `timeout` (`AbortError`) với `network_error`; (3) 2 lời gọi GET trong `scanSingleClass` bị bỏ sót khi chuyển đổi sang `fetchWithTimeout`.
- **Impact:** Khi UMS quá tải ở mùa nhập điểm (nhận header chậm hoặc treo body stream), quá trình quét lớp `CourseList` hoặc đọc phản hồi lưu điểm có thể treo vô thời hạn; log cũng không phân biệt được lỗi đứt mạng trước khi gửi với timeout chờ phản hồi.
- **Reproduction scenario:** Mô phỏng endpoint `/giangvien/Course/Details/...` không phản hồi, hoặc endpoint lưu điểm trả header `200` nhưng giữ kết nối mở không kết thúc body.
- **Recommended fix:** Tạo helper đọc response có timeout bao trùm cả headers + `res.text()` (ví dụ `fetchTextWithTimeout`), gắn thuộc tính phân loại rõ `errorType: "timeout" | "network"`, và chuyển cả 2 lời gọi ở `L746`, `L753` sang dùng helper có timeout.
- **Test acceptance criteria:** Cả trường hợp treo header lẫn treo `res.text()` đều bị hủy sau đúng ngưỡng timeout với `errorType === "timeout"`; lỗi kết nối tức thì trả `errorType === "network"`; không còn lời gọi `fetch(` thô nào ngoài helper.

### `AUD19-P1-03` — Khởi tạo DOM `MiddleCourseMarkInput` và nhánh lưu 1 cột chưa chặn trùng MSSV trong bảng UMS
- **Severity:** `P1 (High)`
- **Evidence:** `src/core/ums-grade-helper.js`, `L1628–1639` (`msvMap.set(r.msv, r)` tại `L1638`) và nhánh `isSingleCurCol` (`L2304–2320` gọi `teaching_LuuDiemQTHT()`).
- **Root cause:** Pha 0 mới thêm `extractUmsFormRows` cho luồng ghép dữ liệu gửi POST nhiều cột, còn lúc nạp bảng DOM ban đầu (`L1638`) vẫn ghi đè `msvMap` nếu bảng UMS có 2 dòng cùng MSSV (ví dụ lỗi dữ liệu ghép lớp từ UMS) và nhánh 1 cột đi trực tiếp vào nút lưu gốc mà không kiểm tra trùng DOM.
- **Impact:** Nếu bảng UMS tồn tại MSSV trùng, tool chỉ điền điểm vào dòng sau và bỏ sót dòng trước mà không cảnh báo người dùng.
- **Reproduction scenario:** Tạo bảng DOM UMS có 2 `<tr>` chứa cùng `maSinhVien` (sau chuẩn hóa) và chạy Preview + Lưu 1 cột.
- **Recommended fix:** Kiểm tra `msvMap.has(r.msv)` tại `L1638`; nếu phát hiện trùng MSSV trong DOM bảng UMS, ghi nhận danh sách lỗi DOM và chặn nút Lưu kèm cảnh báo rõ ràng cho cả nhánh 1 cột và nhiều cột.
- **Test acceptance criteria:** Bảng DOM có 2 dòng trùng MSSV làm `bSave.disabled === true` và hiển thị cảnh báo chỉ rõ MSSV bị trùng trong bảng UMS.

### `AUD19-P2-01` — AST dead-code elimination cho `Dept Sync` mới bỏ handler, còn sót DOM `syncBar` trong Bookmarklet
- **Severity:** `P2 (Medium)`
- **Evidence:** `src/core/ums-grade-helper.js` (`L902–944`, `L1260–1403`, `L1592`) và `dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js` (vẫn còn `syncBar`, `bExpTsv`, `bExpZalo`, `impBox`).
- **Root cause:** Chỉ khối gán sự kiện `L1260–1403` được bọc trong `if (__TDY_ENABLE_DEPT_SYNC__)`, trong khi phần dựng cây DOM `syncBar` (`L902–944`) và `m.body.append(..., syncBar, ...)` (`L1592`) nằm ngoài khối điều kiện.
- **Impact:** Bookmarklet gánh thêm `~1.5 – 1.8 KB` mã chết không bao giờ hiển thị, làm giảm khoảng trống an toàn dưới trần `65,536` ký tự.
- **Reproduction scenario:** Tìm chuỗi nút `Xuất TSV` / `impBox` trong file `dist/NhapDiem_v2026.12.24.1630_Bookmarklet.js`.
- **Recommended fix:** Bọc toàn bộ phần khai báo DOM `syncBar` (`L902–944`), helper `copyToClipboard` (nếu chỉ dùng cho `Dept Sync`) và điều kiện chèn `syncBar` vào `m.body` (`L1592`) trong `if (__TDY_ENABLE_DEPT_SYNC__)`.
- **Test acceptance criteria:** Bundle Bookmarklet không chứa DOM/chuỗi của `syncBar`; Extension và Preview Studio vẫn hiển thị và hoạt động đầy đủ `Dept Sync`; kích thước Bookmarklet giảm thêm `>= 1,400` ký tự.

### `AUD19-P2-02` — `fingerprint` thiếu trường cấu hình parse, dễ va chạm ký tự phân tách và thứ tự khai báo `saveSession` mỏng manh
- **Severity:** `P2 (Medium)`
- **Evidence:** `src/core/ums-grade-helper.js`, `L2280–2295` (`fpParts.join("|")` tại `L2288`, `let saveSession = null;` tại `L2295`).
- **Root cause:** Fingerprint chưa gồm `st.hasMsv`, `startRowIdx`, `colMapping` nguồn và `SEM_LABEL`; ghép chuỗi bằng `,`/`|` không escape; biến `saveSession` khai báo sau hàm `rebuildPreview` vốn tham chiếu đến nó.
- **Impact:** Rủi ro giữ nhầm trạng thái phiên lưu cũ trong các trường hợp biên hoặc gây lỗi TDZ nếu sau này gọi `rebuildPreview` sớm hơn trong quá trình khởi tạo.
- **Recommended fix:** Đưa `let saveSession = null;` lên đầu scope cùng `let currentPlan = null;` (`L2090`), chuyển cấu tạo fingerprint sang `JSON.stringify` gồm đầy đủ ngữ cảnh trang, học kỳ, cấu hình parse và bảng điểm đích.
- **Test acceptance criteria:** Thay đổi bất kỳ trường nào trong cấu hình parse, cột đích hoặc dữ liệu điểm đều tạo fingerprint khác nhau; chuỗi chứa `,` hoặc `|` không gây va chạm.

### `AUD19-P2-03` — `npm run build` luôn ghi đè `docs/latest.json` ngay cả khi chạy build dev/test
- **Severity:** `P2 (Medium)`
- **Evidence:** `scripts/build.mjs:171–184` (`fs.writeFileSync(..., "docs/latest.json", ...)` tại `L183`).
- **Root cause:** Bước đồng bộ metadata phát hành (`docs/latest.json`) gắn cứng trong lệnh build mặc định thay vì tách riêng cho luồng release.
- **Impact:** Mọi lần chạy `npm run build` để kiểm thử nội bộ đều làm thay đổi file phát hành `docs/latest.json`, dễ gây nhiễu git diff hoặc vô tình commit metadata chưa phát hành.
- **Recommended fix:** Chỉ cập nhật `docs/latest.json` khi có cờ rõ ràng (ví dụ `--sync-latest` hoặc trong script `npm run release`), không ghi đè ở build dev thông thường.
- **Test acceptance criteria:** Chạy `npm run build` không làm thay đổi `git status` của `docs/latest.json`; chạy với cờ phát hành cập nhật đúng schema.

### `AUD19-P3-01` — Còn sót 2 inline style `font:700 13.5px/1.3 inherit` không hợp lệ trên `dzTitle` và `pTitle`
- **Severity:** `P3 (Low)`
- **Evidence:** `src/core/ums-grade-helper.js:1655` (`dzTitle`) và `L1672` (`pTitle`).
- **Root cause:** CSS shorthand `font: 700 13.5px/1.3 inherit` bị trình duyệt bỏ qua toàn bộ khai báo vì `inherit` không hợp lệ khi đi kèm các thành phần khác trong shorthand `font`.
- **Impact:** Tiêu đề khu vực kéo thả tệp Excel và dán dữ liệu không hiển thị in đậm (`700`) và sai cỡ chữ `13.5px`.
- **Reproduction scenario:** Mở hộp thoại Nhập điểm và quan sát computed style của `dzTitle` và `pTitle` trong DevTools.
- **Recommended fix:** Đổi thành `font-weight:700;font-size:13.5px;line-height:1.3;color:#0f172a` hoặc gán class CSS dùng chung.
- **Test acceptance criteria:** Computed `fontWeight` là `700` và `fontSize` là `13.5px` trên cả `dzTitle` và `pTitle`.

---

## 11. Đề xuất thứ tự xử lý tiếp theo

1. **Xác minh thực địa CSRF (`P0-04`) ngoài IDE** bằng bảng checklist ở Mục 8 trên UMS thật -> cập nhật kết quả vào `docs/audit/CSRF-CONTRACT.md` (chốt rõ có/không cần token cho từng endpoint).
2. **Triển khai Pha 0.5 (Micro-remediation cho 3 lỗi P1):** Vá đồng thời `AUD19-P1-01` (khóa UI + cờ `isSaving`), `AUD19-P1-02` (`fetchTextWithTimeout` bao phủ body stream + thay 2 `fetch()` thô ở `scanSingleClass`), và `AUD19-P1-03` (chặn trùng MSSV ngay trong DOM UMS).
3. **Dọn sạch Bookmarklet & Build Hygiene (3 lỗi P2 + 1 P3):** Xử lý `AUD19-P2-01` (loại bỏ dead DOM `syncBar`, đưa Bookmarklet về `~62.5 KB`), `AUD19-P2-02` (chuẩn hóa `fingerprint` bằng `JSON.stringify` + đưa `saveSession` lên đầu scope), `AUD19-P2-03` (tách cập nhật `docs/latest.json` khỏi dev build), và `AUD19-P3-01` (sửa `font` shorthand `L1655`/`L1672`).
4. **Bổ sung bộ test hồi quy & E2E tối thiểu (Mục 9):** Chạy 8 kịch bản kiểm thử giá trị cao nhất (đặc biệt là E2E khóa UI khi lưu, timeout body stream, và assertion dead-code bundle).
5. **Chốt phát hành & đóng băng Bookmarklet LTS**, sau đó mới khởi động tách module cho **Chrome Extension v2.0 (Side Panel)** dựa trên hợp đồng API/CSRF đã được xác minh đầy đủ.

---

## 12. Phán quyết cổng kiểm soát (Gate Decisions)

| Cổng đánh giá | Phán quyết | Lý do ngắn gọn |
| :--- | :--- | :--- |
| **1. Pha 0 Technical Remediation** | **CONDITIONAL GO** | Đã xử lý đúng 3 lỗi P0 cốt lõi và `11/11` unit test PASS, nhưng cần đợt vá nhỏ (Pha 0.5) cho 3 lỗi P1 mới phát hiện (`AUD19-P1-01..03`). |
| **2. Luồng ghi `CourseList` (Set hệ số)** | **NO-GO (chờ xác minh)** | `P0-04` (CSRF Contract) vẫn `NOT VERIFIED` và `scanSingleClass` (`L746`, `L753`) còn dùng `fetch()` thô không timeout. |
| **3. Luồng ghi `MiddleCourseMarkInput` (Nhập điểm)** | **NO-GO (chờ xác minh)** | `P0-04` vẫn `NOT VERIFIED`, còn race condition UI trong lúc lưu nhiều cột (`AUD19-P1-01`) và chưa chặn trùng MSSV trong DOM UMS (`AUD19-P1-03`). |
| **4. Đóng băng Bookmarklet LTS** | **CONDITIONAL GO (chưa đóng băng ngay)** | AST isolation `Mark View` tốt, `drop_console=true` an toàn, nhưng cần dọn dead DOM `syncBar` (`AUD19-P2-01`), vá 3 lỗi P1 và chốt `P0-04` trước khi cắt tag đóng băng. |
| **5. Sẵn sàng khởi động Chrome Extension v2.0** | **CONDITIONAL GO (được thiết kế kiến trúc, chưa viết adapter ghi)** | Có thể bắt đầu thiết kế UI Side Panel và tách module đọc/parse (`packages/parsers`), nhưng tầng `packages/ums-adapter` chỉ nên triển khai sau khi chốt xong `CSRF-CONTRACT.md` và Pha 0.5. |
