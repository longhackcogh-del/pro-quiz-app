# Điều tra chú thích tiếng Việt và đáp án AI trên localhost

## Bằng chứng trước khi sửa

Đã đọc cấu hình từ `.env` và kiểm tra code nạp biến môi trường: `server/app.js` gọi `process.loadEnvFile` trước khi khởi tạo service nhập thông minh. Provider nhận diện là Gemini, model `gemini-3.5-flash-lite`, có key; endpoint đúng origin `generativelanguage.googleapis.com` và đường dẫn generateContent. Không in/lưu key vào log/artifact. Endpoint trạng thái của server cũng báo Gemini đã cấu hình và từng kết nối thành công.

Chỉ gọi **1 request thật, 1 câu**, bằng `scripts/debug-quiz-ai-one.js --live`, processor `maxRetries:0`. Không benchmark tài liệu lớn.

| Bước | Quan sát thực tế |
| --- | --- |
| Reader | Giữ đúng câu gốc và đủ A–D |
| Routing | `infer_answer`, `needsAI:true` |
| Planner/queue | Một lô, một câu; provider được gọi |
| Gemini | HTTP 200, finishReason STOP, không lỗi quota/auth/timeout |
| JSON/schema | Payload đúng schema/ID/count |
| Model | Đã bỏ chú thích, chọn index 1 (B), có giải thích |
| Validator trước sửa | `rejected`, `UNSAFE_TRANSLATION_REMOVAL`, field `prompt` |
| Merger/DTO | Không sử dụng đề xuất bị từ chối; giữ text gốc, không có AI suggestion |
| Frontend | Hiển thị fallback từ DTO; không phải lỗi ẩn một đề xuất đã được chấp nhận |

Usage provider trả về: **766 input + 227 output = 993 total tokens**, thời gian pipeline AI khoảng 1,6 giây. Metadata không có provider error code. Artifact local trước sửa: `artifacts/quiz-ai-debug/one-live.json` (gitignore).

## Nguyên nhân gốc đã tái hiện

`ai-normalizer.js` trước đây chỉ cho xóa ngoặc dịch khi `hasVietnamese(quote)` phát hiện dấu tiếng Việt. `(khuyen kich)` không có dấu nên bị từ chối, dù model đã khai báo đúng `translation_removal`, trích nguyên văn từng ngoặc và trả đáp án B. Validator từ chối cả row, nên cả phần làm sạch và đáp án cùng không được chuyển sang frontend.

Đối với thông báo người dùng nhắc “Chưa xử lý được phần này”: trong code hiện tại đó là nhánh `ai.status=unavailable` (lỗi lô/transport/schema); nhánh `rejected` có thông báo khác. **Không có snapshot tác vụ cũ để khẳng định nó cùng một lỗi.** Request mẫu trực tiếp đã chứng minh lỗi validator bên trên, không chứng minh request cũ bị 429/timeout. Không đổi key/model/endpoint hoặc nới schema theo suy đoán.

## Sửa và kiểm chứng

Chỉ mở rộng nhận diện gloss không dấu bằng nhóm từ hạn chế: câu ngắn chữ thường, mọi từ thuộc tập từ gloss, ít nhất hai từ đặc trưng tiếng Việt. Không mặc định mọi ngoặc ASCII là bản dịch. Giữ nguyên kiểm tra evidence chính xác, số liệu, công thức, code, ý nghĩa phủ định/điều kiện và so sánh phần còn lại. Tránh biến “sử dụng” thành từ khóa phủ định chỉ vì bỏ dấu; kiểm thử riêng bảo vệ hành vi dịch có dấu cũ.

Không hardcode đáp án B hoặc nội dung câu hỏi trong code sản phẩm. Đáp án B là phản hồi Gemini thật đã ghi lại. Không sửa frontend, nhập đề cũ, database hoặc xác nhận tự động.

Sau sửa, chạy lại **chính response đã ghi** qua reader → routing → queue → validator → merger → DTO → upload/API/browser của ứng dụng Express chạy localhost, không gọi thêm API thật. Kết quả:

```text
The government is offering attractive ............... to encourage foreign investment.
A. value added tax
B. tax incentives
C. labour force
D. income tax
AI đề xuất B — chưa xác nhận
```

Giải thích: chính phủ đưa ra ưu đãi thuế để thu hút đầu tư nước ngoài. `sourceText` giữ nguyên chú thích gốc; `answerIndex:null`, `confirmed:false`, select đáp án và checkbox chưa chọn.

## File và kiểm thử

- Sửa: `server/quiz-ai/ai-normalizer.js`, `package.json` (thêm test).
- Mới: `tests/quiz-ai-translation.test.js`, `tests/fixtures/quiz-ai/translation-live.json`, `scripts/debug-quiz-ai-one.js`, tài liệu này.
- Bốn regression mới: phản hồi thật đã ghi được chấp nhận, không xóa facts/qualifiers/numbers/code, không phá dịch có dấu, browser upload hiển thị B và giữ chưa xác nhận.
- Chạy `npm test`: **102/102 đạt, 0 skip** (98 hồi quy + 4 mới); log tại `artifacts/quiz-ai-debug/tests.txt`. Không kiểm thử tự động nào gọi provider thật; browser dùng replay response, Google test mock.
- [Ảnh desktop sau sửa](../../artifacts/quiz-ai-phase4/translation-after-fix-desktop.png), [ảnh mobile](../../artifacts/quiz-ai-phase4/translation-after-fix-mobile.png).

Không chạy lại script `--live` nếu chưa muốn phát sinh request mới. Tổng API thật của đợt debug này vẫn là **1**, không có lần gọi thật sau sửa; kiểm chứng sau sửa dùng replay dữ liệu thật đã thu được.

## Tự thử

Mở `http://localhost:3000` sau khi restart bằng `npm start`, tải lại trang. Vào Nhập tài liệu thông minh và tải lại file để tạo tác vụ mới. Snapshot bị validator từ chối trước sửa không tự được tái kiểm tra chỉ bởi việc cập nhật code. Câu đã lưu trong thư viện không bị thay đổi. Một số gloss không dấu nằm ngoài tập nhận diện vẫn sẽ bị giữ lại để kiểm tra thay vì bị xóa tùy tiện.
