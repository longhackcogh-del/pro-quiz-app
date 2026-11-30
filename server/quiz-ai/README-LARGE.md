# QuizAI Engine — giai đoạn 3

Giai đoạn 3.1 tái sử dụng pipeline này: [trích xuất đáp án và smart routing](./README-ANSWERS.md).

Module xử lý tài liệu lớn, chưa có HTTP endpoint, frontend hoặc ghi database. Không tự xác nhận đáp án. `completed` chỉ nghĩa là xử lý xong, không chứng minh đáp án đúng.

## Sử dụng

```js
const {processText, createLargeDocumentProcessor} = require('./server/quiz-ai');
const {createConfiguredProvider} = require('./server/quiz-ai/providers');
const provider = createConfiguredProvider({limits: {maxConcurrency: 3, requestsPerMinute: 10}});
const processor = createLargeDocumentProcessor({provider});
const controller = new AbortController();
const input = processText(documentText);
const result = await processor.process(input, {
  signal: controller.signal,
  onProgress(progress) { console.log(progress); }
});
// Chỉ gọi chủ động khi cần phục hồi; giữ nguyên input/cấu hình/kết quả trả về.
const recovered = await processor.resume(input, result);
```

Giới hạn provider trong ví dụ chỉ minh họa, phải điền theo quota thật. Dùng chung một processor cho các tài liệu cùng credential để chia sẻ concurrency và nhịp request. Không có điều phối quota giữa nhiều process/server.

## Kiến trúc

- `answer-consistency.js`: phát hiện một số kết luận rõ ràng trong lời giải khớp duy nhất với phương án khác đáp án chọn. Fixture câu 14 lấy từ báo cáo thật giai đoạn 2. Không phải bộ giải hay bằng chứng mọi đáp án đều đúng.
- `batch-planner.js`: tối đa 20 câu/lô, giảm theo kích thước thông điệp, token ước tính, context window và phần dành cho đầu ra. Không chia cắt câu. Câu hoặc ngữ cảnh quá lớn được giữ lại với lỗi `QUESTION_OR_CONTEXT_TOO_LARGE`.
- `task-queue.js`: hàng đợi trong bộ nhớ, giới hạn công việc, dung lượng, concurrency và khoảng cách request; cooldown khi 429.
- `large-document.js`: điều phối, retry, hủy, fingerprint phục hồi và trạng thái kết quả.
- `progress-tracker.js`: callback theo sự kiện; `result-merger.js`: ghép theo ID/thứ tự, kiểm tra dữ liệu gốc và chỉ bổ sung `.ai`.
- `server/ai-errors.js`: giữ HTTP status/Retry-After và phân loại lỗi từ transport hiện có.

Mặc định: 3 lô đồng thời, 8 tài liệu, 64 công việc hàng đợi, ngân sách dữ liệu 64 MiB, tối đa 10.000 câu/tài liệu. Một phần tư ngân sách dành hàng đợi, phần còn lại cho tài liệu. Đây là ngân sách ước tính dữ liệu do module giữ, **không phải giới hạn RSS/heap cứng**; dữ liệu caller, provider và kết quả caller giữ nằm ngoài kiểm soát này.

Token đầu vào mặc định ước tính bảo thủ từ byte UTF-8; provider có thể cung cấp `estimateTokens`. Không thay thế tokenizer chính thức. Chỉ báo token sử dụng khi provider trả số đo; không tự bịa số token.

## Ngữ cảnh và dữ liệu

Giữ `originalText`, ID, thứ tự, source range và các trường nguồn trong kết quả. Preamble dùng chung đi cùng từng lô. Có nhận diện tiêu đề đọc hiểu tiếng Anh dạng passage/text + questions 18–42; không cam kết suy luận được mọi bố cục hoặc ngữ cảnh ngầm.

Có thể truyền `contexts: [{id, text, questionIds}]` vào `process` hoặc input. Context chỉ đi cùng các câu được gán; không dùng chứng cứ từ câu khác để bổ sung lựa chọn. Context quá lớn không bị cắt âm thầm. Tối đa 256 context và 12 MiB văn bản context.

## Retry, hủy và phục hồi

Tối đa 2 lần thử lại sau lần đầu: timeout, lỗi mạng được nhận diện và HTTP 408/429/500/502/503/504. Exponential backoff có jitter, tôn trọng Retry-After. Không retry lỗi JSON/schema, xác thực hoặc thiếu cấu hình. Retry-After dài hơn mức chờ cho phép sẽ dừng/báo lỗi và giữ cooldown, không gửi request sớm để lách quota.

AbortSignal dừng hàng đợi/backoff, chuyển các lô còn lại sang cancelled, không tự gọi lại AI. Với provider tùy biến phớt lờ abort, không thể buộc dừng công việc bên ngoài: giữ slot và reservation cho tới khi promise thật kết thúc, không tự retry công việc đó. Planning đồng bộ chỉ quan sát được hủy khi luồng JavaScript nhường điều khiển.

Ví dụ 60 câu: lô 1 và 3 thành công, lô 2 JSON lỗi => `partial`, cả 60 câu vẫn còn. Gọi `resume` với snapshot nguyên vẹn => chỉ gọi lại lô 2; kết quả lô 1 và 3 giữ nguyên. Không đổi input/provider/budget giữa hai lần. Không tự phục hồi sau restart: **hàng đợi và trạng thái chỉ nằm trong bộ nhớ**, chưa có lưu trạng thái bền vững. Caller có thể chủ động giữ snapshot trả về; module chưa triển khai lưu snapshot.

## Tiến độ

```json
{
  "totalQuestions": 1000,
  "processedQuestions": 20,
  "validProposalQuestions": 20,
  "needsReviewQuestions": 20,
  "requiresHumanReviewTotal": 1000,
  "percent": 2,
  "usage": null
}
```

`validProposalQuestions` là đề xuất qua kiểm tra cấu trúc/mâu thuẫn hiện có, không phải số đáp án chính xác. Tất cả câu vẫn phải được người dùng kiểm tra. `needsReviewQuestions` đếm câu đã xử lý cần duyệt; `attentionQuestions` đếm các câu đã xử lý có lỗi/thiếu/mâu thuẫn. Callback còn có số lô waiting/running/completed/failed/cancelled/skipped, elapsedMs, attempts và trạng thái token đo được. Khi phục hồi, token/attempts có cộng lịch sử đã biết; elapsedMs chỉ thuộc lần gọi hiện tại. Callback theo sự kiện, không có heartbeat thời gian định kỳ. Callback ném lỗi không phá tác vụ.

## Kiểm thử và benchmark

```sh
node --test tests/quiz-ai-large.test.js
npm test
node scripts/benchmark-quiz-ai-large.js
```

Script benchmark chỉ dùng Mock Provider, không tải `.env`, không gọi API thật. Mỗi request giả chờ 5 ms; số liệu một lần chạy trên máy phát triển, gồm parse/plan/validate/merge, không dự đoán thời gian model hoặc hosting thật:

| Câu | Lô/request | Đồng thời tối đa | ms |
| ---: | ---: | ---: | ---: |
| 1 | 1 | 1 | 13 |
| 20 | 1 | 1 | 15 |
| 21 | 2 | 2 | 16 |
| 100 | 5 | 3 | 32 |
| 300 | 15 | 3 | 78 |
| 501 | 26 | 3 | 170 |
| 1000 | 50 | 3 | 310 |

Báo cáo local: `artifacts/quiz-ai-phase3/mock-benchmark.json` (artifact không commit). Ca phục hồi ghi số lần gọi từng lô: 1, 2, 1; kết quả thành công được giữ nguyên. Chưa benchmark AI thật trong giai đoạn 3 vì chưa được cho phép.
