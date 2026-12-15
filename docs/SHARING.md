# Chia sẻ bộ câu hỏi và thư mục

Trong Kho câu hỏi, bấm **Chia sẻ** trên card bộ hoặc **Chia sẻ thư mục** ngay trên card thư mục. Web tự tạo link khi chưa có và giữ nguyên link khi mở lại. Hộp thoại hiện link để sao chép ngay, cùng phạm vi được chia sẻ. Mặc định chưa bấm chia sẻ thì dữ liệu riêng tư.

Mở link sẽ vào giao diện chính của PRO QUIZ và hiện hộp nhận chia sẻ, chỉ có tên và số lượng bộ/câu hỏi, không liệt kê toàn bộ đề. Người nhận đăng nhập Google nếu cần; sau đăng nhập hộp nhận được mở lại. Nhận một bộ: chọn thư mục có sẵn thuộc tài khoản của mình hoặc nhập tên để tạo thư mục mới. Nhận folder: web tự tạo folder cùng tên và giữ các bộ bên trong, không cần chọn nơi lưu. Chỉ sau khi bấm **Xác nhận nạp**, dữ liệu mới được lưu và thư viện mở ra tại đúng nơi vừa nạp. Hủy/Để sau không nạp dữ liệu. Bản sao có ID mới, thuộc người nhận; sử dụng luồng chấm điểm, câu sai và chat hiện có. Retry cùng link không tạo thêm bản sao. Hộp nhận không trả source text, bằng chứng nhập tài liệu, email, bài làm hay hội thoại của chủ bộ.

Link tạo ở localhost chỉ dùng thử trên máy đang chạy server. Muốn gửi cho người khác qua Internet cần triển khai tính năng lên web và tạo link tại địa chỉ web thật.

Nếu đã từng nạp cùng link, xác nhận lại sẽ tái sử dụng bản sao cũ và đặt bộ vào thư mục vừa chọn, không sao chép thêm câu hỏi. Biên nhận cũ chưa có thư mục được cập nhật khi người dùng xác nhận lại. Retry với cùng tên thư mục hiện tại không tạo thêm thư mục; các chỉnh sửa nội dung trong bản sao được giữ nguyên. Không tự di chuyển dữ liệu đang có khi khởi động server.

Link theo nội dung hiện tại của các bộ gốc. Link thư mục ghi nhận danh sách bộ lúc bật: bộ thêm mới không tự được chia sẻ; bộ chuyển ra khỏi thư mục không còn xuất hiện. **Tạo lại link** cập nhật danh sách và vô hiệu hóa link cũ. **Tắt chia sẻ** thu hồi link. Xóa bộ/thư mục/tài khoản chủ sở hữu thu hồi link bằng khóa ngoại. Bản sao đã lưu độc lập, không bị thu hồi khi tắt link hoặc xóa bản gốc. Bản sao không tự nhận thay đổi sau này từ chủ bộ.

Giới hạn: tối đa 100 bộ trong một link thư mục, tối đa 10.000 câu mỗi lần sao chép; xem trước 25 câu/trang. Không chia sẻ draft thiếu đáp án hoặc chưa xác nhận. Không có danh sách công khai tìm kiếm các link. Không có chia sẻ chỉ định email hoặc sửa chung trong phiên bản này. Link là quyền truy cập: chỉ gửi cho người muốn chia sẻ.

API dùng lỗi `{error: message}` như ứng dụng hiện có:

- `GET /api/shares?kind=set|folder&id=ID`: trạng thái link, chỉ chủ sở hữu.
- `POST /api/shares?kind=set|folder&id=ID`: bật hoặc tạo lại token 256 bit, chỉ chủ sở hữu.
- `DELETE /api/shares?kind=set|folder&id=ID`: tắt, chỉ chủ sở hữu.
- `GET /api/shared/:token?setId=ID&page=1`: xem trước công khai, không thay đổi dữ liệu.
- `GET /api/shared/:token?summary=1`: tên bộ/thư mục, danh sách tên bộ và số câu, không có nội dung câu hỏi.
- `POST /api/shared/:token/copy`: yêu cầu đăng nhập; sao chép trong transaction và lưu receipt chống lặp. Nhận bộ đơn phải gửi `{folderId}` của thư mục thuộc người nhận hoặc `{newFolderName}`; nhận folder gửi `{}`.
- `GET /share/:token`: giao diện chính và hộp xác nhận nhận chia sẻ, cùng tab.

Migration bổ sung duy nhất bảng `library_shares` trong SQLite/PostgreSQL; không sửa hoặc chuyển bản ghi hiện có. Thu hồi không hủy thao tác sao chép đã bắt đầu trước thời điểm thu hồi. Chưa tối ưu sao chép lớn bằng câu lệnh bulk; PostgreSQL có thể cần chờ với link hàng nghìn câu. Nếu lưu thành công nhưng mất mạng, bấm lại để lấy receipt. Nếu bản sao đã bị xóa, cần link mới để lưu lại.

Kiểm thử: `node --test tests/sharing.test.js`. Dùng database và OAuth mô phỏng riêng; không gọi AI thật, không xóa dữ liệu production.
