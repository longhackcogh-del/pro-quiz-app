# Tự động đề xuất và xác nhận hàng loạt

## Cách sử dụng trên localhost

1. Chọn nơi lưu và tải file trong **Nhập tài liệu thông minh**. Luồng xử lý nền hiện có tiếp tục đọc nguồn, định tuyến và giải các câu cần AI trên toàn bộ tài liệu.
2. Kết quả hợp lệ được điền vào ô đáp án và tích **Chọn xác nhận đáp án này**. Đây mới là lựa chọn chờ xác nhận: `confirmed=false`, chưa ghi câu hỏi vào thư viện.
3. Có thể sửa, bỏ chọn hoặc nhấn **AI đề xuất đáp án**. Nút này dùng lại kết quả hợp lệ, không gọi lại AI cho câu đã có đáp án hoặc câu người dùng đang chỉnh sửa; khi còn phần lỗi có thể xử lý lại, chỉ gửi các ID chưa hoàn tất.
4. Nhấn **Xác nhận tất cả**. Hộp thoại ghi rõ số câu được xác nhận trên tất cả các trang. Có thể xác nhận riêng bằng nút tại từng câu. Câu thiếu nội dung/phương án/dữ kiện, chưa có đáp án, tự luận hoặc mâu thuẫn chưa giải quyết không được xác nhận hàng loạt.
5. Nhấn **Lưu bộ câu hỏi** hoặc **Lưu và luyện ngay**. Chỉ câu đã xác nhận và đủ điều kiện được lưu vào bộ đích. Câu còn lại giữ trong bản kiểm tra. Chỉ mở luyện tập sau khi lưu thành công; nếu mở luyện tập lỗi, có thể thử mở lại bằng ID đã lưu mà không nhập lại câu hỏi.

Tải lại tài liệu thành tác vụ mới để kiểm tra bản cập nhật; tác vụ trong bộ nhớ không tự phục hồi sau khi server khởi động lại.

## Những thay đổi chính

- Tách `selectedForConfirmation` khỏi `confirmed`. Việc tự điền và tích checkbox không đồng nghĩa người dùng đã kiểm tra hay xác nhận.
- Xác nhận tất cả dùng toàn bộ `state.pending`, không phụ thuộc 25 card đang hiển thị hoặc bộ lọc hiện tại. Bỏ chọn được giữ qua chuyển trang và xử lý lại.
- Khi xử lý lại, giữ nội dung sửa tay, đáp án người dùng chọn, trạng thái xác nhận và kết quả hợp lệ đã có. Phía server chỉ xử lý ID chưa giải quyết, dùng lại planner, queue, giới hạn provider, timeout và AbortSignal.
- Lỗi cấu trúc/validator được chia lô nhỏ hơn khi người dùng yêu cầu xử lý lại: 20 → 10 → 5 → 2 → 1. Lỗi API tạm thời tiếp tục dùng retry/backoff tối đa hai lần hiện có. Không tạo vòng lặp giải vô hạn; lỗi xác thực/cấu hình không tự retry.
- Phân biệt thiếu ngữ cảnh, thiếu dữ kiện, API, validator, JSON/schema, AI chưa xác định và bằng chứng mâu thuẫn. Phân loại thiếu ngữ cảnh/dữ kiện từ lời cảnh báo của mô hình là hỗ trợ hiển thị, không chứng minh đầy đủ ngữ nghĩa tài liệu.
- Giữ lý do AI kể cả khi chưa đưa ra đáp án. Không đoán đáp án để tăng tỷ lệ hoàn tất.

## Lưu an toàn và dữ liệu

Giữ API `/api/questions/import` và cơ chế lưu cũ. Client smart gửi thêm `requestId`, giữ nguyên snapshot khi chưa nhận được phản hồi. Trong cùng transaction, server đặt biên nhận theo `(owner_id, request_id)`, lưu câu/bộ và ghi ID kết quả. Request đồng thời hoặc thử lại cùng mã/nội dung trả kết quả đã lưu. Cùng mã nhưng đổi nội dung trả 409, không ghi thêm.

Schema có hai bổ sung không xóa dữ liệu:

- Bảng `import_receipts`: mã lần lưu, hash nội dung, ID câu/bộ đã lưu; không sao chép toàn bộ tài liệu vào biên nhận.
- Cột nullable `questions.import_provenance`: nguồn đề xuất tại thời điểm nhập (`source`, `ai`, `manual`), xác nhận người dùng, tên file, ID bản nháp, chỉ số đáp án nguồn/AI, ngữ cảnh và vị trí/loại bằng chứng. `source_text` và giải thích AI hiện có được giữ nguyên. Tối đa 20 mục bằng chứng tóm tắt được lưu cho mỗi câu; toàn bộ bằng chứng vẫn có trong tác vụ tạm thời.

SQLite và PostgreSQL cùng có migration bổ sung. Nhập đề thông thường không gửi mã lưu vẫn giữ hành vi cũ. Biên nhận bền vững qua restart, nhưng caller phải dùng lại cùng mã và snapshot. Frontend lưu snapshot chờ phản hồi trong bộ nhớ và sessionStorage nếu dung lượng trình duyệt cho phép; không cam kết khôi phục bản sửa tay chưa lưu sau khi đóng tab hoặc khi sessionStorage không khả dụng. Đây không phải cơ chế tự loại bỏ mọi câu trùng nội dung giữa những lần nhập riêng biệt.

API metadata vẫn là dữ liệu bản nháp do client gửi, không phải chứng thư độc lập về độ đúng đáp án. API luyện tập tiếp tục che đáp án trước khi trả lời và không trả metadata chứa đáp án trong payload luyện tập chưa được phép xem.

## Kiểm chứng

**142/142 kiểm thử đạt**, fail 0, skip 0, khoảng 33,54 giây trong lần chạy đầy đủ cuối. Có kiểm thử PostgreSQL thật với tài khoản kiểm thử riêng; AI sử dụng mock hoặc replay phản hồi đã ghi từ giai đoạn trước. **0 request AI thật mới**, chưa benchmark chất lượng/độ trễ model thực tế trong lượt này.

| Số câu | Không có đáp án nguồn | Toàn bộ có đáp án nguồn sạch | Một nửa có đáp án nguồn |
| ---: | ---: | ---: | ---: |
| 300 | 15 request mock | 0 | 8 |
| 501 | 26 request mock | 0 | 13 |
| 1.000 | 50 request mock | 0 | 25 |

Các bài bổ sung kiểm tra:

- Tự điền trên tất cả các trang nhưng chưa xác nhận; xác nhận hàng loạt và xác nhận riêng.
- Đọc hiểu truyền passage qua preamble/context; giữ nguyên công thức, C++ và Python. Các bộ DOCX/PDF/TXT đa dạng tiếp tục chạy hồi quy.
- Lỗi JSON ở một lô và validator ở một câu: chỉ 21 ID chưa hợp lệ được gọi lại, tối đa 10 câu/lô; kết quả thành công còn nguyên.
- Bảo toàn chỉnh sửa tay và trạng thái bỏ chọn sau khi hủy rồi xử lý lại.
- Trình duyệt upload 1.000 câu: sửa câu ở trang 2, bỏ chọn một câu, xác nhận 999 câu kể cả trang cuối chưa mở; giữ lại câu không chọn.
- Mô phỏng server commit thành công nhưng client mất phản hồi: thử lại không tăng số câu hay tạo bộ trùng; sau đó mở lượt luyện 999 câu thành công.
- SQLite/PostgreSQL nhận hai request nhập đồng thời cùng mã: cùng ID kết quả; nội dung khác cùng mã bị từ chối; nguồn gốc lưu được đọc lại từ database.
- Nhập đề cũ, phân quyền tài khoản, upload an toàn, hủy, giới hạn tài nguyên, chấm điểm, giao diện mobile và các chức năng cũ đều có hồi quy.

### Bằng chứng chạy thực tế

- [Log toàn bộ kiểm thử](../../artifacts/quiz-ai-bulk/tests.txt).
- [Desktop: xác nhận 999/1.000 câu và giữ sửa tay](../../artifacts/quiz-ai-phase4/bulk-confirm-desktop.png).
- [Mobile: xác nhận qua nhiều trang](../../artifacts/quiz-ai-phase4/bulk-confirm-mobile.png).
- [Mobile: đã lưu và mở luyện tập](../../artifacts/quiz-ai-phase4/bulk-practice-mobile.png).
- [Ví dụ một câu tự điền đáp án B từ phản hồi replay](../../artifacts/quiz-ai-phase4/translation-after-fix-desktop.png).

Ảnh chụp từ ứng dụng Express và trình duyệt thật trên localhost, dùng Google/AI mock và database kiểm thử tách riêng. Không phải ảnh thiết kế; cũng không chứng minh provider thật vừa giải thành công.

## File trong lượt này

Mới: `server/quiz-ai/review-state.js`, `server/quiz-ai/import-provenance.js`, `tests/quiz-ai-bulk.test.js`, báo cáo này.

Cập nhật: `public/smart-import.js`, ba điểm phân nhánh smart trong `public/reference-app.js`; `server/quiz-ai/{import-tasks,import-routes,large-document}.js`; tuyến nhập trong `server/app.js`; `server/database-sqlite.js`, `server/schema-postgres.sql`; `tests/{smart-import,smart-import-browser,quiz-ai-translation,postgres-flow}.test.js`; `package.json`, `server/quiz-ai/README.md`.

Các file đã thay đổi từ các nhiệm vụ trước vẫn được giữ nguyên ngoài phạm vi nêu trên. Không commit, push hoặc deploy.

## Giới hạn

Đáp án mô hình là đề xuất, có thể sai; validator chỉ phát hiện một số mâu thuẫn/cấu trúc/biến đổi nội dung. Không đảm bảo giải được mọi môn hoặc tài liệu, không OCR ảnh/PDF scan. Tác vụ và hàng đợi còn nằm trong bộ nhớ tiến trình, có thời hạn; kết quả chưa lưu có thể mất khi restart. Giới hạn request/token/thời gian có thể khiến một phần tài liệu cần thử lại hoặc sửa thủ công. Không chạy benchmark API thật trong lượt này.
