# TdyTools - UMS Grade Helper (Trợ lý Nhập điểm Tín chỉ)

<p align="center">
  <img src="./docs/icon.svg" alt="TdyTools Logo" width="84" />
</p>

Công cụ hỗ trợ không chính thức (unofficial) giúp giảng viên nhập điểm quá trình học tập từ tệp Excel (`.xlsx`) và cấu hình hệ số QTHT hàng loạt trên cổng `https://cd.huemed-univ.edu.vn`.

Dự án áp dụng kiến trúc **1 lõi dùng chung — 2 đầu ra**:
- **Chrome Extension (Manifest V3):** Chạy trên Chrome, Microsoft Edge, Cốc Cốc; chỉ kích hoạt khi bấm biểu tượng trên thanh công cụ (`activeTab` + `scripting`), tự động cập nhật qua Chrome Web Store.
- **Bookmarklet (1 dòng ASCII):** Bản dự phòng gọn nhẹ cho các máy không cài được Extension.

## Tính năng chính
- **Nhập điểm từ `.xlsx` & Copy-Paste:** Kéo thả trực tiếp tệp `DSSV_*.xlsx` xuất từ UMS, tự nhận diện tiêu đề cột tiếng Việt, hỗ trợ nhập 1 cột hoặc đa cột (KT1–KT5) tuần tự theo phiên ASP.NET.
- **An toàn dữ liệu:** Chặn cứng nhập nhầm lớp nếu khớp MSSV `< 80%`, bảng xem trước đối chiếu `MSSV (File)` cạnh `MSSV (UMS)`, tùy chọn *"Chỉ điền ô trống"* nhận diện chính xác ô `0.0`, làm sạch sai số dấu phẩy động IEEE-754 từ Excel, và báo rõ các cột KT đang tắt trên UMS.
- **Cấu hình & Đồng bộ hệ số (CourseList):** Tự động hiển thị Học kỳ / Năm học, gom lớp theo Mã môn học, áp dụng hệ số `1–2`, mặc định bảo vệ lớp đã có điểm.
- **100% Cục bộ & Minh bạch:** Không thu thập dữ liệu, không gọi máy chủ bên thứ ba. Xem [Chính sách Quyền riêng tư](./docs/privacy-policy.html).

## Cấu trúc thư mục
```text
tdytools-ums-grade-helper/
├── version.json                         # Nguồn chân lý duy nhất cho phiên bản (GMT+7)
├── src/
│   ├── core/ums-grade-helper.js         # Lõi nghiệp vụ dùng chung
│   └── adapters/extension/              # Manifest V3, background.js, bộ icon PNG/SVG
├── scripts/
│   ├── build.mjs                        # Build đồng thời Extension (.zip) + Bookmarklet (.js)
│   └── verify.mjs                       # Kiểm thử tĩnh, hồi quy & rà soát rò rỉ dữ liệu
├── docs/                                # GitHub Pages (privacy-policy.html, index.html, latest.json)
├── preview/                             # UI/UX Preview Studio cục bộ (dev-only, không đóng gói release)
├── store-assets/                        # Bộ văn bản nộp duyệt Chrome Web Store
└── .github/workflows/release.yml        # Tự động build & tạo GitHub Release khi push tag v*
```

## Xem trước & chỉnh sửa UI/UX cục bộ (Dev Preview)
```bash
npm install
npm run preview   # Mở TdyTools Studio tại http://localhost:3000 để xem trước trực quan cả 4 màn hình UMS
```
> Thư mục `preview/` và `server.js` chỉ phục vụ phát triển & kiểm thử giao diện, **không bao giờ** được đóng gói vào file `.zip` Extension hay Bookmarklet khi chạy `npm run release` (được xác minh tự động trong `scripts/verify.mjs`).

## Lệnh build & kiểm thử
```bash
npm install
npm run release   # Chạy build.mjs -> sinh dist/*.zip & dist/*_Bookmarklet.js -> chạy verify.mjs
```

## Quy trình phát hành bản mới
1. Sửa mã trong `src/core/ums-grade-helper.js`.
2. Cập nhật `version.json` và `CHANGELOG.md`.
3. Chạy `npm run release` để xác minh 100% kiểm thử đạt.
4. Commit & đẩy tag phiên bản mới:
   ```bash
   git add .
   git commit -m "release: v2026.12.22 - 14:45"
   git tag v2026.12.22-1445
   git push origin main --tags
   ```
5. GitHub Actions sẽ tự động tạo Release kèm sẵn file `.zip` để tải lên Chrome Web Store Developer Dashboard và file Bookmarklet dự phòng.
