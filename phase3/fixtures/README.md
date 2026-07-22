# fixtures/ — tập ảnh captcha có nhãn để benchmark

`bench.ts` đo **độ chính xác toàn-chuỗi** của solver trên tập ảnh THẬT đã lưu ở Phase 1
(kèm nhãn do người gõ). Đây là chỗ **duy nhất** test offline mà không đụng server thật.

## Cách tạo tập nhãn

1. Chép các ảnh captcha đã thu ở Phase 1 vào thư mục này, đặt tên `cap001.png`, `cap002.png`, ...
   (Phase 1 lưu `phase1/captcha.png` / `phase1/captcha-current.png` mỗi lần chạy — gom lại đây.)
2. Tạo `labels.json` ánh xạ **tên file → mã người đọc đúng**:
   ```bash
   cp labels.example.json labels.json   # rồi sửa cho khớp ảnh thật
   ```
   Nhãn được `normalize()` (in HOA, chỉ A-Z0-9) trước khi so, nên gõ hoa/thường đều được.
3. Chạy: `SOLVER=ddddocr npm run bench` (hoặc `SOLVER=claude` / `SOLVER=hybrid`).

## Lưu ý

- `*.png` và `labels.json` **không commit** (xem `.gitignore`) — là dữ liệu cục bộ.
- Chỉ dùng ảnh **thu hợp lệ ở Phase 1**; không tự chế/không lấy từ nguồn khác.
- Càng nhiều ảnh, con số accuracy càng đáng tin (đừng kết luận từ 2-3 ảnh).
