# QuizAI Engine — giai đoạn 4, tích hợp localhost

Nhánh `feature/quiz-ai-engine`. Bổ sung “Nhập tài liệu thông minh” trong màn Nhập tài liệu; không thay thế nhập đề thông thường, không có mục AI mới ở sidebar, không sửa database. Chưa commit/push/deploy.

## Cách chạy và thử

Trong thư mục dự án:

```sh
npm start
```

Mở **http://localhost:3000**, tải lại trang nếu đang mở bản cũ. Đăng nhập Google theo cấu hình hiện có. Local cần `GOOGLE_REDIRECT_URI=http://localhost:3000/auth/google/callback` và URI đó được đăng ký trong OAuth client. Không đưa khóa vào frontend. Không cần nhập prompt/model/tham số trong giao diện.

1. Chọn **Nhập tài liệu** → chọn tạo bộ mới hoặc thêm vào bộ đang có; chọn thư mục như trước.
2. Nhấn **Tiếp tục → Chọn tài liệu** → **Nhập tài liệu thông minh**.
3. Chọn Word (.docx), PDF có text hoặc TXT, tối đa 10 MB → **Xử lý tài liệu**.
4. Theo dõi tên file, tiến độ và số câu. Có thể **Hủy xử lý**. Đóng tab không tự hủy tác vụ; nút Hủy mới gửi yêu cầu hủy.
5. Khi xong, bản kiểm tra mở trong khung cũ, 25 câu/trang. Xem đáp án nguồn/AI riêng, bằng chứng, cảnh báo và dữ liệu gốc. Sửa nội dung/lựa chọn, chọn đáp án rồi tích xác nhận. AI không được tự chọn/xác nhận.
6. Có thể lọc thiếu dữ kiện/mâu thuẫn/chưa xác nhận. Nút **Xác nhận câu có đáp án nguồn rõ ràng** yêu cầu xác nhận chủ động, áp dụng trên mọi trang; không áp dụng cho câu chỉ có gợi ý định dạng/AI, câu mâu thuẫn, thiếu lựa chọn hoặc đã sửa.
7. Nhấn **Lưu các câu đã xác nhận** → đồng ý trong hộp thoại. Dùng `/api/questions/import` hiện có; câu chưa hoàn tất ở lại bản kiểm tra, không bị bỏ âm thầm. Sau khi tạo bộ mới lần đầu, lần lưu tiếp theo bổ sung vào chính bộ đó.
8. Nếu một phần xử lý lỗi, vẫn xem kết quả; **Xử lý lại phần lỗi** chỉ chạy lô lỗi/cancelled, giữ lô thành công. Bản sửa chưa lưu có thể bị thay bằng kết quả phục hồi; giao diện yêu cầu đồng ý nếu có sửa/xác nhận.
9. **Xóa phiên tài liệu** giải phóng snapshot tạm, không xóa câu đã lưu trong thư viện.

File mẫu thật: [answers-formatting.docx](../../tests/fixtures/quiz-ai/answers-formatting.docx), có in đậm, gạch chân, màu, style kế thừa, bảng và các chương trùng số câu. File này có cả câu cần AI; khi bạn chủ động thử trên app cấu hình thật, phần đó sử dụng provider thật. Các kiểm thử tự động không dùng khóa/API thật.

## Kiến trúc

```text
UI nhập đề hiện có + smart-import.js
  → POST upload, nhận HTTP 202 + task ID ngay
  → task store riêng từng tài khoản trong RAM
  → processAdvancedDocument → createSmartDocumentProcessor dùng chung
  → Answer Extraction / Routing → Planner / Queue / Tracker / Merger cũ
  → polling tiến độ → DTO kiểm tra an toàn → 25 câu/trang
  → xác nhận chủ động → API questions/import hiện có
```

Backend dùng một processor cho mọi tác vụ của service, cùng quota/concurrency. Work guard AI giữ slot cho tới khi công việc nền kết thúc dù HTTP đã trả; upload guard giữ slot tới khi reader process thực sự dừng, giới hạn một lần đọc file. Không giữ HTTP response mở để chờ AI. Không lưu file lên ổ đĩa, thả buffer upload sau khi đọc. Chỉ gửi các đoạn text cần thiết và context liên quan cho provider, không gửi file nhị phân/toàn bộ layout XML.

## Endpoint mới

Tất cả yêu cầu đăng nhập, kiểm tra `X-Quiz-Account` hiện có, ownership ở từng task, cache no-store và bảo vệ nguồn ghi của app.

| Method | URL | Chức năng |
| --- | --- | --- |
| POST | `/api/imports/smart` | Multipart field `file`, trả 202 và mã tác vụ |
| GET | `/api/imports/smart` | Các tác vụ của chính tài khoản, mã phiên server |
| GET | `/api/imports/smart/:id` | Trạng thái/tiến độ |
| GET | `/api/imports/smart/:id/result` | DTO câu hỏi để kiểm tra, giữ mọi câu kể cả thiếu/lỗi |
| POST | `/api/imports/smart/:id/cancel` | Hủy |
| POST | `/api/imports/smart/:id/retry` | Phục hồi lô thất bại/cancelled, trả 202 |
| DELETE | `/api/imports/smart/:id` | Xóa snapshot terminal của chính mình |

Tác vụ không thuộc tài khoản hoặc đã bị xóa đều trả 404; không tiết lộ chủ sở hữu. Result chưa sẵn sàng trả 409. Nội dung tài liệu/AI luôn escape khi đưa vào HTML; không thực thi markup/JS/lệnh trong tài liệu. Lỗi trả thông báo an toàn, không log nội dung file/prompt/khóa.

## Giới hạn tài nguyên

- Tối đa 8 tác vụ lưu trên server, 2 tác vụ/tài khoản; work guard hiện có còn giới hạn tác vụ đang chạy và tần suất thao tác.
- Store tối đa 64 MiB dữ liệu ước tính serialized, tối đa 32 MiB/task. Processor giữ ngân sách riêng 64 MiB; đây không phải giới hạn RSS cứng của Node.
- Mỗi lần chạy tối đa 15 phút, sau đó abort và giữ phần kết quả đã có nếu có thể.
- Snapshot hết hạn sau 30 phút từ lúc kết thúc; dọn định kỳ và khi truy cập. File đọc lỗi không giữ buffer/input vô ích.
- Hàng đợi giữ nguyên giới hạn/concurrency/cooldown của giai đoạn 3; mặc định tối đa 3 request AI đồng thời, nhịp tối đa 10 request/phút. Đây là giới hạn nội bộ, không khẳng định quota provider. Chủ server điều chỉnh `QUIZ_AI_CONCURRENCY`, `QUIZ_AI_REQUESTS_PER_MINUTE` theo quota thật rồi restart; không có điều khiển kỹ thuật trong UI.
- **Restart server làm mất tác vụ**, UI có thông báo tải lại file. Các câu đã lưu database không mất vì restart task store.

## Kiểm thử và ảnh

```sh
npm test
node --test tests/smart-import.test.js tests/smart-import-browser.test.js
```

Toàn bộ **98/98 đạt, 0 skip**: 95 hồi quy cũ + 2 test API/service + 1 test browser có nhiều kịch bản. Bộ mới chạy upload DOCX/PDF thật, TXT 300/501/1.000 câu, giữ toàn bộ câu, mâu thuẫn/thiếu phương án, hủy/phục hồi, TTL/byte/task cap, restart store, chặn tài khoản khác, giữ upload guard sau HTTP 202, HTML/JS không chạy, xác nhận và lưu đúng thư mục/bộ. Browser kiểm tra 1.000 câu chỉ render 25 card, xác nhận nguồn qua mọi trang, lưu một phần, hủy/retry và thông báo hết hạn; desktop 1440 px và mobile 390 px không tràn ngang.

Ảnh là ứng dụng Express chạy HTTP localhost với database test tách biệt; Google OAuth và provider AI được mock phía backend. Giao diện/browser/API thực, không dựng ảnh giả. Không gọi API AI thật hoặc xác nhận đăng nhập Google thật trong đợt kiểm thử này.

| Bước | Desktop | Mobile |
| --- | --- | --- |
| Tải tài liệu | [Ảnh](../../artifacts/quiz-ai-phase4/step1-upload-desktop.png) | [Ảnh](../../artifacts/quiz-ai-phase4/step1-upload-mobile.png) |
| Đang xử lý | [Ảnh](../../artifacts/quiz-ai-phase4/step2-processing-desktop.png) | [Ảnh](../../artifacts/quiz-ai-phase4/step2-processing-mobile.png) |
| Kiểm tra và lưu | [Ảnh](../../artifacts/quiz-ai-phase4/step3-review-desktop.png) | [Ảnh](../../artifacts/quiz-ai-phase4/step3-review-mobile.png) |

Log kiểm thử local: `artifacts/quiz-ai-phase4/test-report.txt` (gitignore). Localhost thật đã khởi động với `npm start`, `/`, `/ping`, `/healthz` trả 200; cấu hình đăng nhập Google trỏ localhost:3000. Chưa kiểm chứng provider thật trong giai đoạn này.

## File giai đoạn 4

Mới:

- `server/quiz-ai/import-tasks.js`, `import-routes.js`, `README-WEBSITE.md`.
- `public/smart-import.js`, `public/smart-import.css`.
- `tests/smart-import.test.js`, `tests/smart-import-browser.test.js`, `tests/smart-browser-driver.js`.

Sửa:

- `server/app.js`: đăng ký route mới sau xác thực.
- `public/reference.html`: thêm lựa chọn/panel/script/style trong nhập đề.
- `public/reference-app.js`: nhánh kiểm tra/lưu mới, collect giữ metadata và cho phép giữ câu thiếu; nhánh nhập cũ giữ nguyên.
- `public/import-workflow.js`: đồng bộ bước hiển thị; `public/redesign.js`: xóa trạng thái riêng khi đổi tài khoản.
- `package.json`: bổ sung test; `.env.example`: giới hạn request phía server; liên kết README module.

Không sửa database/schema, hệ thống folder/set, queue, merger hoặc reader cũ trong giai đoạn 4. Các thay đổi giai đoạn trước đã có trong working tree vẫn giữ nguyên.

## Giới hạn còn tồn tại

- Kế thừa giới hạn DOCX/PDF/OCR/Equation của [giai đoạn 3.1](README-ANSWERS.md); nguồn hoặc AI vẫn có thể đưa đáp án sai. Không thay con người xác nhận.
- Store/queue chưa bền vững, chưa hỗ trợ nhiều server/Redis. Dọn snapshot không thu hồi ngay toàn bộ heap RSS; GC do Node quản lý.
- Sửa nội dung/xác nhận chưa lưu nằm trong browser; reload khôi phục snapshot xử lý gốc, không khôi phục mọi chỉnh sửa. Trong cùng tab, ID câu đã lưu được ghi sessionStorage để không đưa lại vào bản kiểm tra khi retry/reload; không có idempotency bền vững giữa các tab hoặc khi xóa storage. Nếu mất phản hồi mạng khi lưu, kiểm tra thư viện trước khi thử lưu lại.
- Không có OCR, màn cấu hình AI hay kho AI riêng. Khi provider chưa cấu hình, đáp án nguồn rõ ràng vẫn xử lý được; phần cần AI báo chưa xử lý để kiểm tra thủ công.
- Chưa benchmark provider thật/tải production. Chưa deploy; chờ người dùng trải nghiệm localhost.
