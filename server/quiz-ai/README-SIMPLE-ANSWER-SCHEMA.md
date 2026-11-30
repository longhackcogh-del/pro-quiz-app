# Simplify AI Answer Schema

Cập nhật kiểm chứng thật: **HTTP 200, STOP, 5/5 đáp án khớp bộ mẫu**, 778 token đầu vào + 332 đầu ra; đã xác nhận, lưu và mở lượt luyện 5 câu. Chỉ dùng 1 request được phê duyệt, không retry. [Báo cáo live và giới hạn kiểm chứng](../../artifacts/quiz-ai-simple-schema/LIVE-RESULT.md).

## Nguyên nhân đã có bằng chứng

Đã đối chiếu `artifacts/quiz-ai-live-verification/prepared-request.json` và `provider-response.json`: request thật trước gửi schema tổng hợp có `prompt`, `options`, `edits`, `evidenceQuotes`, `warnings`, `answer`, `answerBasis`, cùng giới hạn độ dài/số phần tử và giới hạn số. Gemini trả HTTP 400 / INVALID_ARGUMENT: schema tạo quá nhiều trạng thái ràng buộc để phục vụ. Không có candidate, finish reason hoặc usage.

Điều đó xác minh lỗi độ phức tạp schema tổng thể, chưa xác định một ràng buộc riêng lẻ là thủ phạm duy nhất. Không suy rộng thành nguyên nhân mọi lỗi JSON/validator lịch sử.

## Schema cũ và mới

Schema cũ: object `questions[]`; mỗi record trả lại nội dung/phương án và thông tin chỉnh sửa ngoài đáp án. Schema lưu từ request bị từ chối dài **1.213 byte JSON**.

`infer_answer` mới:

```json
{
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "id": {"type": "string"},
      "answer": {"type": ["string", "null"], "enum": ["A", "B", "C", "D", null]},
      "reason": {"type": "string"}
    },
    "required": ["id", "answer", "reason"],
    "additionalProperties": false
  }
}
```

Schema mới dài **238 byte JSON**. Không yêu cầu AI trả lại prompt, phương án, bằng chứng, metadata, lịch sử chỉnh sửa hay trạng thái xác nhận. ID vẫn do backend cấp; AI chỉ trả lại ID đó để ghép an toàn, không tạo ID mới.

`clean_only` / `repair_options` tiếp tục dùng hợp đồng nội dung riêng. Bỏ các giới hạn lồng nhau không cần thiết ở provider trong schema nội dung; backend vẫn kiểm tra độ dài, số record, đúng bốn lựa chọn, kiểu dữ liệu, loại thay đổi, evidenceQuotes và các ràng buộc an toàn như trước. Chưa kiểm chứng schema nội dung đã đơn giản hóa bằng Gemini thật.

## Luồng backend

- Provider Gemini cấu hình sẵn hỗ trợ hợp đồng answer-only. Adapter tuỳ chỉnh có thể khai báo khả năng này; các provider/adapter cũ giữ hợp đồng nội dung để tránh tự đổi protocol. OpenAI đang dùng JSON object giữ hành vi cũ, chưa chuyển sang schema mảng trong lượt này.
- Planner nhóm các câu `infer_answer` riêng với các câu sửa nội dung để không dùng lẫn schema. Các ID và dữ liệu nguồn không đổi; merger trả lại đúng thứ tự tài liệu, gồm cả khi lô hoàn thành khác thứ tự.
- Prompt infer chỉ yêu cầu giải câu gốc và giải thích ngắn, nhận đủ câu/phương án/nguồn/ngữ cảnh cần đọc. Không gửi đáp án chuẩn kiểm thử.
- Validator mới chỉ nhận đúng `id`, `answer`, `reason`. Ghép theo ID duy nhất, kiểm tra A–D/null, giới hạn giải thích và chặn ID thiếu/trùng, trường thừa hoặc kiểu sai. Một mục lỗi không làm mất những mục hợp lệ khác.
- Backend xây `proposal` từ nội dung gốc đang giữ, không từ text AI trả lại. `changes=[]`; infer không thể sửa công thức, số, code hoặc phương án. Bộ kiểm tra mâu thuẫn lời giải/phương án và thiếu phương án của `proposeAnswer` vẫn chạy.
- `answer=null` được giữ để người dùng kiểm tra; không chọn thay hoặc bịa phương án. JSON cắt chỉ phục hồi các object đã đóng và parse được, không đoán phần thiếu.
- Kết quả dùng tiếp adapter review hiện có: tự điền/chọn khi đủ điều kiện; chỉ confirmed khi người dùng xác nhận. Lưu chống trùng, xác nhận nhiều trang, lưu và luyện không đổi.

Câu chỉ cần giải đáp án dùng hợp đồng answer-only và giữ nguyên nội dung. Câu chưa có đáp án nhưng có chú thích/bản dịch cần làm sạch được chuyển sang hợp đồng xử lý nội dung hiện có; không dùng phản hồi answer-only để chỉnh văn bản. Việc làm sạch/phục dựng tiếp tục qua validator bảo vệ nguồn.

## Kiểm thử ngoại tuyến

**166/166 kiểm thử đạt**, fail 0, skip 0, khoảng 38,88 giây trong lần chạy cuối. Bao gồm SQLite, PostgreSQL, browser và hồi quy nhập đề cũ/xác nhận hàng loạt/lưu/luyện.

13 bài mới kiểm tra hợp đồng answer-only: ghép đảo thứ tự theo ID, giữ nguyên dữ liệu và trạng thái, thiếu/trùng ID, đáp án ngoài A–D, trường content/confirmed bị chèn, lý do mâu thuẫn, đáp án null, JSON cắt, tách lô infer/clean, và 300/501/1.000 câu. Kiểm thử transport Gemini HTTP cục bộ được cập nhật để kiểm tra schema mảng và phục hồi MAX_TOKENS. Đây là kiểm thử kỹ thuật bằng mô phỏng, không đo độ chính xác AI thật.

## Kế hoạch và kết quả lượt kiểm thử thật

Dùng đúng `five-subjects.txt` của lần HTTP 400, SHA256 `27f14b5591db953577f74411d9e433ad2108b415092dc1b30b7ab1a1ce4bc826`. Bộ Toán/Vật lý/Hóa/Python/Anh không đổi, 0 dấu đáp án nguồn, 5 câu `infer_answer`, 1 lô. `gold-private.json` nằm riêng; harness chỉ đọc sau khi provider hoàn tất.

| Chỉ số | Request cũ | Chuẩn bị mới |
| --- | ---: | ---: |
| Schema JSON | 1.213 byte | 238 byte |
| Đầu vào ước lượng, có schema | 7.694 token | 3.179 token |
| Giới hạn đầu ra | 4.096 token | 4.096 token |
| Request thật trong lượt tương ứng | 1, đã thất bại HTTP 400 | 1, HTTP 200 / STOP |

Ngân sách mới đã được người dùng phê duyệt và sử dụng đúng một lần: model `gemini-3.5-flash-lite`, đúng 5 câu, đầu vào ước lượng 3.179 token (trần 12.000), maxOutputTokens 4096, timeout 60 giây, không retry. Không dùng lại phê duyệt đã tiêu thụ ở request cũ. Harness có sổ riêng và chặn chạy lại sau khi request được đặt chỗ.

Đã ghi finish reason, HTTP status, usage, validator và đáp án từng câu; kiểm tra tự điền/checkbox/xác nhận/lưu/mở luyện trong ứng dụng localhost với SQLite thử nghiệm tách riêng. Không đổi kho cá nhân. Schema mới đã được Gemini chấp nhận trong lượt này, không suy rộng thành đảm bảo cho mọi model/tài liệu.

## Bằng chứng

- [Request mới chuẩn bị](../../artifacts/quiz-ai-simple-schema/prepared-request.json), [so sánh](../../artifacts/quiz-ai-simple-schema/comparison.json), [log hồi quy](../../artifacts/quiz-ai-simple-schema/tests.txt).
- [Request cũ đã bị từ chối](../../artifacts/quiz-ai-simple-schema/previous-prepared-request.json), [phản hồi thật cũ](../../artifacts/quiz-ai-simple-schema/previous-provider-response.json).

## File thay đổi

Mới: `server/quiz-ai/answer-contract.js`, `server/quiz-ai/answer-response.js`, `tests/quiz-ai-answer-schema.test.js`, báo cáo này.

Cập nhật: `server/quiz-ai/{providers,ai-engine,batch-planner,response-schema,json-recovery}.js`, `tests/quiz-ai-reliability.test.js`, `tests/smart-import-browser.test.js`, `package.json`, `server/quiz-ai/README.md`. Tài liệu, harness và bằng chứng chuẩn bị nằm trong `artifacts/quiz-ai-simple-schema/`, được Git ignore. Bài browser dùng capability answer-only để đi qua hợp đồng mới đến tự điền, xác nhận, lưu chống trùng và luyện tập.

Không sửa frontend, database, nghiệp vụ xác nhận hay chấm điểm trong lượt này. Không đổi model, không hardcode đáp án, không commit/push/deploy.

## Giới hạn

Schema đơn giản vẫn có thể bị provider từ chối ở model/project hoặc cấu hình khác. Lý do AI có thể sai dù JSON hợp lệ; backend không chứng minh mọi đáp án. Thiếu ngữ cảnh/OCR/nguồn đánh dấu sai và task trong bộ nhớ vẫn giữ các giới hạn đã báo cáo. Schema mới có usage thật 1.110 token trên bộ 5 câu; không tính mức tiết kiệm token thực tế so với request cũ vì request bị từ chối không cung cấp usage.
