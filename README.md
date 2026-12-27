# TdyTools — Trợ lý Nhập điểm Tín chỉ UMS

<p align="center">
  <img src="./docs/icon.svg" alt="Logo TdyTools" width="76" />
</p>

Công cụ hỗ trợ giảng viên **cài đặt hệ số QTHT hàng loạt** và **nhập điểm từ file Excel** nhanh chóng, chính xác trên cổng đào tạo Hệ Cao đẳng — Trường Đại học Y - Dược, Đại học Huế (`https://cd.huemed-univ.edu.vn`).

- **Nhanh gọn:** Kéo thả trực tiếp file danh sách `DSSV_*.xlsx` xuất từ UMS hoặc copy-paste từ Excel / Google Sheets, nhập cùng lúc nhiều cột (KT1–KT5).
- **An toàn tuyệt đối:** Tự động chặn nếu chọn nhầm file của lớp khác (khớp dưới 80% MSSV); luôn có bảng xem trước đối chiếu điểm cũ → điểm mới trước khi lưu.
- **Riêng tư 100%:** Toàn bộ thao tác xử lý ngay trên trình duyệt của bạn, không gửi điểm sinh viên ra bên ngoài. Xem thêm [Chính sách quyền riêng tư](./docs/privacy-policy.html).

---

## Cách cài đặt (chọn 1 trong 2 cách)

### Cách 1: Cài Tiện ích trình duyệt (Khuyên dùng — Chrome, Edge, Cốc Cốc)
1. Tải tệp `TdyTools-UMS-Grade-Helper-v2026.12.27.0554.zip` tại [mục GitHub Releases (phiên bản mới nhất)](https://github.com/rinaheart/tdytools-ums-grade-helper/releases/latest) về máy tính rồi **giải nén** thành một thư mục.
2. Mở trình duyệt Chrome (hoặc Edge / Cốc Cốc), gõ `chrome://extensions` lên thanh địa chỉ rồi nhấn **Enter**.
3. Bật công tắc **Chế độ dành cho nhà phát triển (Developer mode)** ở góc trên bên phải.
4. Bấm nút **Tải tiện ích đã giải nén (Load unpacked)** → chọn thư mục vừa giải nén.
5. Bấm biểu tượng mảnh ghép (Extensions) ở góc trên bên phải trình duyệt và bấm **ghim (Pin)** biểu tượng **`d>` màu xanh** để dùng nhanh mọi lúc.

### Cách 2: Dùng Dấu trang nhanh — Bookmarklet (Không cần cài tiện ích)
Phù hợp khi dùng máy tính dùng chung hoặc máy không cài được tiện ích:
1. Mở tệp [`NhapDiem_v2026.12.27.0554_Bookmarklet.js`](./docs/NhapDiem_v2026.12.27.0554_Bookmarklet.js) (hoặc tải từ [GitHub Releases](https://github.com/rinaheart/tdytools-ums-grade-helper/releases/latest)).
2. Nhấn **`Ctrl + A`** rồi **`Ctrl + C`** để sao chép toàn bộ nội dung bên trong.
3. Trên thanh Dấu trang của trình duyệt (nếu chưa thấy thanh này, nhấn **`Ctrl + Shift + B`** để hiện), bấm chuột phải vào khoảng trống chọn **Thêm trang... (Add page...)**.
4. Đặt tên là **`Nhập điểm UMS`**, dán đoạn vừa sao chép vào ô **URL**, rồi bấm **Lưu (Save)**.

---

## Hướng dẫn sử dụng

Trước khi dùng, hãy đăng nhập bình thường vào cổng giảng viên `https://cd.huemed-univ.edu.vn/giangvien/`. Khi cần dùng ở trang nào, chỉ cần bấm vào biểu tượng **`d>`** (hoặc dấu trang **`Nhập điểm UMS`**).

### 1. Cài đặt & đồng bộ hệ số QTHT hàng loạt
Dùng tại mục **Kế hoạch giảng dạy** trên UMS:

![Giao diện cài đặt và đồng bộ hệ số QTHT hàng loạt](./docs/previews/01_cai_he_so_qtht.png)

1. Mở trang **Kế hoạch giảng dạy**, chọn đúng học kỳ rồi bấm mở **TdyTools**.
2. Giữ nguyên chế độ mặc định **Chỉ cài lớp chưa có hệ số (khuyến nghị)** để bảo vệ các lớp đã có điểm.
3. Với mỗi môn học, bấm nhanh tổ hợp hệ số có sẵn (`1,2`, `1,1,2`, `1,1,1,2`, `1,2,2`) hoặc gõ trực tiếp (chỉ gồm hệ số `1` hoặc `2`). Bạn cũng có thể bấm **Copy Zalo / Copy Excel** để gửi thống nhất trong Bộ môn, rồi dùng **Dán quy định chung** để áp dụng tự động.
4. Tích ô **Xác nhận thay đổi hệ số điểm QTHT** ở góc dưới bên trái rồi bấm **Áp dụng hệ số**.

---

### 2. Nhập điểm từ file Excel hoặc Copy-Paste (Bước 1)
Dùng tại trang **Nhập điểm QTHT** của một lớp học phần:

![Giao diện chọn tệp Excel hoặc dán điểm từ bảng tính](./docs/previews/02_nhap_diem_tai_excel.png)

1. Mở trang **Nhập điểm QTHT** của lớp cần nhập, sau đó bấm mở **TdyTools**.
2. **Cách nhanh nhất (Khuyên dùng):** Kéo thả trực tiếp tệp `DSSV_*.xlsx` (file Excel xuất từ UMS đã điền điểm) vào khung bên trái, hoặc bấm **Chọn tệp .xlsx từ máy**.
3. **Hoặc dán bảng tính:** Bôi đen vùng dữ liệu điểm trong Excel / Google Sheets (nên bôi kèm dòng tiêu đề có `Mã sinh viên` và `Điểm KT1`, `Điểm KT2`...), nhấn `Ctrl + C` rồi dán (`Ctrl + V`) vào ô bên phải.
4. Bấm **Phân tích & Xem trước →** để chuyển sang bước kiểm tra.

---

### 3. Đối chiếu bảng xem trước & Lưu lên UMS (Bước 2)
Công cụ tự động ghép đúng từng sinh viên theo **MSSV** và hiển thị bảng đối chiếu trước khi ghi lên hệ thống:

![Bảng xem trước đối chiếu MSSV và điểm cũ sang điểm mới](./docs/previews/03_xem_truoc_doi_chieu.png)

1. Kiểm tra mục **Ghép cột điểm** phía trên (công cụ tự nhận diện cột `MSSV`, `KT1`, `KT2`, `KT3`...; bạn có thể đổi lại nếu cần).
2. Nếu chỉ muốn điền vào các ô chưa có điểm và giữ nguyên điểm đã nhập trước đó, hãy tích chọn **Chỉ điền ô trống**.
3. Dùng các nút lọc nhanh **Tất cả / Chỉ ô thay đổi / Cần chú ý** để rà soát:
   - **Màu xanh:** Ô điền điểm mới.
   - **Màu vàng (`điểm cũ → điểm mới`):** Ô sẽ ghi đè lên điểm hiện có.
   - **Màu xám:** Điểm giống hệt trên UMS, không thay đổi.
4. Khi mọi số liệu đã chính xác, bấm **Lưu ... lên UMS** và chờ công cụ tự động lưu từng cột đến khi hoàn tất.

---

### 4. Xem nhanh tiến độ nhập điểm của lớp
Dùng tại trang **Xem điểm QTHT** của một lớp học phần:

![Bảng thống kê tiến độ nhập điểm theo từng cột KT1 đến KT5](./docs/previews/04_thong_ke_tien_do.png)

1. Mở trang **Xem điểm QTHT** rồi bấm mở **TdyTools**.
2. Xem ngay sĩ số lớp, số cột kiểm tra đã mở hệ số và tỷ lệ sinh viên đã có điểm (`> 0`) ở từng cột `KT1`–`KT5`.
3. Bấm **Mở trang Nhập điểm →** hoặc **Cài đặt hệ số QTHT** nếu cần chuyển nhanh sang thao tác tiếp.

---

## Một số lưu ý nhanh

- **An toàn khi chọn nhầm lớp:** Nếu tệp Excel bạn chọn không khớp ít nhất 80% mã sinh viên của lớp đang mở, công cụ sẽ tự động dừng và cảnh báo ngay để tránh nhập nhầm lớp.
- **Lưu ý về điểm `0.0`:** Hệ thống UMS mặc định hiển thị `0.0` cho cả ô chưa nhập điểm. Khi nhập điểm từ Excel, các ô trống trong Excel sẽ được bỏ qua; chỉ những ô bạn chủ động ghi số mới được cập nhật.
- **Phiên đăng nhập UMS:** Nếu để trang UMS quá lâu không thao tác, bạn chỉ cần tải lại trang và đăng nhập lại UMS trước khi chạy công cụ.

---

## Báo lỗi & Góp ý

Trong quá trình sử dụng, nếu bạn gặp lỗi hiển thị, không lưu được điểm hoặc muốn đề xuất thêm tính năng cho giảng viên, hãy phản hồi qua một trong hai kênh sau:

1. **Gửi trực tiếp trên trang dự án (GitHub Issues):** [Báo lỗi hoặc góp ý tại đây](https://github.com/rinaheart/tdytools-ums-grade-helper/issues)
2. **Liên hệ trực tiếp tác giả:** Nhắn cho **@TdyPhan** qua Zalo/email nội bộ Trường kèm giúp 3 thông tin ngắn:
   - Bạn đang thao tác ở màn hình nào trên UMS (*Kế hoạch giảng dạy*, *Nhập điểm*, hay *Xem điểm*).
   - Ảnh chụp màn hình vị trí lỗi (nhớ che danh sách sinh viên nếu cần).
   - Trình duyệt máy tính bạn đang dùng (Chrome, Edge hay Cốc Cốc).
