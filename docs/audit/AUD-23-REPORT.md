# AUD-23 — ARCHITECTURE AUDIT & READ-ONLY EXTENSION V2.0 FEASIBILITY REPORT

- **Repository**: `rinaheart/tdytools-ums-grade-helper`
- **Baseline**: `v2026.12.24.1630`
- **Chế độ thực hiện**: **READ-ONLY ARCHITECTURE WORK** (bảo toàn 100% git working tree trước khi làm; chỉ tạo 2 tài liệu `docs/architecture/EXTENSION-V2-READONLY.md` và `docs/audit/AUD-23-REPORT.md`)
- **Ngày thực hiện**: 2026-12-25 (UTC+7)
- **Tài liệu đối chiếu**: `docs/audit/AUD-19-REPORT.md`, `AUD-20-REPORT.md`, `AUD-21-REPORT.md`, `AUD-22-REPORT.md`, `CSRF-CONTRACT.md`, `src/core/ums-grade-helper.js`, `src/adapters/extension/*`, `scripts/{build,verify}.mjs`, `preview/*`, `tests/*`, `package.json`, `docs/DEV.md`.

---

## 1. Executive Summary

- **Tính khả thi (`GO` cho Read-Only MVP)**: Mã nguồn hiện tại đã chứa hầu hết các hàm thuần có giá trị cao (chuẩn hóa điểm/MSSV, phát hiện trùng lặp, đọc DOM theo từng hàng `<tr>`, bộ giải nén `.xlsx` thuần trình duyệt không phụ thuộc thư viện ngoài). Việc tách sang kiến trúc **Chrome Extension v2.0 Side Panel (Read-Only)** có thể thực hiện bằng phương pháp **trích xuất chọn lọc (selective extraction)** mà không cần viết lại toàn bộ nghiệp vụ và không chạm vào Bookmarklet.
- **Tách biệt rủi ro Bookmarklet**: Bookmarklet hiện tại đang ở mức **64.681 ký tự** (dư đúng `855` ký tự dưới trần `65.536`) và bản sao `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js` (`64.417` ký tự) đang bị cũ (stale) so với `dist/`. Đường build Extension v2.0 bắt buộc phải tách độc lập khỏi `src/core/ums-grade-helper.js` để không gây tăng dung lượng Bookmarklet và không phá vỡ tính ổn định của nhánh dự phòng.
- **Trạng thái bảo mật & quyền riêng tư**: Giữ nguyên nguyên tắc least privilege (`activeTab` + `scripting` + thêm duy nhất `sidePanel`, **không** thêm `host_permissions` hay `<all_urls>`), vận hành **100% in-memory** (loại bỏ cả việc ghi `localStorage` của lõi v1), không có bất kỳ write method nào trong toàn bộ 5 giai đoạn (Phase A–E).

---

## 2. Codebase Audit

### 2.1. Hiện trạng Git Working Tree (trước và sau AUD-23)
Kiểm tra `git status --short` ghi nhận các thay đổi chưa commit từ các đợt remediation trước (`AUD-19` → `AUD-22`), bao gồm chỉnh sửa `src/core/ums-grade-helper.js`, `scripts/build.mjs`, `preview/*`, `package.json`, `version.json`, `docs/latest.json`, cùng các thư mục chưa track `docs/audit/`, `tests/`, `docs/DEV.md`, `docs/previews/`. Toàn bộ trạng thái này được bảo toàn nguyên vẹn trong AUD-23.

### 2.2. Kiểm kê các thành phần thực tế trong repository

| Thành phần | Tệp thực tế | Kích thước / Quy mô | Đánh giá hiện trạng |
| --- | --- | --- | --- |
| **Lõi nghiệp vụ & UI v1** | `src/core/ums-grade-helper.js` | 2.790 dòng (131.230 byte) | IIFE đơn khối gộp chung: hằng số, `fetchWithTimeout`, validation/DOM helpers, `parseXlsxBuffer` (L669–814), luồng `CourseList` (L831+), luồng `MiddleCourseMarkInput` (L1737+), luồng `MiddleCourseMark` (L2635+), và toàn bộ UI overlay (`THEME_CSS`, `mkModal`). |
| **Adapter Extension v1** | `src/adapters/extension/manifest.template.json` (31 dòng), `background.js` (49 dòng) | Rất gọn | MV3 chuẩn, quyền `["activeTab", "scripting"]`, không có `host_permissions`, xác thực `new URL(rawUrl).origin === ALLOWED_ORIGIN`, tiêm `content.js` on-demand. Chưa có `sidePanel`. |
| **Build & Verify** | `scripts/build.mjs` (189 dòng), `scripts/verify.mjs` (145 dòng) | Pure Node + `terser` | Build đồng thời Extension ZIP + Bookmarklet 1 dòng ASCII. `docs/latest.json` chỉ cập nhật khi có `--sync-latest`. `verify.mjs` kiểm tra chặt CWS limits, cấm `innerHTML`/`eval`/`Function`, cấm rò rỉ PII và file `preview/`. |
| **Preview Studio** | `preview/{index.html,sandbox.html,preview.js,preview.css,preview-logic.mjs,mock-ums.js}` | 7 tệp (kèm 1 tệp test) | Độc lập hoàn toàn với bản đóng gói release; cung cấp môi trường mô phỏng UMS Hitec (3 môn / 6 lớp / 15 SV) hữu ích cho việc xây dựng fixture E2E. |
| **Kiểm thử tự động** | `preview/preview-logic.test.mjs`, `tests/p0-*.mjs`, `tests/p05-*.mjs`, `tests/p21-*.mjs` | 4 tệp / 18 test cases / 238 assertions | 100% pass bằng `node --test`; hiện đang trích xuất hàm từ chuỗi `ums-grade-helper.js` bằng regex + `vm.runInNewContext`. Khi tách thành module ES ở v2.0, kiểm thử sẽ import trực tiếp sạch hơn nhiều. |
| **Dependencies** | `package.json` | `express` (dep), `terser` (devDep) | Rất ít phụ thuộc; không có React/Vue/bundler nặng. |

---

## 3. Reuse vs Rewrite Assessment

Phân loại toàn bộ thành phần hiện có theo 5 nhóm yêu cầu:

| Nhóm xử lý | Thành phần / Hàm cụ thể trong source thực tế | Vị trí nguồn (`src/core/ums-grade-helper.js` & khác) | Lý do kỹ thuật |
| --- | --- | --- | --- |
| **1. Reuse trực tiếp** | `scripts/verify.mjs` (logic kiểm tra CWS, cấm unsafe sink, kiểm tra rò rỉ PII), bộ icon PNG `src/adapters/extension/icons/*`, cơ chế pure-Node ZIP trong `scripts/build.mjs`, `isAllowedTabUrl` trong `background.js`. | `scripts/verify.mjs`, `src/adapters/extension/*` | Đã kiểm chứng kỹ, không phụ thuộc UI overlay, tái sử dụng ngay cho pipeline v2.0. |
| **2. Extract thành module dùng chung** | `normText` (L22), `detectDuplicateMsvs` (L159), `extractUmsFormRows` (L199), `buildUmsDomModel` (L249), `buildSavePlanFingerprint` (L317), `parseHsStrict` (L535), `parseXlsxBuffer` (L669–814, kèm gia cố), `normMsvKey` (L1760), `isExistingScoreEmpty` (L1761), `normScore` (L1835), `parseMatrix` (L1846), `detectKtHeader` (L1890), `inspectMiddleCourseMarkDoc` (L2636). | `src/core/ums-grade-helper.js` | Là các hàm thuần hoặc chỉ-đọc DOM đã qua kiểm thử hồi quy AUD-19/20/21; trích sang `packages/*` để Extension v2.0 dùng trực tiếp (không làm phình lõi Bookmarklet). |
| **3. Viết lại phù hợp MV3** | Service Worker (`background.js` → `sw.js` có `sidePanel` + message router + correlation ID/timeout), Content Script (`extractor.js` chạy on-demand trả JSON thay vì dựng modal), toàn bộ giao diện Side Panel (`src/extension-v2/sidepanel/`), và trình đối chiếu diff phục vụ Preview tách rời khỏi logic POST. | `src/adapters/extension/background.js`, phần UI trong `ums-grade-helper.js` | MV3 Side Panel yêu cầu kiến trúc tách biệt context (Side Panel ↔ SW ↔ Content Script) và responsive bề rộng hẹp `320–480px`. |
| **4. Giữ nguyên trong Bookmarklet** | Toàn bộ `src/core/ums-grade-helper.js` (bao gồm `THEME_CSS`, `mkModal`, luồng ghi `CourseList` & `MiddleCourseMarkInput`, `createSaveGuard`, `createMultiColSaveSession`, `buildMarkInputPayload`, `fetchWithTimeout`), `scripts/build.mjs`, và `preview/*`. | `src/core/ums-grade-helper.js`, `scripts/build.mjs`, `preview/*` | Bảo toàn 100% nhánh dự phòng Bookmarklet và Preview Studio đang hoạt động; không gây tăng kích thước vượt trần 65.536 ký tự. |
| **5. Loại bỏ khỏi kiến trúc Extension v2.0 Read-Only** | Mọi lời gọi ghi dữ liệu (`SaveMiddleCoureMarkConfig`, `MiddleCourseMarkInput` POST, `SubmitCourseMarks`, `buildMarkInputPayload`), tính năng `Dept Sync` (`syncBar`), lưu lịch sử vào `localStorage` của trang UMS (`LS_KEY = "tdy_ums_hs_history_v1"`), và mọi thao tác giả lập click/submit trên trang UMS (`teaching_NhapCauHinhDiem`, `cfgBtn.click()`). | `src/core/ums-grade-helper.js` (L10, L334, L1035, L1367, L1692, L2568, L2742–2754) | Vi phạm nguyên tắc Read-Only by Design hoặc gây rủi ro lưu trữ trên origin UMS. |

---

## 4. Architecture Decision Records (ADRs)

- **ADR-01 — Chọn Side Panel thay vì DOM Overlay hoặc Popup**: Side Panel tồn tại song song với bảng điểm UMS, không bị đóng khi click ra ngoài như Popup, không xung đột CSS Bootstrap 3 của UMS như Overlay, và hỗ trợ kéo-thả file `.xlsx` ổn định.
- **ADR-02 — Giữ nguyên mô hình quyền tối thiểu (`activeTab` + `scripting` + `sidePanel`), không thêm `host_permissions`**: Đảm bảo mức bảo mật cao nhất và dễ duyệt CWS. Chấp nhận đánh đổi UX có kiểm soát: khi chuyển trang UMS, người dùng bấm lại biểu tượng Extension để cấp lại `activeTab` (ghi nhận `optional_host_permissions` là phương án mở rộng có điều kiện sau này nếu thực nghiệm Phase A cho thấy cần thiết).
- **ADR-03 — Không tạo `packages/core/workflow/` trong Read-Only MVP**: Loại bỏ lớp trừu tượng thừa vì luồng Read-Only là tuyến tính và không có quản lý khóa/phiên ghi nhiều cột.
- **ADR-04 — Tách độc lập đường build Extension v2.0 khỏi Bookmarklet**: Sao chép/trích xuất mã thuần sang `packages/` thay vì bắt `scripts/build.mjs` ghép ngược lại vào Bookmarklet, giúp bảo vệ tuyệt đối headroom `855` ký tự hiện tại của Bookmarklet.
- **ADR-05 — 100% In-Memory State, không dùng `chrome.storage` hay `localStorage` cho dữ liệu lớp/điểm**: Triệt tiêu hoàn toàn nguy cơ tồn dư dữ liệu sinh viên trên đĩa cứng trình duyệt.

---

## 5. Security Review

- **Least Privilege**: Chỉ thêm duy nhất 1 quyền `sidePanel` (không tăng phạm vi đọc/ghi dữ liệu web). Tuyệt đối không dùng `host_permissions: ["<all_urls>"]`, `webRequest`, `cookies`, `debugger`, `tabs`.
- **Chống Spoofing & Origin Confusion**: Xác thực kép (Service Worker kiểm tra `sender.id`, `sender.tab.id`, `new URL(url).origin === ALLOWED_ORIGIN`; Content Script kiểm tra lại `location.origin !== ALLOWED_ORIGIN`). Không sử dụng static `content_scripts`.
- **Chống XSS & Prototype Pollution**: Kế thừa chính sách 0 `innerHTML`/0 `eval`/0 `new Function` từ `scripts/verify.mjs`; ép dùng `Map`/`Set` cho bảng tra cứu MSSV và ánh xạ cột.
- **Chống lạm dụng đầu vào `.xlsx`**: Giữ nguyên trần 15 MB file / 20 MB XML / 500 cột / 4.096 ZIP entries; bổ sung giới hạn số dòng (`5.000`), số ô (`100.000`) và kiểm tra lỗi công thức (`t="e"`, `<f>` không có `<v>`).
- **Kiểm soát Read-Only tuyệt đối**: Đưa quy tắc kiểm tra tĩnh vào `verify-ext-v2.mjs` để build thất bại ngay nếu phát hiện chuỗi endpoint ghi hoặc `method: "POST"` xuất hiện trong bundle v2.0.

---

## 6. Privacy Review

- **Phân loại dữ liệu**: Dữ liệu trích xuất từ UMS (`umsData`) và dữ liệu từ tệp người dùng nạp (`importRaw`) được gắn nhãn nguồn tách biệt rõ ràng trong `SessionStore` và chỉ tồn tại trên RAM của trang Side Panel.
- **Điểm cải thiện so với v1**: Lõi v1 hiện có `LS_KEY = "tdy_ums_hs_history_v1"` ghi vào `localStorage` của trang UMS. Extension v2.0 Read-Only loại bỏ hoàn toàn hành vi đọc/ghi `localStorage` trên trang UMS và không dùng `chrome.storage` cho dữ liệu bảng điểm.
- **Chống rò rỉ qua log và mạng**: Không gửi bất kỳ request mạng nào từ Side Panel hay Service Worker; `ActivityLog` và `console.*` bị cấm ghi MSSV, họ tên, hoặc điểm số (chỉ ghi số đếm tổng hợp và mã lỗi kỹ thuật).
- **Vòng đời xóa dữ liệu**: Có nút "Xóa dữ liệu phiên" rõ ràng ở Header/Settings; đóng Side Panel tự động giải phóng toàn bộ bộ nhớ phiên.

---

## 7. Parser Assessment

Kiểm định trực tiếp `parseXlsxBuffer` (`src/core/ums-grade-helper.js`, dòng 669–814) ghi nhận:
- **Điểm mạnh cần giữ**: Không phụ thuộc thư viện bên thứ ba nặng (dùng `DecompressionStream('deflate-raw')` + `DOMParser` XML NS-safe), đã có chống ZIP bomb theo luồng đọc (`total > MAX_XML_BYTES` → `rd.cancel()`), hỗ trợ cả `sharedStrings.xml` và `inlineStr`.
- **4 điểm yếu cần khắc phục khi trích sang `packages/parsers/`**:
  1. **Thiếu giới hạn rows/cells/sheets**: Chưa chặn file có hàng chục nghìn dòng trống hoặc hàng trăm nghìn ô.
  2. **Đọc cứng `sheet1.xml`**: Chưa đọc `xl/workbook.xml` để lấy danh sách/tên sheet khi bảng điểm nằm ở sheet thứ 2 trở đi.
  3. **Chưa xử lý ô công thức (`<f>`) và lỗi (`t="e"`)**: Dễ đọc nhầm ô lỗi công thức thành chuỗi lỗi không rõ ngữ cảnh hoặc ô công thức chưa cache thành rỗng (`""`).
  4. **Làm tròn sớm `toFixed(2)` ngay trong parser (dòng 796–798)**: Cần chuyển logic làm tròn sang lớp `normScore` ở tầng validation để không ảnh hưởng cột MSSV nếu Excel lưu số dạng khoa học.

---

## 8. UX Assessment

- **Phù hợp bề rộng Side Panel (`320px–480px`)**: Chuyển từ modal ngang rộng `800px` sang bố cục 1 cột theo 4 tab gọn (`Tổng quan`, `Nhập Excel`, `Xem trước`, `Nhật ký`), tránh vỡ chữ trên chiều rộng hẹp như đã gặp trên Preview mobile.
- **Khả năng đọc và phát hiện lỗi**: Tách rõ màu/nhãn giữa nguồn `UMS` và `Excel`, ưu tiên hiển thị `ValidationSummary` và `DuplicateAlertBanner` ngay đầu luồng trước khi xem chi tiết từng hàng.
- **Tiếp cận & Bền vững (WCAG 2.2 AA)**: Đảm bảo tương phản `>= 4.5:1`, không dùng màu đơn độc làm tín hiệu lỗi, điều hướng bàn phím đầy đủ qua các tab và bảng, có trạng thái loading/empty/error/recovery rõ ràng, và không hiển thị bất kỳ nút giả lập ghi dữ liệu nào.

---

## 9. Roadmap

| Phase | Trọng tâm | Điều kiện mở khóa (Entry) | Cổng chuyển tiếp (GO Criteria) |
| --- | --- | --- | --- |
| **Phase A** | Extension Foundation (Manifest, SW, Content stub, Side Panel shell, Protocol v1) | AUD-23 được duyệt | Xác minh trên Chrome thật: `activeTab` + `sidePanel.open()` hoạt động không cần `host_permissions`; 18/18 test cũ pass. |
| **Phase B** | Read-Only UMS Adapter (extractors + DOM duplicate check) | Phase A PASS | Parity tests khớp lõi v1; kiểm định tĩnh xác nhận 0 write method / 0 DOM mutation. |
| **Phase C** | Parser & Preview (gia cố `.xlsx`, mapping, validation, diff preview) | Phase B PASS | 100% unit test `.xlsx` biên + diff-engine PASS; dữ liệu 100% in-memory. |
| **Phase D** | UX Refinement (responsive `320–480px`, WCAG 2.2 AA, 6 kịch bản multi-tab) | Phase C PASS | Kiểm tra bàn phím/tương phản đạt AA; xử lý sạch 6 tình huống vòng đời tab; 0 PII trong `ActivityLog`. |
| **Phase E** | Release Preparation (verify script, manifest/bundle audit, Chromium E2E, tài liệu cài đặt) | Phase D PASS | `verify-ext-v2.mjs` + E2E PASS; 0 ảnh hưởng đến Bookmarklet và `docs/latest.json`. |

---

## 10. Acceptance Criteria

AUD-23 đạt tiêu chuẩn hoàn thành khi thỏa mãn toàn bộ 10 điểm sau:
1. Kiến trúc bám sát 100% mã nguồn thực tế (`src/core/ums-grade-helper.js`, `src/adapters/extension/*`, `scripts/{build,verify}.mjs`, `preview/*`, `tests/*`).
2. Không có giả định về module hoặc API chưa kiểm chứng (những điểm cần thử nghiệm thực tế trên Chrome như `activeTab` sau điều hướng đã được ghi rõ).
3. Ranh giới module có lý do kỹ thuật rõ ràng (loại bỏ `packages/core/workflow/` thừa trong Read-Only MVP).
4. Message Protocol được đặc tả đầy đủ (envelope, 5 message types, xác thực sender/tab/origin, timeout, mã lỗi).
5. Permission Matrix tuân thủ least privilege (`activeTab`, `scripting`, `sidePanel`; không `host_permissions`).
6. Data flow và toàn bộ 5 Phase không chứa bất kỳ thao tác ghi dữ liệu UMS nào.
7. Không có dữ liệu sinh viên nào bị lưu vào storage bền vững hay gửi ra ngoài.
8. Roadmap chia 5 Phase có thể kiểm thử và quyết định GO/NO-GO độc lập.
9. Các vấn đề chưa xác minh (`P0-04`, lệch `docs/` vs `dist/`, ngưỡng kích thước Bookmarklet `64.681` ký tự) được ghi nhận trung thực, không đặt hard limit `64.500` khi artifact hiện tại đang vượt mức đó.
10. Không có bất kỳ chỉnh sửa nào ngoài 2 tài liệu `docs/architecture/EXTENSION-V2-READONLY.md` và `docs/audit/AUD-23-REPORT.md`.

---

## 11. Unresolved Risks

| Mã rủi ro | Mức độ | Mô tả | Hướng xử lý |
| --- | --- | --- | --- |
| `AUD23-R1` | **P1** | `activeTab` hết hiệu lực khi người dùng điều hướng sang trang UMS khác trong lúc Side Panel đang mở | Thử nghiệm thực tế ở Phase A; chuẩn bị sẵn flow hướng dẫn bấm lại icon Extension, và chỉ xem xét `optional_host_permissions` cho đúng 1 origin nếu UX thực tế bất tiện. |
| `AUD23-R2` | **P1** | Bản sao `docs/NhapDiem_v2026.12.24.1630_Bookmarklet.js` (`64.417` ký tự) đang lệch `dist/` (`64.681` ký tự) | Xử lý tách biệt trong đợt đồng bộ/đóng băng Bookmarklet LTS (không gộp vào Extension v2.0); chỉ đặt ngưỡng soft/hard limit mới sau khi có phương án giảm kích thước và chuẩn hóa source-of-truth. |
| `AUD23-R3` | **P0 (Chặn Write Adapter)** | `P0-04 Global AJAX Hooks` (`ums.teacher.js`, `ums.message.js`, main-world `window.$`) và `P0-04 Live Request` vẫn là `NOT VERIFIED` | Giữ nguyên trạng thái `NO-GO` cho mọi luồng ghi dữ liệu; không ảnh hưởng đến việc triển khai Phase A–E Read-Only. |
| `AUD23-R4` | **P2** | Chưa chốt công cụ bundle cho Content Script v2.0 (`esbuild` vs script ghép thuần) và có giữ tính năng dán clipboard (`parseMatrix`) trong MVP hay không | Chốt trước khi khởi động Phase A (bundler) và Phase C (clipboard). |

---

## 12. Final Recommendation

- **Phê duyệt `GO` để triển khai Phase A (Extension Foundation)** theo đúng thiết kế trong `docs/architecture/EXTENSION-V2-READONLY.md`, bắt đầu bằng việc kiểm chứng thực tế cơ chế `activeTab` + `chrome.sidePanel.open()` trên Chrome MV3 mà không thêm `host_permissions`.
- **Giữ nguyên trạng thái đóng băng đối với Bookmarklet** trong suốt quá trình xây dựng Extension v2.0 Read-Only; không sửa `src/core/ums-grade-helper.js` hay `scripts/build.mjs` cho mục đích v2.0.
- **Song song (độc lập với Phase A–E)**: Khi thuận tiện trên máy cá nhân, bạn có thể kiểm tra 2 tệp `ums.teacher.js` / `ums.message.js` và cấu trúc Live Network để khép kín `P0-04` trước khi xem xét đồng bộ `docs/` cho Bookmarklet LTS hoặc mở khóa thiết kế Write Adapter sau này.
