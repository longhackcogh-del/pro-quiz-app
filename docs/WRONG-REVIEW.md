# Lịch sử và ôn câu sai theo bộ/thư mục

Lịch sử câu sai có hai bộ lọc: thư mục và bộ câu hỏi. Chọn thư mục sẽ chỉ liệt kê các bộ bên trong; có mục Ngoài thư mục và Câu chưa xếp bộ. Danh sách phân nhóm theo bộ, trong mỗi nhóm giữ nguyên từng lượt làm bài. Số câu cần ôn được đếm theo ID duy nhất; số lần sai giữ đủ lịch sử. Xuất TXT và Ôn các câu sai áp dụng cùng bộ lọc.

Màn kết quả có ba thao tác:

- Ôn lại câu vẫn sai: chỉ lấy câu sai của lượt vừa hoàn thành, không lẫn lượt khác. Nút bị khóa khi lượt đó đúng hết.
- Ôn lại lượt vừa làm: lặp lại toàn bộ câu của lượt đó, kể cả khi đã đúng hết.
- Làm lại tất cả câu: lấy mọi câu đã xác nhận thuộc bộ/thư mục đã chọn ban đầu, kể cả câu chưa từng sai. Không mở rộng sang thư mục khác khi ôn tiếp nhiều vòng.

Phạm vi được giữ theo ID lượt và tài khoản trong sessionStorage, nên tải lại cùng tab vẫn giữ được phạm vi. Nếu xóa dữ liệu trình duyệt hoặc đổi thiết bị, phạm vi được suy ra từ các bộ có trong lượt đang mở. Khi trình duyệt chặn sessionStorage, phạm vi vẫn giữ trong bộ nhớ khi ôn tiếp, nhưng sẽ mất sau khi tải lại. Lịch sử thuộc thư mục hiện tại của bộ; di chuyển bộ sẽ làm lịch sử theo bộ đó đến thư mục mới.

Nút **Xóa toàn bộ lịch sử câu sai** reset lịch sử của tài khoản trong tất cả thư mục/bộ, có hộp xác nhận; không phụ thuộc bộ lọc. `DELETE /api/wrong-answers` yêu cầu `{confirm:true}`. Lịch sử đã hoàn thành được xóa trong transaction. Bảng bổ sung `wrong_history_resets` đánh dấu các câu đã trả lời trong bài dở để lỗi cũ không tự xuất hiện lại khi nộp bài; marker được gỡ khi trả lời mới hoặc hoàn thành bài, và tự xóa theo khóa ngoại. Giữ nguyên câu hỏi, điểm, answers và hội thoại. Câu sai mới sau reset được ghi nhận bình thường.

Kiểm thử: `node --test tests/wrong-reset.test.js tests/wrong-review.test.js tests/wrong-review-browser.test.js` trên database tạm và OAuth thử nghiệm. Kiểm tra quyền tài khoản, CSRF, hủy xác nhận, rollback, không tái xuất hiện lỗi cũ, không mất điểm và ghi nhận lỗi mới.
