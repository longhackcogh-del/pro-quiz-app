# PRO QUIZ APP

Ứng dụng luyện thi cá nhân: nhập tài liệu, xác nhận đáp án, quản lý bộ câu hỏi và ôn câu sai. Dữ liệu được tách theo tài khoản Google.

[![CI](https://github.com/longhackcogh-del/pro-quiz-app/actions/workflows/ci.yml/badge.svg)](https://github.com/longhackcogh-del/pro-quiz-app/actions/workflows/ci.yml)

[Mở cấu hình triển khai trên Render](https://render.com/deploy?repo=https://github.com/longhackcogh-del/pro-quiz-app) — dùng Render Free và Neon PostgreSQL Free, không gắn ổ lưu trữ trả phí.

## Chức năng

- Google OAuth với authorization code, PKCE và cookie phiên phía server.
- Kho câu hỏi riêng: tạo/đổi tên/xóa bộ, chuyển câu hỏi và luyện tập từng bộ.
- Thư mục riêng theo môn/chủ đề chứa nhiều bộ câu hỏi; giao diện thẻ, chuyển bộ vào/ra thư mục. Xóa thư mục giữ lại các bộ và câu hỏi. Bộ cũ mặc định nằm ngoài thư mục; hỗ trợ một tầng thư mục → bộ → câu hỏi.
- Nhập TXT, DOCX, PDF có lớp văn bản; xem trước và chỉnh sửa trước khi lưu.
- Nhập tài liệu thông minh bằng QuizAI: đọc đáp án nguồn, giữ bằng chứng định dạng, làm sạch nội dung khi cần và nhờ Gemini đề xuất đáp án còn thiếu. Xử lý theo lô, giữ đủ câu qua các trang; tự điền và chọn checkbox nhưng chỉ xác nhận khi người dùng nhấn xác nhận. Hỗ trợ xác nhận tất cả, lưu chống trùng khi thử lại và mở luyện tập sau khi lưu thành công. [Chi tiết module](server/quiz-ai/README.md).
- Luồng nhập đề ba bước: chọn/tạo thư mục và đặt tên bộ → tải file hoặc dán đề → kiểm tra rồi lưu/luyện ngay. Bộ mới và câu hỏi được tạo cùng transaction, hủy bản nháp không tạo bộ rỗng. “Thêm câu hỏi vào bộ” chọn sẵn bộ hiện tại; thư viện chỉ mở bảng chi tiết khi chọn bộ hoặc Chưa phân loại.
- Bản xem trước lọc câu cần kiểm tra mà vẫn giữ đủ câu qua các trang. Khối không đọc được phải sửa hoặc xác nhận bỏ qua. Kiểm tra câu trùng theo nội dung và bốn lựa chọn (chuẩn hóa Unicode và khoảng trắng đầu/cuối), cho giữ hoặc bỏ có xác nhận; không so khớp ngữ nghĩa và không ghi đè câu cũ. Tích các thẻ bộ để chọn bài luyện tổng hợp mà không phải di chuyển câu hỏi.
- Chọn bộ đích trước khi nhập: lưu toàn bộ đề trong một transaction, mở đúng bộ sau khi lưu; luyện ngay chỉ dùng các câu vừa nhập đã xác nhận. “Chọn trang này” chọn trang hiện tại, “Chọn tất cả kết quả” chọn qua mọi trang. Di chuyển câu hỏi phải xác nhận việc rời bộ nguồn; chuyển về cùng bộ trả số thay đổi bằng 0, không báo thành công giả.
- Chấm điểm, lưu tiến trình, kết quả và lịch sử câu sai.
- Chọn bài bằng danh sách thư mục có tìm kiếm và checkbox, luyện một hoặc nhiều bộ trong cùng bài. Hộp thoại tiếp tục bài/lưu thoát dùng giao diện trong web; đóng hộp thoại không tự tạo lượt mới.
- Tạo/đổi tên, xác nhận đáp án, xóa và reset sử dụng hộp thoại đồng bộ trong web; thông báo thành công/lỗi dạng toast thay cho popup mặc định của trình duyệt.
- Âm thao tác và âm đúng/sai bằng Web Audio; nút 🔊/🔇 lưu tùy chọn trên trình duyệt. Chỉ phát kết quả sau xác nhận server, không phát khi tải trang hoặc mất mạng.
- Hai hướng dẫn dùng Gemini bên ngoài để chuẩn hóa câu hỏi hoặc tạo đề theo chương giáo trình.
- Giáo viên AI dạng bong bóng, bật/tắt bằng cấu hình server. API key chỉ dùng ở backend.

## Công nghệ

HTML/CSS/JavaScript thuần → Express trên Node.js 24 → PostgreSQL (Neon) hoặc SQLite (`node:sqlite`) cho local. Google OAuth xác thực tài khoản; Gemini được tích hợp tại backend.

### Bảo vệ backend

- Tên công khai không dùng email làm giá trị dự phòng; phản hồi cũ có email trong tên cũng được che khi đọc.
- Chống gửi dồn dập theo tài khoản: phản hồi tối đa 5 yêu cầu/phút; ba API AI dùng chung 20 yêu cầu/phút, mỗi tài khoản một yêu cầu AI đang xử lý, tối đa 4 yêu cầu AI đồng thời trên một server. Đây là bảo vệ chống lạm dụng, không phải quota gói trả phí. Trả `429`/`503` cùng `Retry-After` khi cần đợi.
- AI chỉ nhận tối đa 120.000 ký tự mỗi lần gọi; ngữ cảnh chat lấy 20 tin gần nhất, lịch sử đầy đủ vẫn được lưu.
- Chỉ đọc một tệp upload đồng thời. Giữ giới hạn file 10 MB; DOCX kiểm tra theo luồng tối đa 32 MB giải nén/2.000 mục, PDF tối đa 300 trang, văn bản trích xuất tối đa 12 MB. DOCX/PDF chạy trong tiến trình riêng với JS heap 128 MB, tối đa 15 giây; upload chưa hoàn tất bị ngắt sau 60 giây. Giới hạn JS heap không phải giới hạn toàn bộ bộ nhớ native của tiến trình.
- Bộ chặn lưu trạng thái trong RAM của từng process; khởi động lại sẽ đặt lại cửa sổ giới hạn. Khi chạy nhiều server cần kho giới hạn dùng chung. Chưa phải giải pháp chống DDoS ở tầng mạng.

## Giao diện

Hai theme dùng chung nghiệp vụ: **Pastel** (kem, tím và minh họa thỏ) và **Study Focus** (xanh than, xanh ngọc và góc bàn học). Chuyển bằng nút trượt trên thanh đầu trang hoặc thẻ xem trước trong Cài đặt, không tải lại trang hay thay đổi bài làm. Lựa chọn lưu tại `localStorage` trên trình duyệt, đồng bộ giữa các tab; chưa lưu theo tài khoản Google. Đọc lựa chọn trước khi nạp CSS để tránh chớp sai theme; chuyển màu khoảng 260 ms và tắt hiệu ứng khi bật giảm chuyển động. Hai ảnh hero WebP tổng khoảng 151 KB, không thay logo FIT.

Trang tổng quan hiển thị thư mục, bộ câu hỏi, thống kê và tiến trình bài đang dở từ API thật. Không dùng các số liệu chuỗi ngày học, mục tiêu hoặc đồng hồ minh họa trong bản thiết kế.

Ảnh chụp từ kiểm thử trình duyệt với dữ liệu và tài khoản mô phỏng.

![Kho câu hỏi trên desktop](docs/screenshots/question-bank.png)

<img src="docs/screenshots/mobile-bank.png" alt="Kho câu hỏi trên điện thoại" width="320">

## Chạy local

```sh
npm ci
```

Sao chép `.env.example` thành `.env`, điền Google OAuth theo [hướng dẫn](GOOGLE-LOGIN-SETUP.md), rồi chạy:

```sh
npm start
```

Mở http://localhost:3000. Chưa cấu hình Google thì có thể xem giao diện nhưng không truy cập kho cá nhân. Không commit `.env` hoặc database.

## Kiểm thử

```sh
npm test
```

Tests dùng database tạm và nhà cung cấp Google/AI mô phỏng, không gọi AI thật. Kiểm thử trình duyệt dùng Chrome/Edge headless; có thể chỉ định executable bằng `PRO_QUIZ_TEST_BROWSER`. CI trên GitHub yêu cầu Chrome và chạy toàn bộ suite.

## Triển khai và cập nhật

[Hướng dẫn Render](DEPLOY-RENDER.md) · [Cấu hình Blueprint](render.yaml) · [GitHub Actions](.github/workflows/ci.yml)

Blueprint dùng **Render Free và PostgreSQL bên ngoài**. Điền DATABASE_URL của Neon trên hosting để giữ dữ liệu qua restart/deploy. Render có thể ngủ khi không có truy cập, lượt mở đầu sẽ chậm hơn; cả hai nền tảng có hạn mức miễn phí. Sau khi kết nối GitHub và Render, deploy tự động khi các checks của commit đã pass. `/healthz` kiểm tra kết nối database.

Ứng dụng chạy trên hosting sẽ không phụ thuộc VS Code hoặc máy cá nhân.

## Cấu trúc

```text
public/                    Giao diện và hành vi trình duyệt
server/app.js              API nhập đề, luyện tập, chấm điểm, AI
server/google-auth.js      Google OAuth và phiên đăng nhập
server/ownership.js        Phân quyền và nhận kho chung cũ
server/question-sets.js    Quản lý bộ câu hỏi cá nhân
server/database.js         Chọn PostgreSQL hoặc SQLite
server/database-postgres.js Driver PostgreSQL và transaction
server/database-sqlite.js   Schema/migration SQLite local
server/schema-postgres.sql  Schema PostgreSQL
scripts/                   Chuyển dữ liệu SQLite sang PostgreSQL
server/parser.js           Tách câu hỏi A–D và đáp án
server/gemini.js           Gọi Gemini từ backend
server/quiz-ai/            Reader, đáp án nguồn, AI, chia lô và tác vụ nhập thông minh
tests/                     API và browser integration tests
```

## Phạm vi và hạn chế

Xem [bảo vệ và hướng dẫn thay khóa đã lộ](SECURITY.md). API luyện tập chỉ trả đáp án sau khi câu đã được trả lời hoặc bài đã nộp. Người dùng vẫn có quyền xem đáp án trong kho của mình; chưa phải chế độ thi chống gian lận.

- Chưa có thanh toán hoặc quota theo gói; chưa thêm hạn mức sử dụng trong lượt chuẩn bị deploy.
- Phiên đăng nhập lưu trong RAM trong 8 giờ: restart/deploy cần đăng nhập lại. Chưa hỗ trợ nhiều instance chia sẻ phiên.
- Chưa có OCR cho PDF scan. Không bảo đảm đáp án AI luôn đúng; cần người dùng kiểm tra.
- Trợ lý PDF trong `ai-pdf-chatbot-langchain/` là ứng dụng bên thứ ba có repo riêng, không nằm trong bản triển khai này. Muốn dùng cần deploy riêng và cấu hình `CHATBOT_URL` HTTPS.
- Chưa xác nhận Google OAuth thật trên domain production hoặc khả năng chịu tải. Kiểm thử tự động không thay thế những kiểm tra này.
- Không có cam kết phục vụ công khai quy mô lớn; cần gia cố, theo dõi và đo tải trước khi mở rộng.

## Portfolio / CV

### Kiểm tra web định kỳ

Workflow **Website uptime check** gọi `GET /ping` mỗi 10 phút từ GitHub Actions, độc lập với máy cá nhân. Endpoint trả `OK`, không đăng nhập, không gọi database hoặc AI; `/healthz` vẫn kiểm tra database cho Render. Xem kết quả hoặc chạy thủ công tại GitHub → Actions → Website uptime check. Tắt bằng Disable workflow nếu không muốn chạy nữa.

Đây là giải pháp giảm ngủ của Render Free, không cam kết 24/7: lịch GitHub có thể trễ hoặc bị bỏ lượt, và tự tắt sau 60 ngày repo không hoạt động. Render vẫn áp dụng giới hạn giờ chạy dùng chung trong workspace. Tham chiếu: [GitHub schedule](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule), [Render Free](https://render.com/docs/free).

Sau khi triển khai thành công, thêm URL thật vào phần About của GitHub và README. Có thể dùng mô tả:

> Xây dựng ứng dụng luyện thi với Node.js, Express và SQLite; tích hợp Google OAuth, dữ liệu riêng theo tài khoản, nhập tài liệu, quản lý bộ câu hỏi và ôn câu sai. Bổ sung kiểm thử tích hợp và cấu hình CI/deployment.

Chỉ ghi link demo, số người dùng và kết quả chịu tải đã thực sự kiểm chứng. Mã tham chiếu thiết kế/C++ được giữ lại để đối chiếu; kiểm tra quyền sử dụng tài sản trước khi chọn giấy phép phát hành.

## Công thức trong đề thi

Hỗ trợ LaTeX dạng `\(...\)`, `\[...\]`, `$...$`, `$$...$$` bằng KaTeX phục vụ từ chính server. Công thức được lưu dạng văn bản gốc; bản xem trước, kho, luyện tập, ôn câu sai và chat hiển thị công thức. Hóa học hỗ trợ `\ce{...}` (mhchem). Khi sửa đề, giữ dấu bao công thức; không cần gọi AI để hiển thị.

Nhập đề Markdown nhận **Câu 1:**, gạch đầu dòng A–D và **Đáp án đúng: B.**. Hãy nhập lại tài liệu nếu dữ liệu cũ đã lưu dòng đáp án lẫn trong lựa chọn. Chưa có OCR hoặc chuyển Equation/OMML của Word, ảnh công thức hay bố cục PDF sang LaTeX. Với các dạng này, cần chuyển thành LaTeX trong văn bản trước khi nhập; không suy đoán công thức bị mất. LaTeX không hợp lệ hiển thị lỗi để kiểm tra, không làm gián đoạn bài luyện tập.
