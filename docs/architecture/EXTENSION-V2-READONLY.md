# Chrome Extension v2.0 — Read-Only Architecture & Implementation Blueprint

- **Dự án**: TdyTools - UMS Grade Helper (`rinaheart/tdytools-ums-grade-helper`)
- **Baseline đối chiếu**: `v2026.12.24.1630`
- **Giai đoạn**: Read-Only MVP (Extension v2.0 Read-only/UI: `GO`; Write Adapter: `NO-GO`)
- **Trạng thái tài liệu**: Blueprint kiến trúc (AUD-23 — chưa triển khai mã nguồn)
- **Ngày lập**: 2026-12-25 (UTC+7)

---

## 1. Architecture Overview

Extension v2.0 (Read-Only MVP) được thiết kế tách biệt hoàn toàn khỏi lõi đơn tệp hiện tại (`src/core/ums-grade-helper.js` — 2.790 dòng) nhằm giải quyết 3 nút thắt cốt lõi: (1) giao diện overlay chèn vào DOM UMS dễ xung đột CSS và chật hẹp trên màn hình nhỏ, (2) logic nghiệp vụ, parser Excel, truy cập DOM và ghi dữ liệu đang trộn lẫn trong một IIFE duy nhất, và (3) mọi thay đổi cho Extension đang gián tiếp đe dọa trần kích thước `65.536` ký tự của Bookmarklet (`64.681` ký tự hiện tại).

### Nguyên tắc kiến trúc cốt lõi
1. **Side Panel làm giao diện chính**: Chuyển toàn bộ trải nghiệm người dùng sang Chrome Side Panel (`chrome.sidePanel`) với bố cục mobile-inspired responsive (`320px–480px`), giữ nguyên trang UMS sạch sẽ, không chèn overlay hay CSS vào DOM của cổng đào tạo.
2. **Read-Only by Design**: Không tồn tại bất kỳ write method, nút Lưu, hàm `POST`, hàm `submit()`, hay sự kiện giả lập click lên nút ghi dữ liệu UMS nào trong toàn bộ codebase Extension v2.0 giai đoạn này.
3. **Cách ly đặc quyền theo lớp (MV3)**:
   - **Content Script** (chỉ tiêm theo yêu cầu — on-demand): chỉ đọc DOM, nhận diện trang, trích xuất bảng lớp/sinh viên, kiểm tra trùng MSSV, chuẩn hóa và trả payload chỉ-đọc.
   - **Service Worker**: chỉ làm trung tâm định tuyến (message broker), xác thực `sender`/tab/origin/protocol version, quản lý vòng đời Side Panel. Không đọc DOM, không parse Excel, không lưu điểm sinh viên.
   - **Side Panel UI**: nắm giữ luồng người dùng, đọc file Excel cục bộ (trong context của Side Panel), thực thi validation/mapping/preview hoàn toàn trong bộ nhớ (in-memory).
4. **Không làm ảnh hưởng Bookmarklet**: `src/core/ums-grade-helper.js`, `scripts/build.mjs`, `docs/latest.json` và Preview Studio giữ nguyên trạng thái đóng băng; Extension v2.0 sử dụng pipeline build và cấu trúc module độc lập.

---

## 2. Module Boundaries

Chỉ tách những module có lý do kỹ thuật rõ ràng cho Read-Only MVP (không tạo lớp trừu tượng thừa):

| Module / Thư mục dự kiến | Vai trò & Ranh giới trách nhiệm | Phụ thuộc được phép | Cấm tuyệt đối |
| --- | --- | --- | --- |
| `packages/core/validation/` | Hàm chuẩn hóa và kiểm tra dữ liệu thuần: `normText`, `normMsvKey`, `normScore`, `isExistingScoreEmpty`, `parseHsStrict`, `detectDuplicateMsvs`, kiểm tra tỷ lệ khớp lớp (`< 80%`). | Không phụ thuộc DOM / Chrome API (pure JS). | `document`, `window`, `chrome.*`, `fetch`. |
| `packages/core/domain/` | Mô hình dữ liệu chuẩn (types/JSDoc schema): `UmsPageContext`, `UmsStudentRow`, `ExcelGrid`, `ColumnMapping`, `PreviewDiffRow`, `ValidationIssue`, `buildSavePlanFingerprint` (dùng làm session fingerprint đọc-chỉ-xem). | `packages/core/validation/`. | DOM, `chrome.*`, `localStorage`, write payloads. |
| `packages/parsers/` | Bộ đọc `.xlsx` thuần trình duyệt (`DecompressionStream` + `DOMParser`), kiểm tra giới hạn an toàn (file size, XML size, rows/cols/cells/sheets, ZIP bomb), phát hiện tiêu đề (`detectKtHeader`), nhận diện ô công thức/lỗi. | `packages/core/validation/`, Web API chuẩn (`DecompressionStream`, `DOMParser`). | `chrome.*`, `fetch`, đọc file ngoài input người dùng chọn. |
| `packages/ums-adapter/` | **Read-Only DOM Extractors**: nhận diện trang (`CourseList`, `MiddleCourseMark`, `MiddleCourseMarkInput`, `Unsupported`), trích xuất DOM (`extractUmsFormRows`, `buildUmsDomModel`, `inspectMiddleCourseMarkDoc`, `extractCourseListTable`). | `packages/core/validation/`, `packages/core/domain/`, Read-only `Document`. | **Mọi write method** (`save*`, `post*`, `submit*`, `buildMarkInputPayload`, `fetchWithTimeout` POST, `.click()`). |
| `src/extension-v2/background/` | MV3 Service Worker (`sw.js`): mở Side Panel, xác thực origin/tab/sender, điều phối tiêm on-demand Content Script, định tuyến message có correlation ID và timeout. | `chrome.sidePanel`, `chrome.scripting`, `chrome.tabs`, `chrome.runtime`. | DOM, `packages/parsers/`, `chrome.storage` cho điểm SV. |
| `src/extension-v2/content/` | On-demand Content Script (`extractor.js`): kiểm tra `location.origin === ALLOWED_ORIGIN`, gọi `packages/ums-adapter/` theo yêu cầu từ Service Worker, trả kết quả JSON chuẩn. | `packages/ums-adapter/`, `chrome.runtime`. | Tự chạy khi tải trang (`content_scripts` static), sửa DOM, gọi `fetch`. |
| `src/extension-v2/sidepanel/` | Ứng dụng UI Side Panel (HTML/CSS/JS thuần hoặc module nhẹ, không `innerHTML`): điều phối phiên làm việc, import `.xlsx`, mapping, preview đối chiếu, cảnh báo lỗi, activity log cục bộ. | `packages/core/*`, `packages/parsers/`, `chrome.runtime`. | Truy cập trực tiếp DOM UMS, gửi network request ra ngoài. |

> **Lý do KHÔNG tạo `packages/core/workflow/` trong Read-Only MVP**: Quy trình hiện tại chỉ có 1 luồng tuyến tính (`Extract → Import → Map → Validate → Preview`) không có state machine ghi nhiều cột (`createMultiColSaveSession`, `createSaveGuard`). Tạo thêm `packages/core/workflow/` ở giai đoạn Read-Only sẽ là over-engineering; chỉ cân nhắc khi Write Adapter vượt qua Gate #9.

---

## 3. Component Tree

Cây component cho Side Panel (`src/extension-v2/sidepanel/`), thiết kế theo mô hình luồng dữ liệu một chiều (unidirectional state) trong bộ nhớ:

```text
AppShell (quản lý in-memory SessionStore, tab/origin binding, error boundary)
├── Header (tên sản phẩm in đậm, badge phiên bản, badge "READ-ONLY", nút Clear Session)
├── ConnectionStatus (trạng thái kết nối tab UMS, origin hiện tại, nút "Trích xuất trang UMS")
├── TabNav (4 tab gọn cho bề rộng 320–420px: Tổng quan | Nhập Excel | Xem trước | Nhật ký & Cài đặt)
├── [Tab 1: Tổng quan / UMS Context]
│   ├── PageContextCard (loại trang UMS, học kỳ, mã/tên lớp HP, sĩ số, cấu hình hệ số hiện tại)
│   ├── DuplicateAlertBanner (cảnh báo cứng nếu DOM UMS có MSSV trùng)
│   └── StudentTable (bảng sinh viên trích xuất từ UMS — phân tách nhãn "Nguồn: UMS", tìm kiếm/lọc)
├── [Tab 2: Nhập Excel & Ánh xạ]
│   ├── ImportPanel (dropzone + file picker chỉ nhận .xlsx, hiển thị tên file/số dòng/số cột/cảnh báo giới hạn)
│   ├── ColumnMapping (chọn cột MSSV, ánh xạ cột điểm KT1–KT5, bật/tắt bỏ qua dòng tiêu đề)
│   └── ValidationSummary (thống kê khớp/lệch/lỗi: tỷ lệ khớp lớp, MSSV trùng trong file, điểm ngoài [0..10], SV thiếu/dư, ô công thức)
├── [Tab 3: Xem trước đối chiếu (Read-Only)]
│   ├── PreviewToolbar (bộ lọc trạng thái: Tất cả / Mới / Ghi đè / Lỗi / Bỏ qua; nhãn rõ "Chế độ Chỉ-đọc — Không ghi lên UMS")
│   └── PreviewPanel (bảng so sánh 2 nguồn rõ ràng: MSSV UMS vs MSSV File, Điểm UMS hiện tại vs Điểm File, trạng thái & lý do)
└── [Tab 4: Nhật ký & Cài đặt]
    ├── ActivityLog (nhật ký sự kiện kỹ thuật cục bộ trong phiên — không ghi MSSV/điểm)
    └── SettingsPanel (phiên bản, phạm vi quyền hiện tại, nút Xóa dữ liệu phiên, liên kết tài liệu hướng dẫn)
```

---

## 4. Data Flow

### Luồng dữ liệu chính (tuyến tính, 100% cục bộ, không ghi UMS)

```text
[UMS Tab DOM (cd.huemed-univ.edu.vn)]
        │  (Chỉ khi người dùng bấm "Trích xuất")
        ▼
[Content Script — Read-Only Extractor]
  • Kiểm tra location.origin === "https://cd.huemed-univ.edu.vn"
  • Nhận diện route & đọc bảng DOM theo từng hàng <tr>
  • Phát hiện trùng MSSV DOM, trả JSON chuẩn hóa (không chứa token/cookie)
        │  (Message Protocol v1 qua Service Worker)
        ▼
[Service Worker — Broker]
  • Xác thực sender.id, tabId, origin, protocol version
  • Không lưu trữ dữ liệu sinh viên
        │
        ▼
[Side Panel — In-Memory SessionStore]
  ┌──────────────────────────┐      ┌──────────────────────────────┐
  │ Nguồn A: UMS Snapshot    │      │ Nguồn B: File Excel (.xlsx)  │
  │ (students[], columns[],  │      │ File Input → Validation →    │
  │  domDuplicates[], meta)  │      │ Parser → Normalization →     │
  └────────────┬─────────────┘      │ Duplicate Check              │
               │                    └──────────────┬───────────────┘
               └───────────────┬───────────────────┘
                               ▼
              [Mapping & Cross-Validation Engine]
                • Khớp theo MSSV đã chuẩn hóa (normMsvKey)
                • Kiểm tra ngưỡng khớp lớp (< 80% → cảnh báo cứng)
                • Phân loại: new | overwrite | unchanged | invalid | missing_in_file | extra_in_file
                               ▼
              [Read-Only Preview View] (chỉ hiển thị trong RAM)
```

### Phân định 4 lớp dữ liệu trong `SessionStore`
1. **`umsData`** (dữ liệu gốc lấy từ UMS): đánh dấu nguồn `source: "UMS"`, gắn `tabId`, `urlPath`, `extractedAt`.
2. **`importRaw`** (dữ liệu thô từ tệp `.xlsx`): đánh dấu nguồn `source: "EXCEL"`, chỉ giữ ma trận ô văn bản và metadata tệp (tên tệp, kích thước, số dòng/cột).
3. **`normalizedData`** (dữ liệu đã chuẩn hóa): kết quả áp dụng `normMsvKey`, `normScore`, danh sách trùng lặp của từng nguồn.
4. **`previewState`** (dữ liệu tạm thời để đối chiếu): kết quả đối chiếu giữa `umsData` và `importRaw` theo cấu hình `ColumnMapping` hiện tại. Tự động bị hủy (recompute hoặc clear) khi đổi file, đổi tab UMS, hoặc người dùng bấm "Xóa phiên".

---

## 5. Message Protocol

Giao thức giao tiếp hai chiều giữa **Side Panel ↔ Service Worker ↔ Content Script** sử dụng JSON envelope chuẩn có phiên bản.

### 5.1. Envelope chuẩn

```json
{
  "protocol": "tdytools.ext",
  "version": 1,
  "type": "EXTRACT_PAGE_REQUEST",
  "correlationId": "uuid-v4-or-monotonic-id",
  "timestamp": 1766649300000,
  "targetTabId": 123,
  "payload": {}
}
```

Envelope phản hồi (`response`):

```json
{
  "protocol": "tdytools.ext",
  "version": 1,
  "type": "EXTRACT_PAGE_RESPONSE",
  "correlationId": "same-as-request",
  "ok": true,
  "data": {},
  "error": null
}
```

Khi `ok: false`, trường `error` có cấu trúc `{ "code": "ERROR_CODE", "message": "Mô tả an toàn cho người dùng", "recoverable": true }`.

### 5.2. Bộ Message Types tối thiểu cho Read-Only MVP

| Message Type | Hướng gửi | Mục đích | Ràng buộc Payload |
| --- | --- | --- | --- |
| `PING_CONTEXT` | Side Panel → SW | Kiểm tra tab đang active có thuộc origin UMS hay không | `{}` → trả `{ allowedOrigin, tabId, path, pageHint }` (không chứa PII) |
| `EXTRACT_PAGE_REQUEST` | Side Panel → SW → Content Script | Yêu cầu trích xuất dữ liệu chỉ-đọc từ tab UMS chỉ định | `{ expectedTabId, expectedOrigin }` |
| `EXTRACT_PAGE_RESPONSE` | Content Script → SW → Side Panel | Trả kết quả nhận diện trang, metadata lớp và danh sách SV/cột điểm | `{ pageType, origin, path, semesterLabel, courseMeta, columns, students, domDuplicates }` |
| `TAB_CONTEXT_CHANGED` | SW → Side Panel | Thông báo tab UMS đang gắn phiên đã điều hướng, đổi origin hoặc đóng | `{ tabId, reason: "navigated" \| "origin_changed" \| "closed" \| "tab_switched", newPath? }` |
| `CLEAR_SESSION_ACK` | Side Panel ↔ SW | Xác nhận xóa trạng thái phiên đang liên kết trong bộ nhớ | `{ tabId }` |

### 5.3. Quy tắc bảo mật & xử lý lỗi của giao thức
- **Xác thực bắt buộc ở mọi điểm nhận**:
  - Kiểm tra `sender.id === chrome.runtime.id`.
  - Mọi message từ Content Script phải có `sender.tab?.id` khớp `targetTabId` đang chờ và `new URL(sender.url).origin === "https://cd.huemed-univ.edu.vn"`.
  - Từ chối ngay (reject với mã `PROTOCOL_MISMATCH` / `UNAUTHORIZED_SENDER`) nếu `protocol !== "tdytools.ext"`, `version !== 1`, hoặc `type` không nằm trong whitelist 5 loại trên.
- **Không truyền dữ liệu nhạy cảm xác thực**: Cấm tuyệt đối truyền `document.cookie`, `__RequestVerificationToken`, `Authorization`, hoặc raw HTML form trong bất kỳ payload nào.
- **Timeout & Error codes**:
  - Service Worker đặt timeout `8.000 ms` cho mỗi `EXTRACT_PAGE_REQUEST` (tránh treo Side Panel nếu Content Script mất kết nối).
  - Các mã lỗi chuẩn: `ORIGIN_NOT_ALLOWED`, `TAB_NOT_FOUND`, `PERMISSION_REQUIRED` (khi `activeTab` hết hiệu lực sau điều hướng), `EXTRACTION_TIMEOUT`, `UNSUPPORTED_PAGE`, `DOM_SCHEMA_CHANGED`, `CONTENT_SCRIPT_DISCONNECTED`.
- **Cấm thực thi tùy ý**: Không hỗ trợ message dạng `EXEC_SCRIPT`, `QUERY_SELECTOR`, hay `CLICK_ELEMENT`; mọi thao tác DOM bị khóa cứng trong các extractor định danh sẵn của `packages/ums-adapter/`.

---

## 6. Permission Matrix

Đánh giá quyền trên `manifest.json` theo nguyên tắc **least privilege** (so sánh với baseline hiện tại đang dùng `["activeTab", "scripting"]`):

| Quyền / Khai báo Manifest | Baseline v1 | Extension v2.0 Read-Only | Lý do kỹ thuật & Chứng minh không có lựa chọn ít quyền hơn | Tác động quyền riêng tư & Phương án thay thế |
| --- | --- | --- | --- | --- |
| `activeTab` | Có | **Giữ nguyên** | Cấp quyền đọc tạm thời cho đúng tab hiện tại khi người dùng chủ động bấm biểu tượng Extension. | Thấp nhất có thể; tự hết hạn khi đóng tab hoặc chuyển trang. |
| `scripting` | Có | **Giữ nguyên** | Cần thiết để Service Worker tiêm on-demand `extractor.js` bằng `chrome.scripting.executeScript` khi người dùng yêu cầu trích xuất. | Chỉ tiêm khi `origin === ALLOWED_ORIGIN` và có hành động người dùng. |
| `sidePanel` | Chưa có | **Đề xuất thêm (Bắt buộc)** | Chrome MV3 bắt buộc khai báo `"sidePanel"` và `"side_panel": { "default_path": "sidepanel/index.html" }` để hiển thị giao diện Side Panel chính. Không có API thay thế nào tạo được Side Panel chuẩn của Chrome mà không có quyền này. | **Không tăng quyền truy cập dữ liệu trang web** (chỉ cấp bề mặt UI). Phương án thay thế duy nhất là quay về DOM overlay hoặc Popup — cả hai đều đi ngược yêu cầu kiến trúc v2.0. |
| `host_permissions` | Không có | **KHÔNG thêm** | Giữ nguyên không xin `host_permissions` (và tuyệt đối không `<all_urls>`) ở Read-Only MVP để đạt mức đặc quyền tối thiểu và dễ qua duyệt CWS. | Nếu người dùng chuyển sang trang UMS khác khi Side Panel đang mở, `activeTab` sẽ hết hiệu lực → UI hiển thị hướng dẫn rõ 1 bước: bấm lại biểu tượng Extension trên thanh công cụ để cấp quyền đọc trang mới. *(Phương án nâng cấp có điều kiện sau này nếu UX đòi hỏi: dùng `optional_host_permissions: ["https://cd.huemed-univ.edu.vn/*"]` chỉ xin khi người dùng chủ động bật tùy chọn "Tự động làm mới khi chuyển trang UMS").* |
| `tabs` / `webRequest` / `cookies` / `debugger` / `storage` | Không có | **KHÔNG thêm** | Không cần đọc lịch sử tab toàn trình duyệt, không chặn mạng, không đọc cookie, không lưu điểm sinh viên. | Loại bỏ hoàn toàn rủi ro rò rỉ dữ liệu ngoài phiên làm việc. |

> **Lưu ý hành vi `activeTab` + `sidePanel`**: Trong MV3, để đảm bảo cú click vào biểu tượng Extension vừa mở Side Panel vừa giữ grant `activeTab`, Service Worker cần lắng nghe `chrome.action.onClicked` và gọi `await chrome.sidePanel.open({ tabId: tab.id })` đồng bộ trong user gesture handler (tránh cấu hình mờ nhạt làm mất `activeTab` grant trước khi tiêm script). Hành vi này phải được kiểm chứng trực tiếp trên Chrome thật ở Phase A.

---

## 7. Security & Privacy Model

### 7.1. Ma trận kiểm soát mối đe dọa (MV3 Threat Model)

| Mối đe dọa | Điểm phơi nhiễm | Biện pháp kiểm soát bắt buộc trong v2.0 |
| --- | --- | --- |
| **Message spoofing** | Trang web UMS hoặc extension khác gửi `runtime.sendMessage` | Xác thực `sender.id === chrome.runtime.id`, whitelist `type`, kiểm tra `version === 1`, không khai báo `externally_connectable`. |
| **Tab / Origin confusion** | Người dùng đổi tab trong lúc trích xuất hoặc mở nhiều tab UMS | Gắn chặt `boundTabId` + `extractedUrl` vào `SessionStore`; mọi `EXTRACT_PAGE_RESPONSE` có `sender.tab.id !== targetTabId` đều bị hủy bỏ; kiểm tra `new URL(url).origin === ALLOWED_ORIGIN` (tuyệt đối không dùng `.includes()` hay `.startsWith()`). |
| **Content Script injection risks** | Tiêm nhầm vào trang ngoài UMS hoặc tiêm trùng lặp | Không dùng static `content_scripts` trong manifest; chỉ tiêm on-demand qua `chrome.scripting.executeScript`; bên trong `extractor.js` kiểm tra lại `location.origin !== ALLOWED_ORIGIN` trước khi đọc DOM và không để lại biến toàn cục trên `window`. |
| **Unsafe rendering (XSS)** | Tên sinh viên, tên môn học từ UMS hoặc chuỗi trong file `.xlsx` chứa `<script>` / HTML | Cấm tuyệt đối `.innerHTML`, `.outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function` (tiếp tục kiểm định tự động trong `verify.mjs`). Mọi text render bằng `textContent` / `createTextNode`, SVG tạo bằng `createElementNS`. CSP mặc định MV3 (`script-src 'self'`). |
| **Prototype pollution** | Khóa đối tượng tạo từ tên cột Excel hoặc MSSV (ví dụ `__proto__`, `constructor`, `prototype`) | Dùng `Map` / `Set` (hoặc `Object.create(null)`) thay cho plain `{}` khi đánh chỉ mục theo MSSV hoặc tên cột. |
| **XLSX input abuse / ZIP bomb** | Tệp `.xlsx` giả mạo có tỷ lệ nén cực lớn, số lượng ô/dòng khổng lồ, XML entity expansion | Giữ nguyên ngưỡng `MAX_XLSX_BYTES` (15 MB), `MAX_XML_BYTES` (20 MB), `MAX_XLSX_COLS` (500), `cdCount <= 4096`; bổ sung kiểm soát `MAX_XLSX_ROWS`, `MAX_XLSX_CELLS`, `MAX_XLSX_SHEETS` và kiểm tra đầu đọc stream giải nén dừng ngay khi vượt ngưỡng; `DOMParser` trình duyệt mặc định không giải quyết external DTD/XXE. |
| **Data leakage & Log exposure** | `console.log`, `ActivityLog`, báo lỗi exception | Cấm in MSSV, họ tên hoặc điểm vào `console.*` hoặc `ActivityLog`. Nhật ký chỉ ghi sự kiện kỹ thuật + số lượng tổng hợp (ví dụ: `"Đã trích xuất 45 SV, 3 cột điểm"`, `"Phát hiện 1 lỗi trùng MSSV"`). |
| **Storage quota & lifecycle** | Dữ liệu còn sót lại sau khi đóng phiên | Không ghi điểm sinh viên, danh sách lớp hay nội dung Excel vào `chrome.storage.local`, `chrome.storage.sync`, `IndexedDB`, hay `window.localStorage` của trang UMS (khắc phục điểm `LS_KEY = "tdy_ums_hs_history_v1"` từng dùng trong lõi v1). |

### 7.2. Nguyên tắc Quyền riêng tư (Privacy by Design)
- **0 kết nối mạng ra ngoài**: Side Panel, Service Worker và Content Script không gọi bất kỳ endpoint bên ngoài nào (không telemetry, không analytics, không tải font từ CDN ngoài — sử dụng system font stack hoặc font đóng gói cục bộ).
- **100% In-Memory**: Toàn bộ `umsData`, `importRaw`, `previewState` chỉ tồn tại trong bộ nhớ RAM của trang Side Panel. Khi đóng Side Panel hoặc bấm "Xóa dữ liệu phiên", toàn bộ tham chiếu được gán `null` để trình thu gom rác giải phóng.
- **Không lưu lịch sử vào UMS `localStorage`**: Giai đoạn Read-Only không đọc/ghi `localStorage` trên origin UMS.

---

## 8. Parser Pipeline

### 8.1. Đường ống xử lý 8 bước

```text
File Input (.xlsx)
  → 1. File Validation (kiểm tra phần mở rộng .xlsx, magic bytes PK\x03\x04, size <= 15 MB)
  → 2. ZIP & XML Extraction (DecompressionStream 'deflate-raw', kiểm tra EOCD, cdCount <= 4096, stream cap <= 20 MB/XML)
  → 3. Sheet Selection & Parsing (đọc xl/workbook.xml để lấy tên/danh sách sheet nếu có, fallback sheet1.xml; NS-safe XML parse)
  → 4. Cell Extraction & Formula Check (hỗ trợ t="s", t="inlineStr", số/chuỗi, phát hiện t="e" lỗi công thức và ô <f> thiếu <v> cached)
  → 5. Normalization (Unicode NFC tiếng Việt, trim khoảng trắng ẩn/NBSP, normMsvKey, normScore hỗ trợ dấu phẩy thập phân)
  → 6. Header & Empty Row Detection (loại bỏ dòng rỗng hoàn toàn, giữ số dòng Excel gốc 1-based, tự nhận diện cột MSSV và KT1–KT5)
  → 7. Duplicate Detection (phát hiện trùng MSSV trong file Excel, phân biệt trùng đồng nhất vs trùng mâu thuẫn điểm)
  → 8. Cross-Mapping & Validation → Preview (đối chiếu với UMS Snapshot, kiểm tra ngưỡng khớp >= 80%, dải điểm [0..10], SV thiếu/dư)
```

### 8.2. Đánh giá giới hạn an toàn (không tự ý nâng ngưỡng)

| Tham số giới hạn | Hiện có trong `ums-grade-helper.js` | Đề xuất cho v2.0 Parser | Ghi chú |
| --- | --- | --- | --- |
| `MAX_XLSX_BYTES` | `15 MB` (`15 * 1024 * 1024`) | **Giữ nguyên `15 MB`** | Không tự nâng giới hạn khi chưa có căn cứ thực tế. |
| `MAX_XML_BYTES` | `20 MB` (`20 * 1024 * 1024`) | **Giữ nguyên `20 MB`** | Áp dụng cho từng tệp XML giải nén (stream reader hủy ngay khi vượt). |
| `MAX_XLSX_COLS` | `500` cột | **Giữ nguyên `500` cột** | Đủ cho mọi bảng điểm đại học/cao đẳng. |
| `MAX_ZIP_ENTRIES` (`cdCount`) | `4.096` entries | **Giữ nguyên `4.096`** | Chống ZIP chứa hàng chục nghìn file rác. |
| `MAX_XLSX_ROWS` | *Chưa có* | **Đề xuất thêm: `5.000` dòng** (trả lỗi rõ ràng nếu vượt) | Ngăn treo UI khi file Excel định dạng trống hàng trăm nghìn dòng. |
| `MAX_XLSX_CELLS` | *Chưa có* | **Đề xuất thêm: `100.000` ô có dữ liệu** | Chặn tấn công DoS bộ nhớ từ bảng thưa cực lớn. |
| `MAX_XLSX_SHEETS` | *Chưa có* (chỉ đọc `sheet1.xml`) | **Đề xuất thêm: đọc tối đa `10` metadata sheet**, cho người dùng chọn sheet nếu file có nhiều sheet (mặc định sheet đầu). | Khắc phục hạn chế hiện tại chỉ đọc cứng `sheet1.xml`. |

### 8.3. Các điểm cần củng cố từ parser hiện tại (`parseXlsxBuffer`, dòng 669–814)
1. **Ô công thức (`<f>`) và lỗi công thức (`t="e"`)**: Code hiện tại chỉ đọc thẻ `<v>` mà bỏ qua `<f>` và `t="e"`. Cần phát hiện và gắn cờ cảnh báo khi: (a) ô có `<f>` nhưng không có `<v>` (file xuất từ công cụ chưa tính lại công thức), hoặc (b) ô có `t="e"` (`#REF!`, `#N/A`, `#DIV/0!`, `#VALUE!`).
2. **Làm tròn số (`toFixed(2)`)**: Code hiện tại (dòng 796–798) làm tròn mọi số có `>= 3` chữ số thập phân hoặc ký hiệu khoa học sang `toFixed(2)`. Cần tách rõ việc làm tròn này **chỉ áp dụng ở bước `normScore` cho cột điểm**, KHÔNG áp dụng thô ở bước parse cell để tránh làm hỏng MSSV dạng số dài nếu Excel lưu dưới dạng khoa học.
3. **Unicode & tiếng Việt**: Chuẩn hóa chuỗi bằng `.normalize("NFC")` và loại bỏ ký tự khoảng trắng không ngắt (`\u00A0`, `\u200B`) khi dò tiêu đề cột và chuẩn hóa MSSV.
4. **Định dạng đầu vào MVP**: Chỉ hỗ trợ `.xlsx` (và giữ tùy chọn dán bảng clipboard nếu cần tối thiểu); không cần thêm `.xls` (BIFF8) hay `.ods` trong Read-Only MVP.

---

## 9. UI/UX Specification

- **Không gian làm việc mục tiêu**: Bề rộng Chrome Side Panel thực tế từ `320px` đến `480px` (mặc định Chrome ~`360px–400px`). Mọi layout phải thiết kế theo trục dọc 1 cột (single-column stacked cards), không phụ thuộc màn hình ngang rộng.
- **Điều hướng**: Thanh tab cố định phía trên (`Tổng quan` · `Nhập Excel` · `Xem trước` · `Nhật ký`), mỗi tab hiển thị badge số lượng cảnh báo nếu có.
- **Phân biệt trực quan 2 nguồn dữ liệu**:
  - Dữ liệu từ cổng đào tạo luôn gắn nhãn/màu trung tính `UMS` (xanh teal `#0b5d56` trên nền sáng `#f0fdfa`).
  - Dữ liệu từ tệp người dùng nạp gắn nhãn `Excel` (xanh dương/chàm phân biệt rõ).
  - Trong bảng Preview, mỗi hàng thể hiện rõ cặp so sánh `UMS → Excel` kèm badge trạng thái (`Mới`, `Thay đổi`, `Giữ nguyên`, `Lỗi`, `Thiếu`).
- **Xử lý tràn bảng (Table Overflow)**: Bảng sinh viên và bảng Preview dùng vùng cuộn ngang độc lập (`overflow-x: auto`) với cột đầu tiên (`MSSV`) cố định (`position: sticky; left: 0`) hoặc chuyển sang dạng compact row card ở bề rộng `< 360px`. Cân nhắc render phân trang hoặc virtual list khi danh sách `> 150` SV để cuộn mượt.
- **5 trạng thái giao diện bắt buộc**:
  - **Empty**: Hướng dẫn rõ 2 bước (mở trang UMS hỗ trợ → bấm "Trích xuất trang UMS").
  - **Loading**: Skeleton cho thẻ thông tin lớp và bảng SV kèm nút hủy/timeout rõ ràng.
  - **Success**: Tóm tắt KPI (sĩ số, cột đang mở, tỷ lệ khớp) và danh sách đối chiếu.
  - **Warning**: Banner nổi bật cho SV thiếu/dư, cột bị tắt trên UMS, hoặc ô công thức.
  - **Error / Recovery**: Thông báo lỗi tiếng Việt rõ nguyên nhân (sai origin, trang không hỗ trợ, file hỏng, trùng MSSV DOM) kèm nút hành động khắc phục cụ thể ("Thử trích xuất lại", "Chọn tệp khác", "Xóa phiên").
- **Ràng buộc Read-Only trên UI**: Không có nút "Lưu điểm", "Ghi hệ số", "Đồng bộ bộ môn" hay nút bị mờ giả lập tính năng ghi. Header hiển thị rõ badge **Chỉ-đọc (Read-Only)**.
- **Accessibility (WCAG 2.2 AA)**:
  - Tỷ lệ tương phản chữ thường `>= 4.5:1`, chữ lớn/icon trạng thái `>= 3:1` (không chỉ dựa vào màu sắc để báo lỗi — luôn đi kèm icon và nhãn chữ).
  - Điều hướng bàn phím đầy đủ (`Tab`, `Shift+Tab`, phím mũi tên giữa các tab theo chuẩn WAI-ARIA `tablist`/`tab`/`tabpanel`), vòng focus rõ ràng (`:focus-visible`), kích thước vùng chạm/click tối thiểu `32px–44px` (`>= 24x24 CSS px` theo WCAG 2.2 Target Size Minimum).
  - Quản lý focus khi chuyển tab hoặc mở vùng thông báo lỗi (`aria-live="polite"` cho cập nhật thường, `role="alert"` cho lỗi chặn).

---

## 10. Multi-tab Lifecycle

Bảng xử lý 6 tình huống vòng đời phiên giữa tab UMS và Side Panel:

| Tình huống | Cơ chế phát hiện | Hành vi hệ thống bắt buộc |
| --- | --- | --- |
| **1. Tab UMS đóng** | `chrome.tabs.onRemoved` (SW) → gửi `TAB_CONTEXT_CHANGED(closed)` | Side Panel khóa trạng thái liên kết, hiển thị banner *"Tab UMS đã đóng"*, giữ `importRaw` tạm thời cho tới khi người dùng bấm "Xóa phiên" hoặc chọn trích xuất từ tab UMS khác; xóa `umsData` khi người dùng xác nhận hoặc đóng panel. |
| **2. Tab chuyển sang origin khác** | Không cần quyền `tabs` toàn cục: khi người dùng bấm "Trích xuất" hoặc khi `activeTab` đổi, SW kiểm tra `tab.url` / `sender.url` | Đánh dấu phiên hiện tại là `stale/detached`, chặn đối chiếu với trang ngoài `cd.huemed-univ.edu.vn`, hiển thị trạng thái `ORIGIN_NOT_ALLOWED`. |
| **3. Side Panel đóng / mở lại** | Vòng đời document Side Panel tự hủy toàn bộ JS heap khi đóng | Dữ liệu phiên trong RAM tự động bị xóa sạch (đúng nguyên tắc privacy). Khi mở lại, Side Panel bắt đầu ở trạng thái Empty sạch sẽ. |
| **4. UMS điều hướng sang trang khác** (ví dụ từ `CourseList` sang `MiddleCourseMarkInput`) | Do không có `host_permissions`, `activeTab` sẽ hết hiệu lực sau điều hướng | Khi người dùng bấm "Trích xuất lại", nếu `executeScript` trả lỗi quyền, UI hướng dẫn bấm lại biểu tượng Extension trên thanh công cụ để cấp quyền `activeTab` cho trang mới và làm mới `umsData` (tự động xóa `previewState` cũ để tránh lệch lớp). |
| **5. Content Script mất kết nối** (tab reload/crash giữa chừng) | Timeout `8.000 ms` hoặc `chrome.runtime.lastError` | Hủy request đang chờ theo `correlationId`, chuyển về trạng thái Error với mã `CONTENT_SCRIPT_DISCONNECTED` và nút "Thử lại". |
| **6. Mở nhiều tab UMS cùng lúc** | Mỗi `umsData` snapshot gắn cố định `boundTabId` + `courseCode` + `urlPath` | Side Panel chỉ bám một `boundTabId` tại một thời điểm và hiển thị rõ mã lớp + tên môn trên `PageContextCard`. Khi người dùng chuyển sang tab UMS khác và bấm trích xuất, yêu cầu xác nhận thay thế phiên hiện tại (tránh đối chiếu nhầm file Excel lớp A với DOM lớp B). |

---

## 11. Build Architecture

### Nguyên tắc tách biệt đường build để bảo vệ Bookmarklet
- **Giữ nguyên 100% pipeline Bookmarklet hiện tại**: `src/core/ums-grade-helper.js` và `scripts/build.mjs` không bị sửa đổi để phục vụ Extension v2.0. Bookmarklet tiếp tục đóng băng trên lõi cũ (`64.681` ký tự) cho đến khi có đợt phát hành LTS riêng.
- **Pipeline build độc lập cho Extension v2.0** (khi bắt đầu Phase A):
  - Thêm script riêng (ví dụ `scripts/build-ext-v2.mjs`) đóng gói `src/extension-v2/` + các module cần thiết từ `packages/` thành `dist/extension-v2/` và tệp ZIP riêng (không ghi đè `dist/NhapDiem_*_Bookmarklet.js`, không chạm `docs/latest.json`).
  - **Lựa chọn bundler**: Ưu tiên ES Modules thuần trình duyệt (Chrome MV3 hỗ trợ `type: "module"` cho Service Worker và Side Panel; riêng Content Script tiêm qua `executeScript` cần 1 tệp bundle IIFE duy nhất — có thể dùng `esbuild` làm devDependency nhẹ hoặc script ghép module đơn giản không cần framework nặng).
  - **Không dùng `innerHTML` / `eval` / source maps inline** trong bản production để tuân thủ tuyệt đối CSP của MV3 và Chrome Web Store.
- **Đồng bộ `dist/` và `docs/` (Bookmarklet stale artifact)**:
  - Hiện tại `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js` (`64.417` ký tự) đang lệch `dist/` (`64.681` ký tự) do quy trình sao chép thủ công được mô tả ở `docs/DEV.md` bước 4.
  - **Không đặt hard limit `64.500` ký tự ngay bây giờ** vì artifact hiện tại là `64.681` ký tự (sẽ làm gãy build lập tức). Thay vào đó: (1) duy trì trần cứng hiện tại `< 65.536` ký tự trong `verify.mjs`, (2) khi có đợt đóng băng Bookmarklet LTS riêng, tách phần mã không cần thiết (nếu có) để đưa kích thước về mức mục tiêu trước rồi mới thiết lập ngưỡng soft/hard limit tương ứng và tự động hóa bước kiểm tra khớp SHA-256 giữa `dist/` và `docs/` khi chạy `--sync-latest`.

---

## 12. Testing Strategy

1. **Unit Tests (Node.js `node --test`)**:
   - `packages/core/validation`: 100% parity với các rule đã kiểm chứng từ `tests/p0-remediation.test.mjs` và `tests/p05-remediation.test.mjs` (`normScore`, `normMsvKey`, `isExistingScoreEmpty`, `detectDuplicateMsvs`, ngưỡng khớp `< 80%`).
   - `packages/parsers`: bổ sung bộ fixture `.xlsx` tổng hợp (không dùng dữ liệu thật): multi-sheet, ô công thức thiếu `<v>`, lỗi công thức `#REF!`/`#N/A`, Unicode NFD/NFC tiếng Việt, số khoa học, file vượt `MAX_XLSX_ROWS`/`MAX_XLSX_CELLS`, tệp ZIP hỏng và mô phỏng ZIP bomb.
   - `packages/ums-adapter`: kiểm thử DOM extractor trên fixture HTML mô phỏng `CourseList`, `MiddleCourseMark`, `MiddleCourseMarkInput`, trường hợp trùng MSSV DOM, trang rỗng `0 SV`, và DOM thay đổi cấu trúc.
2. **Protocol & Security Tests**:
   - Kiểm thử unit cho Service Worker message router: từ chối `sender.id` lạ, từ chối origin giả mạo (`https://cd.huemed-univ.edu.vn.evil.com`), từ chối `type` ngoài whitelist, xử lý timeout `8.000 ms`, và xác nhận không có trường cookie/token nào lọt vào payload.
3. **Static & Manifest Audit (`scripts/verify-ext-v2.mjs`)**:
   - Kiểm tra `manifest.json` chỉ có `["activeTab", "scripting", "sidePanel"]`, không có `host_permissions`, không có static `content_scripts`, không có `innerHTML`/`eval`/`new Function`, không chứa bất kỳ chuỗi endpoint ghi (`SaveMiddleCoureMarkConfig`, `SubmitCourseMarks`, `method: "POST"`), không rò rỉ file `preview/` hay dữ liệu cá nhân.
4. **Browser E2E Tests (Playwright trên Chromium)**:
   - Chạy trên trang mock UMS cục bộ (`preview/sandbox.html` hoặc fixture HTTP cục bộ): mở Side Panel, trích xuất DOM, nạp file `.xlsx` giả lập, kiểm tra ánh xạ cột, kiểm tra cảnh báo trùng MSSV/lệch lớp, kiểm tra bàn phím/focus và trạng thái khi đóng tab.

---

## 13. Phase Roadmap

> **Quy tắc chung**: Không có Phase nào trong lộ trình này triển khai Write Adapter hay gửi `POST` lên UMS.

### Phase A — Extension Foundation
- **Scope**: Khởi tạo cấu trúc `src/extension-v2/` (Manifest V3 có `sidePanel`, Service Worker broker, Content Script stub, Side Panel shell, Message Protocol v1, kiểm tra origin/sender).
- **Dependencies**: AUD-23 Blueprint được phê duyệt.
- **Files dự kiến**: `src/extension-v2/manifest.template.json`, `src/extension-v2/background/sw.js`, `src/extension-v2/content/extractor.js`, `src/extension-v2/sidepanel/{index.html,app.js,styles.css}`, `packages/core/protocol/messages.js`, `scripts/build-ext-v2.mjs`.
- **Acceptance Criteria**: Click biểu tượng Extension trên `cd.huemed-univ.edu.vn` mở được Side Panel; trên origin khác hiển thị trạng thái không hỗ trợ; `PING_CONTEXT` qua lại giữa Side Panel ↔ SW ↔ Content Script thành công; không thay đổi bất kỳ tệp nào của Bookmarklet.
- **Regression Tests**: Unit test message protocol & origin/sender validator + chạy lại toàn bộ 18 test cases hiện tại của Bookmarklet/v1 đảm bảo 0 hồi quy.
- **Risks**: Hành vi cấp quyền `activeTab` khi gọi `chrome.sidePanel.open()` có thể khác nhau giữa các phiên bản Chrome.
- **GO/NO-GO**: **GO** sang Phase B chỉ khi xác minh thực tế trên Chrome thật rằng `activeTab` + `sidePanel.open()` tiêm được Content Script mà không cần `host_permissions`.

### Phase B — Read-Only UMS Adapter
- **Scope**: Trích xuất và chuẩn hóa `packages/core/validation/`, `packages/core/domain/`, và `packages/ums-adapter/` (chỉ-đọc) cho 3 loại trang (`CourseList`, `MiddleCourseMark`, `MiddleCourseMarkInput`) + phát hiện trùng MSSV DOM + xử lý lỗi khi DOM thay đổi.
- **Dependencies**: Phase A PASS.
- **Files dự kiến**: `packages/core/validation/*.js`, `packages/core/domain/*.js`, `packages/ums-adapter/{detect-page.js,extract-course-list.js,extract-mark-view.js,extract-mark-input.js}`.
- **Acceptance Criteria**: Trích xuất chính xác danh sách lớp/sinh viên/cột điểm từ fixture DOM và trang UMS thực (read-only); chặn và báo rõ khi phát hiện trùng MSSV DOM; tuyệt đối 0 lời gọi `fetch`/POST/DOM mutation.
- **Regression Tests**: Parity tests so khớp đầu ra với `extractUmsFormRows` / `buildUmsDomModel` của lõi v1 + test biên DOM hỏng/0 SV.
- **Risks**: Khác biệt nhỏ về cấu trúc DOM giữa các học kỳ hoặc trạng thái lớp đã khóa điểm trên UMS.
- **GO/NO-GO**: **GO** sang Phase C khi toàn bộ unit/parity tests PASS và kiểm định tĩnh xác nhận 0 write sink trong `ums-adapter`.

### Phase C — Parser & Preview
- **Scope**: Tách và gia cố `packages/parsers/` (giới hạn rows/cells/sheets, phát hiện `<f>` và `t="e"`, Unicode NFC, tách làm tròn điểm khỏi bước parse cell), xây dựng luồng Import → Mapping → Validation → Read-Only Preview trong Side Panel.
- **Dependencies**: Phase B PASS.
- **Files dự kiến**: `packages/parsers/{xlsx-reader.js,header-detector.js,matrix-normalizer.js}`, `packages/core/domain/diff-engine.js`, các view `ImportPanel`, `ColumnMapping`, `ValidationSummary`, `PreviewPanel`.
- **Acceptance Criteria**: Nạp `.xlsx` giả lập thành công, tự nhận diện cột MSSV/KT1–KT5, cảnh báo cứng khi khớp lớp `< 80%`, hiển thị bảng đối chiếu phân biệt rõ nguồn UMS và Excel, mọi dữ liệu chỉ nằm trong RAM.
- **Regression Tests**: Bộ unit test `.xlsx` đầy đủ (multi-sheet, formula, malformed ZIP, ZIP bomb simulation, duplicate MSSV trong file) + parity test `normScore` / `detectDuplicateMsvs`.
- **Risks**: File Excel từ giảng viên dùng nhiều định dạng tiêu đề khác nhau hoặc có dòng gộp (merged cells).
- **GO/NO-GO**: **GO** sang Phase D khi 100% test parser & diff-engine PASS và không có hiện tượng rò rỉ bộ nhớ sau nhiều lần nạp/xóa file.

### Phase D — UX Refinement
- **Scope**: Hoàn thiện giao diện responsive `320px–480px`, 5 trạng thái (empty/loading/success/warning/error), WCAG 2.2 AA (keyboard, focus, contrast, aria-live), xử lý 6 tình huống multi-tab lifecycle, tối ưu hiệu năng bảng `> 150` SV và `ActivityLog` không PII.
- **Dependencies**: Phase C PASS.
- **Files dự kiến**: Cập nhật `src/extension-v2/sidepanel/*`, bộ test accessibility & lifecycle.
- **Acceptance Criteria**: Vượt kiểm tra bàn phím toàn luồng, tỷ lệ tương phản đạt WCAG 2.2 AA, xử lý sạch sẽ cả 6 kịch bản đóng/chuyển/điều hướng tab, `ActivityLog` có 0 MSSV/điểm.
- **Regression Tests**: Automated a11y checks + lifecycle state tests + kiểm tra hiệu năng render danh sách 500 SV giả lập.
- **Risks**: Tràn chiều ngang bảng Preview ở bề rộng `320px`.
- **GO/NO-GO**: **GO** sang Phase E khi hoàn tất kiểm tra UX thủ công trên Chrome Side Panel ở bề rộng `320px` và `420px`.

### Phase E — Release Preparation (Read-Only Beta)
- **Scope**: Xây dựng `scripts/verify-ext-v2.mjs`, kiểm định Manifest & quyền tối thiểu, kiểm tra kích thước bundle, chạy Browser E2E trên Chromium, cập nhật tài liệu cài đặt riêng cho bản Read-Only Beta.
- **Dependencies**: Phase D PASS.
- **Files dự kiến**: `scripts/verify-ext-v2.mjs`, `tests/e2e/extension-v2-readonly.spec.mjs`, tài liệu hướng dẫn cài đặt cục bộ (Load Unpacked).
- **Acceptance Criteria**: `verify-ext-v2.mjs` PASS 100%, E2E PASS trên Chromium, 0 thay đổi trên Bookmarklet và `docs/latest.json`, gói ZIP sạch không chứa file dev/preview.
- **Regression Tests**: Toàn bộ test suite cũ (`18` cases) + toàn bộ test suite v2 mới + E2E.
- **Risks**: Thay đổi chính sách Chrome Web Store đối với Side Panel hoặc cần giải trình quyền `scripting`.
- **GO/NO-GO**: **GO** phát hành nội bộ Read-Only Beta khi đạt đủ 100% tiêu chí kiểm định bảo mật, quyền riêng tư và E2E.

---

## 14. Risks & Open Questions

1. **Hành vi `activeTab` khi người dùng chuyển trang trong UMS (`Open Question — cần thử nghiệm Phase A`)**: Khi Side Panel đang mở và người dùng bấm link từ `CourseList` sang `MiddleCourseMarkInput`, `activeTab` sẽ hết hiệu lực. Cần kiểm chứng trên Chrome thực xem UX "bấm lại biểu tượng Extension để đọc trang mới" có đủ mượt không, hay cần bổ sung `optional_host_permissions: ["https://cd.huemed-univ.edu.vn/*"]` ở giai đoạn sau.
2. **Trạng thái `P0-04` vẫn đang mở**: Dù không chặn Read-Only MVP, mọi kế hoạch về Write Adapter (sau Phase E) vẫn bị chặn hoàn toàn bởi việc chưa xác minh `ums.teacher.js`, `ums.message.js` và Live Request Network.
3. **Lệch artifact `docs/` vs `dist/` của Bookmarklet**: `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js` (`64.417` ký tự) đang cũ hơn `dist/` (`64.681` ký tự) — cần xử lý trong một đợt phát hành/đồng bộ Bookmarklet riêng, không trộn lẫn vào công việc Extension v2.0.
4. **Chiến lược bundler tối thiểu cho Content Script**: Cần chốt giữa việc thêm `esbuild` làm `devDependency` (đóng gói `extractor.js` từ `packages/ums-adapter/` sạch và nhanh) hay giữ cấu trúc không thêm dependency ngoài `terser` hiện có.
5. **Hỗ trợ dán Clipboard (TSV/CSV) trong Read-Only MVP**: Lõi hiện tại có `parseMatrix` hỗ trợ dán trực tiếp từ Excel/Google Sheets. Cần quyết định ở Phase C có giữ ô dán nhanh làm phương án phụ cạnh file `.xlsx` hay chỉ tập trung thuần `.xlsx` cho MVP gọn nhẹ.
