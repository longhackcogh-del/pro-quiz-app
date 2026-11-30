# Answer Resolution & AI Reliability

## Đã xác minh và chưa xác minh

**Chưa lấy được phản hồi provider của tác vụ mới có phân bố 5/12/5/3.** Câu hỏi xác nhận tên/đường dẫn tài liệu còn chờ người dùng trả lời. Công cụ không có kết nối browser DOM; đọc cửa sổ VS Code hết thời gian chờ cấp quyền. Không khởi động lại server đang chạy để tránh làm mất tác vụ lỗi trong bộ nhớ. Vì vậy chưa kết luận 12 lỗi JSON do cắt token, thiếu ID hay sai kiểu, và chưa gán nguyên nhân cụ thể cho 5 câu bị validator từ chối.

Cấu hình đọc an toàn từ `.env`: Gemini, `gemini-3.5-flash-lite`, có key, host `generativelanguage.googleapis.com`. Không in key, không gọi endpoint thật. Đây là xác minh cấu hình, không phải kiểm chứng kết nối/model/quota thực tế.

Những vấn đề đã xác minh bằng mã nguồn và hồi quy:

1. Validator cũ loại toàn lô khi một mục sai shape/ID/count. Trả JSON không đầy đủ cũng mất các mục đã hoàn chỉnh.
2. Nhánh làm sạch và nhánh đáp án dùng chung trạng thái `rejected`; lỗi chuẩn hóa làm mất cả đề xuất đáp án trong adapter.
3. `repeated_pattern` đã được nhận diện nhưng chỉ `resolvedIndex` từ đáp án tường minh được dùng như nguồn. Định dạng đáng tin cậy không được điền khi AI lỗi.
4. Các dấu định dạng cục bộ có mức tin cậy khác nhau bị gộp vào tập mâu thuẫn. Trên file cũ đã biết, dấu màu cục bộ đối lập với quy luật đánh dấu lặp gây ba trường hợp cần kiểm tra trong 25 câu đầu.
5. Transport chỉ yêu cầu MIME JSON, chưa gửi JSON schema; `MAX_TOKENS` bị chuyển thành lỗi chung, chưa giữ finish reason/usage. Planner ước lượng đầu ra chủ yếu theo số câu và chặn trần token mà không yêu cầu chia lô khi nội dung phản hồi dài. Đây là điểm yếu đã tái hiện, **không phải bằng chứng token là nguyên nhân của tác vụ mới**.

## Cải tiến

### Nguồn và phân giải đáp án

`answer-resolution.js` tổng hợp đáp án tường minh, đề xuất từ quy luật định dạng và đáp án AI đã kiểm tra. Mâu thuẫn đáng tin cậy vẫn chặn đề xuất. Frontend tiếp tục giữ lựa chọn/chỉnh sửa tay qua xử lý lại.

`format-patterns.js` đánh giá từng phần và toàn tài liệu: số lần lặp, tỷ lệ chỉ một phương án được đánh dấu, độ phủ các câu, phạm vi nội dung được đánh dấu, sự thay đổi vị trí phương án và bằng chứng độc lập từ đáp án tường minh. Highlight/nền/dấu chọn khác với kiểu chữ/màu nhấn mạnh; không có màu cụ thể được coi là đúng. Dấu chỉ nằm trong chú thích ngoặc không được nâng thành nguồn tin cậy khi thiếu bằng chứng độc lập. Đánh dấu lặp luôn ở cùng một vị trí không đủ để tự nâng độ tin cậy. Hai quy luật đáng tin chỉ vào hai lựa chọn khác nhau vẫn chưa được giải quyết.

Giữ `resolvedIndex` dành cho đáp án tường minh, thêm `suggestedSourceIndex` cho đề xuất định dạng. Không biến suy luận định dạng thành sự thật. Tất cả bằng chứng vẫn giữ lại. Các ngưỡng là heuristic, có thể nhận nhầm định dạng trang trí giống đánh dấu đáp án; vẫn cần xác nhận của người dùng.

### Làm sạch và suy luận độc lập

Schema/prompt mới yêu cầu `answerBasis: "original"`: nhánh đáp án trả đề xuất dựa trên câu/phương án/ngữ cảnh gốc. Khi làm sạch bị từ chối, nội dung gốc được giữ và nhánh đáp án gốc được kiểm tra riêng: bốn phương án gốc phải đầy đủ, chỉ số hợp lệ, không trái nguồn và kết luận lời giải không mâu thuẫn phương án được chọn. Kết quả riêng nằm ở `ai.originalAnswer`; trạng thái làm sạch vẫn `rejected` cùng mã lỗi.

Phản hồi cũ không khai báo nhánh đáp án gốc sẽ không được giữ đáp án bằng đường phục hồi này khi chuẩn hóa thất bại. Các guard công thức, số, code, bản dịch có dữ kiện và phục dựng thiếu phương án vẫn giữ nguyên. Không tuyên bố validator chứng minh tính đúng của mọi đáp án mô hình.

### JSON và provider

- Gửi `generationConfig.responseJsonSchema` cho Gemini qua adapter QuizAI; các lời gọi chatbot/nhập cũ không tự nhận schema này. Schema giới hạn giải thích ngắn và bốn lựa chọn.
- Rút gọn metadata bằng chứng gửi AI; giữ sourceText, passage, công thức, code và context.
- Ngân sách đầu ra tính thêm kích thước nội dung cần trả và chi phí giải thích/chỉnh sửa. Lô không đủ ngân sách được chia nhỏ nguyên câu; câu quá lớn được giữ để kiểm tra.
- Chế độ smart phục hồi từng record bằng ID duy nhất, kiểm tra shape/validator riêng. Với JSON bị cắt, chỉ lấy object đã đóng hoàn toàn và parse được; không chắp ngoặc, sửa giá trị hay đoán trường thiếu. ID trùng không được dùng; ID lạ không được ghép theo vị trí.
- Giữ kết quả các câu hợp lệ. Câu chưa phục hồi vẫn có lỗi và có thể xử lý lại qua queue/lô nhỏ hiện có; không tự mở vòng retry cấu trúc vô hạn. Retry lỗi API tạm thời vẫn tối đa hai lần như trước.
- Giữ finish reason, HTTP status, usage và số ký tự phản hồi trong lịch sử lô; mã validator theo field và lỗi thiếu/trùng ID được đưa ra DTO. `/api/imports/smart/:id/result` trả diagnostics cho đúng chủ tác vụ, không chứa key hoặc bản phản hồi provider thô.

Tham chiếu chính thức: [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output), [GenerateContent và GenerationConfig](https://ai.google.dev/api/generate-content). Hỗ trợ schema của model/project hiện tại chưa được gọi API thật để kiểm chứng. Structured output không bảo đảm đáp án đúng và không loại bỏ mọi lỗi cắt phản hồi.

### Trạng thái và lưu

`resolvedSuggestionIndex`, `resolutionOrigin`, `sourcePatternIndex` phục vụ tự điền; checkbox chỉ là `selectedForConfirmation`. `confirmed` vẫn false đến khi người dùng xác nhận. Bổ sung nguồn gốc `source_pattern` vào metadata lưu hiện có; không đổi schema database trong lượt này. Lưu chống trùng, lưu phần đủ điều kiện và mở luyện tập giữ nguyên.

## Tài liệu thật đã đọc ngoại tuyến

File đã biết từ nhiệm vụ trước: `REVIEW UNIT 7 dich-S.docx`, SHA256 `221e1be15d6d1ac12bf2380f0f2fbf3947b7cc6bd73885d6142938aca60d6de7`. **Chưa được người dùng xác nhận là file gây lỗi mới.** Không sửa file.

| Điều kiện đo | Trước | Sau |
| --- | ---: | ---: |
| 25 câu đầu: đề xuất nguồn khi AI không hoạt động | 0/25 | 25/25 |
| 25 câu đầu: quy luật mạnh bị gộp với dấu cục bộ thành mâu thuẫn | 3 | 0 |
| Toàn tài liệu: đề xuất nguồn dùng được khi AI lỗi | 0 | 47 |
| Khối giữ lại | 64 | 64 |
| Bằng chứng định dạng | 49 câu | 49 câu |
| Tự xác nhận đáp án | 0 | 0 |

64 khối gồm 49 câu đủ lựa chọn và 15 khối tự luận/chưa hỗ trợ. Hai câu có nhiều đánh dấu đáng tin vẫn cần kiểm tra. Đo bằng reader thật và AI mock cố tình lỗi: ba request mock, **0 request AI thật**. Đây là tỷ lệ sẵn có của đề xuất nguồn, không phải độ chính xác đáp án. Không ghép số liệu này thành tuyên bố đã cải thiện lần thử có 5/25 đáp án của người dùng.

Bộ regression lưu metadata định dạng đã loại nội dung tài liệu; expected indices mô tả dấu nguồn nhất quán, không phải bộ đáp án gán nhãn độc lập.

## Kiểm thử

153 kiểm thử hồi quy, bao gồm PostgreSQL, SQLite, browser, nhiều môn và tài liệu 300–1.000 câu. Kiểm tra bổ sung: nguồn còn khi AI lỗi; làm sạch sai nhưng đề xuất đáp án gốc riêng còn; kết luận sai vẫn bị chặn; JSON cắt/thiếu mục/sai kiểu/trùng ID; hai quy luật mạnh xung đột; định dạng chỉ ở bản dịch; dấu lặp tại một vị trí; ngân sách đầu ra dài; HTTP Gemini giả lập nhận schema và trả `MAX_TOKENS` cùng usage.

Các bộ mock chỉ kiểm tra hành vi kỹ thuật, không đánh giá độ chính xác suy luận AI thực tế. Bộ phát triển/đánh giá DOCX/PDF/TXT và các guard cũ tiếp tục chạy. Ba bài DOCX lớn có đáp án nguồn và dấu nguồn nhất quán nay không cần AI (trước 8/13/25 request); bài TXT tương ứng không có định dạng vẫn cần 8/13/25. Đã cập nhật kỳ vọng đúng với tối ưu này, không bỏ bài kiểm thử.

- [Log kiểm thử](../../artifacts/quiz-ai-reliability/tests.txt).
- [Metadata nguồn trước](../../artifacts/quiz-ai-reliability/known-document-before.json), [kết quả ngoại tuyến sau](../../artifacts/quiz-ai-reliability/known-document-after.json).
- [Ảnh desktop](../../artifacts/quiz-ai-phase4/reliability-source-desktop.png), [ảnh mobile](../../artifacts/quiz-ai-phase4/reliability-source-mobile.png), [kết quả browser](../../artifacts/quiz-ai-reliability/browser.json).

Ảnh từ ứng dụng localhost tách riêng, Google/AI mock và SQLite kiểm thử; không dùng tác vụ thật đang mở, không lưu câu thử vào thư viện của người dùng.

## File thay đổi trong lượt này

Mới: `server/quiz-ai/{answer-resolution,json-recovery,response-schema}.js`; `scripts/diagnose-quiz-reliability.js`; `tests/quiz-ai-reliability.test.js`; `tests/fixtures/quiz-ai/source-pattern-regression.json`; báo cáo này.

Cập nhật: `server/quiz-ai/{format-patterns,smart-routing,ai-validator,ai-engine,large-document,batch-planner,ai-prompts,providers,import-tasks,review-state,import-provenance}.js`; `server/gemini.js`, `server/ai-client.js`; `public/smart-import.js`; `scripts/capture-quiz-document.js`; `tests/quiz-ai-generalization.test.js`; `package.json`, `server/quiz-ai/README.md`.

Không commit, push hoặc deploy. Giữ các thay đổi trước đó trong workspace.

## Phần còn cần kiểm chứng

1. Xác nhận file gây lỗi hiện tại và lấy diagnostics hoặc kết quả còn lưu của tác vụ. Không thể khôi phục phản hồi provider cũ nếu nó chưa từng được lưu; không được suy đoán nguyên nhân 12 lỗi JSON/5 validator từ nhãn UI.
2. Sau khi giữ lại bằng chứng cần thiết mới khởi động lại localhost để nạp backend mới. Tác vụ cũ không tự chạy lại theo bản sửa.
3. Nếu người dùng duyệt API thật, ngân sách đề xuất cho lượt đầu: **tối đa 1 request, tối đa 5 câu**, đầu vào tối đa khoảng 12.000 token ước lượng, `maxOutputTokens=4096`, timeout 60 giây, không tự retry, ghi usage/finish reason an toàn. Không gọi thêm khi chưa được duyệt. Chưa có số tiền/phí hoặc kết quả AI thật được xác nhận trong lượt này.

Các giới hạn về OCR, bố cục PDF/Word phức tạp, ngữ cảnh thiếu, nguồn đánh dấu sai và hàng đợi trong bộ nhớ vẫn tồn tại. Không cam kết mọi câu sẽ có đề xuất hoặc mọi đề xuất đều đúng.
