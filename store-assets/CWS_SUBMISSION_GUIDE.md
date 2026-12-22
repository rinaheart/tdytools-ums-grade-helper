# Hướng dẫn nộp duyệt Chrome Web Store (CWS)

Tài liệu này chứa sẵn toàn bộ nội dung chuẩn để bạn dán vào 3 tab của **Chrome Web Store Developer Dashboard** cho tiện ích **TdyTools - UMS Grade Helper (Trợ lý Nhập điểm Tín chỉ)**.

## 1. Chuẩn bị trước khi nộp
- Đăng ký tài khoản **Chrome Web Store Developer** bằng Gmail dev mới (phí 1 lần $5 USD, bật 2FA).
- Ở tab **Account**: khai báo **Non-Trader** (công cụ miễn phí nội bộ, không kinh doanh) và xác minh email liên hệ.
- Bật **GitHub Pages** cho repo (Settings -> Pages -> Source: Deploy from a branch -> Branch: `main`, Folder: `/docs`) để có đường dẫn HTTPS:
  - `https://<github-username>.github.io/tdytools-ums-grade-helper/privacy-policy.html`
- Tải lên file ZIP tạo tự động: `dist/TdyTools-UMS-Grade-Helper-v2026.12.22_16.00.zip`.

## 2. Tab Store Listing
- **Title (tự lấy từ manifest.json):** `TdyTools - UMS Grade Helper (Trợ lý Nhập điểm Tín chỉ)`
- **Summary (tối đa 132 ký tự):**
  `Công cụ hỗ trợ không chính thức giúp giảng viên nhập điểm từ Excel (.xlsx) và cấu hình hệ số QTHT trên cổng UMS.`
- **Category:** `Productivity` (hoặc `Workflow & Planning`)
- **Language:** `Vietnamese`
- **Detailed Description (copy dán trực tiếp):**

```text
TdyTools - UMS Grade Helper (Trợ lý Nhập điểm Tín chỉ) là công cụ hỗ trợ không chính thức (unofficial tool) do giảng viên phát triển nhằm giảm thao tác thủ công khi nhập điểm quá trình học tập và cấu hình hệ số trên cổng đào tạo cd.huemed-univ.edu.vn.

TÍNH NĂNG CHÍNH:
- Kéo thả trực tiếp tệp Excel (.xlsx) xuất từ UMS hoặc dán từ bảng tính để nhập 1 cột hoặc nhiều cột điểm (KT1–KT5) cùng lúc.
- Xem trước trực quan bảng đối chiếu MSSV (File) cạnh MSSV (UMS) trước khi lưu.
- Chặn cứng nhập nhầm lớp khi tỷ lệ khớp MSSV dưới 80%.
- Tùy chọn "Chỉ điền ô trống" bảo vệ điểm đã nhập, tự động làm sạch sai số dấu phẩy động Excel (IEEE-754) và thông báo các cột KT chưa mở.
- Cấu hình và đồng bộ hệ số QTHT hàng loạt theo mã môn học ngay trên trang Kế hoạch giảng dạy, mặc định bảo vệ lớp đã có điểm.

QUYỀN RIÊNG TƯ & AN TOÀN:
- Chỉ chạy khi người dùng chủ động bấm vào biểu tượng tiện ích trên thanh công cụ tại trang cd.huemed-univ.edu.vn.
- Xử lý 100% cục bộ trong trình duyệt, không thu thập dữ liệu, không gửi dữ liệu sinh viên hay điểm số ra máy chủ bên ngoài.

LƯU Ý: Đây là tiện ích cộng đồng không chính thức, không liên kết trực tiếp với đơn vị vận hành cổng đào tạo.
```

- **Screenshots (tối thiểu 1 ảnh 1280x800 hoặc 640x400):** Chụp 2 màn hình trên tài khoản demo (1 ảnh màn hình cấu hình hệ số CourseList, 1 ảnh bảng xem trước nhập điểm từ file Excel demo).

## 3. Tab Privacy Practices
- **Single Purpose Description:**
  `Assist lecturers in importing coursework grades from local Excel (.xlsx) files and configuring grade weights on the UMS portal (cd.huemed-univ.edu.vn).`
- **Permission Justifications:**
  - **`activeTab`:** `Required to temporarily access the active tab only when the user explicitly clicks the extension icon on cd.huemed-univ.edu.vn, ensuring zero background access to other websites.`
  - **`scripting`:** `Required to inject the local grade-entry helper modal (content.js) into the active cd.huemed-univ.edu.vn tab when the user clicks the extension icon. All code is packaged locally; no remote code is loaded.`
- **Remote Code:** Chọn **No, I am not using Remote code**.
- **Data Usage:** Chọn **I do not collect any user data** và tick xác nhận 3 cam kết Limited Use.
- **Privacy Policy URL:** Dán đường dẫn HTTPS GitHub Pages `https://<github-username>.github.io/tdytools-ums-grade-helper/privacy-policy.html`.
- **Reviewer Note (nếu có ô ghi chú kiểm thử):**
  `This extension is an internal unofficial productivity helper for lecturers who already have valid login sessions on https://cd.huemed-univ.edu.vn. It does not bypass authentication and only activates when the toolbar icon is clicked. All Excel parsing and grade preview logic runs 100% locally in the browser.`

## 4. Tab Distribution
- **Visibility:** Chọn **Unlisted** (không hiện khi tìm kiếm, chỉ ai có link trực tiếp mới cài được).
- **Geographic distribution:** Chọn **Vietnam** (hoặc **All regions** nếu giảng viên đi công tác nước ngoài cần cài).
- **Khi bấm Submit for Review:** Bỏ tick *Publish automatically* (**Defer publish**) để duyệt xong trước rồi bạn chủ động bấm phát hành.
