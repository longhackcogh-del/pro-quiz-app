# Quản trị người dùng

Trong `.env` trên máy chủ, đặt `ADMIN_GOOGLE_EMAILS=longhackcogh@gmail.com`, rồi khởi động lại ứng dụng. Email phải do Google xác minh qua OAuth hiện có. Không nhận quyền từ frontend. Có thể dùng `ADMIN_GOOGLE_IDS` chứa Google subject ID để cấp quyền theo định danh ổn định. Khi cả hai biến trống, quản trị bị khóa.

Đăng nhập tài khoản được cấp quyền → Trang quản trị trong sidebar → tìm tài khoản → tích chọn tối đa 20 tài khoản → Xóa đã chọn → kiểm tra danh sách và số lượng → nhập `XÓA` → xác nhận. `/admin` cũng kiểm tra quyền ở backend. Không thể xóa tài khoản quản trị.

Xem trước không xóa dữ liệu. Xác nhận có chữ ký, gắn với phiên tài khoản quản trị, hết hạn sau 5 phút; nếu số lượng dữ liệu đã thay đổi cần xem trước lại. Xóa dữ liệu trong một transaction; options, lịch sử sai và chat được xóa theo khóa ngoại. Tác vụ nhập thông minh bị hủy; phiên đăng nhập bị thu hồi. Không thay đổi schema hoặc chuyển dữ liệu hiện có khi khởi động.

Chức năng xóa là vĩnh viễn, nên sao lưu trước khi sử dụng trên production. Đây không phải chức năng chặn đăng nhập: người bị xóa có thể đăng ký lại. Phiên đăng nhập và tác vụ hiện tại ở bộ nhớ một tiến trình; chưa hỗ trợ thu hồi phiên trên nhiều máy chủ. Log xóa thành công ghi ID quản trị và ID bị xóa trong stdout của server, chưa phải kho nhật ký bền vững. Không tự sửa PostgreSQL autovacuum hoặc chạy VACUUM FULL; PostgreSQL tự tái sử dụng phần dung lượng đã xóa.

Kiểm thử tách biệt: `node --test tests/admin.test.js`. Không dùng database production cho kiểm thử xóa.
