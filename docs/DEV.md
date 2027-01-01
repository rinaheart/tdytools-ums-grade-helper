# Tài liệu Phát triển & Triển khai (DEV Guide)

Tài liệu này dành cho lập trình viên / người bảo trì dự án **TdyTools - UMS Grade Helper**. Tài liệu hướng dẫn sử dụng dành cho giảng viên nằm riêng tại [`../README.md`](../README.md).

## Kiến trúc 1 lõi — 2 đầu ra

Toàn bộ nghiệp vụ và giao diện nằm trong một tệp lõi duy nhất `src/core/ums-grade-helper.js`, được `scripts/build.mjs` biên dịch đồng thời ra 2 đầu ra:

1. **Chrome Extension (Manifest V3):** `dist/TdyTools-UMS-Grade-Helper-<file_tag>.zip` — chạy trên Chrome, Edge, Cốc Cốc; chỉ yêu cầu quyền tối thiểu `activeTab` + `scripting` (không có `host_permissions`).
2. **Bookmarklet (1 dòng ASCII):** `dist/NhapDiem_<file_tag>_Bookmarklet.js` — nén qua Terser (`ascii_only=true`) và tự động rút gọn tên class CSS (`.tdy-*` → `.t-*`) để luôn nằm dưới ngưỡng `65,536` ký tự của trình duyệt.

## Cấu trúc thư mục

```text
tdytools-ums-grade-helper/
├── version.json                         # Nguồn chân lý duy nhất cho phiên bản (GMT+7)
├── src/
│   ├── core/ums-grade-helper.js         # Lõi nghiệp vụ + UI (Variant C Hybrid, CSP-safe)
│   └── adapters/extension/              # Manifest V3 template, background.js, bộ icon PNG/SVG
├── scripts/
│   ├── build.mjs                        # Build Extension (.zip) + Bookmarklet (.js) + docs/latest.json
│   └── verify.mjs                       # Kiểm thử tĩnh, bảo mật CWS, giới hạn Bookmarklet & rò rỉ dữ liệu
├── preview/                             # UMS Hitec Bootstrap 3 Preview Studio (dev-only, không đóng gói release)
├── docs/                                # GitHub Pages (index.html, privacy-policy.html, latest.json, previews/, DEV.md)
├── store-assets/                        # Văn bản nộp duyệt Chrome Web Store
└── .github/workflows/release.yml        # Tự động build & tạo GitHub Release khi push tag v*
```

## Chạy Preview Studio & Kiểm thử cục bộ

```bash
npm ci                # Cài đúng phiên bản đã khóa trong package-lock.json (Node theo .node-version)
npm test              # Chạy toàn bộ bộ unit/regression test (Node test runner)
npm run preview       # Mở Preview Studio tại http://localhost:3000 (mô phỏng UMS Hitec 3 môn / 6 lớp / 15 SV)
npm run build         # Build Extension + Bookmarklet vào dist/ (KHÔNG sửa docs/)
npm run sync:docs     # Đồng bộ tường minh Bookmarklet từ dist/ sang docs/ và cập nhật docs/latest.json
npm run release       # Đồng bộ docs/ + latest.json và chạy toàn bộ kiểm định scripts/verify.mjs
```

> Thư mục `preview/` và `server.js` chỉ dùng nội bộ khi phát triển, **không bao giờ** được đóng gói vào Extension `.zip` hay Bookmarklet (được kiểm tra tự động trong `scripts/verify.mjs`).
>
> Mặc định Preview Studio chỉ lắng nghe trên `127.0.0.1:3000` để đảm bảo an toàn khi dùng Wi-Fi/LAN công cộng. Nếu cần mở truy cập từ container hoặc máy ảo từ xa, chạy `HOST=0.0.0.0 npm run preview`.

## Quy ước CSS & Giới hạn dung lượng Bookmarklet

- Giữ `THEME_CSS` ở mức tối giản (flat academic tokens, không hiệu ứng thừa) để dành dung lượng mở rộng tính năng.
- Mọi class nội bộ dùng tiền tố `.tdy-*` trong `src/core/ums-grade-helper.js` (để tương thích Preview Studio). Khi build Bookmarklet, `scripts/build.mjs` tự động rút gọn `.tdy-*` → `.t-*` (giữ nguyên ID `#tdy-nhapdiem-overlay` và `#tdy-ums-theme`).
- Mọi SVG (kể cả logo lấy chuẩn theo `docs/icon.svg`) phải dựng bằng `document.createElementNS` (tuyệt đối không dùng `.innerHTML` hoặc `insertAdjacentHTML`).

## Giới hạn an toàn của trình đọc XLSX (`parseXlsxBuffer`)

- **Dung lượng tệp & giải nén:** Tệp `.xlsx` tối đa `15 MB` (`MAX_XLSX_BYTES`), mỗi entry XML tối đa `20 MB` (`MAX_XML_BYTES`), tổng dung lượng XML giải nén cho một lần đọc tối đa `24 MB` (`MAX_XLSX_TOTAL_XML_BYTES`). Chỉ lập chỉ mục Central Directory trước và giải nén chọn lọc các tệp cần dùng (`xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, worksheet đích, `xl/sharedStrings.xml` nếu có).
- **Kích thước bảng tính:** Tối đa `500` cột (`MAX_XLSX_COLS`), `5,000` hàng XML (`MAX_XLSX_ROWS`), và `100,000` ô XML (`MAX_XLSX_CELLS`) — tính cả hàng/ô trống, từ chối rõ ràng khi vượt ngưỡng (không cắt ngầm).
- **Toàn vẹn ZIP, CRC32 & OOXML:** Kiểm tra toàn bộ LFH/CD/Data Descriptor (bit 3 có/không chữ ký `0x08074b50`), chống chồng lấn span/vượt biên `cdOffset`, kiểm tra mã hóa tên tệp (bit 11 UTF-8 fatal / 7-bit ASCII, TLV extra field, `0x7075`, chặn `0x0001` ZIP64) trước khi giải nén; tính CRC32 gia tăng theo từng chunk (STORE & DEFLATE) và khớp với Central Directory; định tuyến worksheet đích qua `xl/workbook.xml` + `xl/_rels/workbook.xml.rels` (chặn `External` / path traversal `..` / fallback mù); từ chối ô lỗi Excel (`t="e"`, `#REF!`, `#DIV/0!`, `#VALUE!`, `#N/A`, ...) và công thức thiếu `<v>` kèm tọa độ ô; không làm tròn sớm `toFixed(2)` để đồng nhất tuyệt đối với `normScore()`.

## Quy trình phát hành bản mới

1. Chỉnh sửa mã trong `src/core/ums-grade-helper.js` (và `preview/` nếu có).
2. Cập nhật `version.json` (định dạng GMT+7: `yyyy.MM.dd.HHmm`) và ghi chú vào `CHANGELOG.md`.
3. Chạy `npm test && npm run release` — tự động đồng bộ `dist/NhapDiem_<file_tag>_Bookmarklet.js` sang `docs/`, cập nhật `docs/latest.json`, xóa bản Bookmarklet cũ trong `docs/`, và xác minh khớp byte-for-byte + Bookmarklet `< 65,536` ký tự.
4. Kiểm tra `git diff` rồi commit và phát hành bằng một trong hai cách (khi đạt Release Gate):
   - **Cách A (push tag):**
     ```bash
     git add .
     git commit -m "release: v2026.12.27.0554"
     git tag v2026.12.27.0554
     git push origin main --tags
     ```
   - **Cách B (tạo Release từ `main` trên GitHub Actions):** mở tab **Actions** → **Build & Release Extension + Bookmarklet** → **Run workflow** (giữ `publish_release = true`). Workflow sẽ tự đối chiếu `version.json`, chạy test/build/verify và đính kèm `.zip`, `_Bookmarklet.js`, cùng `SHA256SUMS.txt` vào mục **Releases**.
