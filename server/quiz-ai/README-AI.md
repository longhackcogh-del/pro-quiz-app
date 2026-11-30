# QuizAI Engine — giai đoạn 2

AI Engine độc lập, chưa có route hoặc giao diện mới và không ghi database. Giữ nguyên các trường của kết quả giai đoạn 1; chỉ bổ sung `questions[].ai` và `aiRun`. Không tự xác nhận, không tự lưu hay chấm điểm.

## Kiến trúc và cách dùng

```text
processText / processDocument (giai đoạn 1)
  → runAI(input, {provider})
  → ai-prompts → providers → client AI dùng chung
  → ai-validator → ai-normalizer + answer-engine
  → dữ liệu gốc + đề xuất riêng + cảnh báo + số đo
```

```js
const {processText, runAI} = require('./server/quiz-ai');
const {createConfiguredProvider} = require('./server/quiz-ai/providers');

const input = processText('Question 1: What is 2 + 3?\nA. 4 B. 5 C. 6 D. 7');
const output = await runAI(input, {provider: createConfiguredProvider()});
// output.questions[0].answerIndex vẫn null, confirmed vẫn false.
// Chỉ xem output.questions[0].ai.answer.suggestedIndex như đề xuất.
```

`server/ai-client.js` được tách từ kết nối hiện hữu trong `server/app.js`. Các route cũ dùng lại đúng client đó. Gemini vẫn dùng `server/gemini.js`. Hai transport chỉ thêm tùy chọn `signal` và callback `onUsage`; không hardcode khóa mới, không thêm thư viện.

Provider contract:

```js
const {createProvider, createMockProvider} = require('./server/quiz-ai/providers');
const local = createProvider({
  name: 'Ollama', model: 'your-local-model',
  async generate({messages, maxTokens, signal}) {
    // Caller tự nối local runtime, phải tôn trọng signal để hủy request.
    return {text: 'JSON theo schema', usage: null};
  }
});
const mock = createMockProvider({questions: []});
```

Đây là điểm thay thế cho Ollama/Qwen/local runtime, **chưa** có adapter Ollama hoặc kiểm thử model local thực tế. Có adapter Gemini/OpenAI đang dùng trong repository và Mock Provider.

## Hợp đồng dữ liệu và bảo toàn nguồn

AI phải trả đúng schema, đủ số câu, ID và thứ tự. Mỗi câu trả `id`, `prompt`, `options` (4 giá trị string/null), `edits`, `warnings`, `answer: {index,reason}`. Trường ngoài schema như `confirmed` bị từ chối. JSON sai, thiếu/trùng/đổi ID hoặc đổi thứ tự sẽ không áp dụng bất kỳ đề xuất nào.

Kết quả giữ nguyên bản sao của toàn bộ input:

- `ai.proposal`: prompt và lựa chọn do AI đề xuất, không ghi đè prompt/options gốc.
- `ai.changes`: từng thay đổi có field, before, after, `origin: 'ai'`, loại sửa, lý do và trích dẫn căn cứ.
- `ai.answer`: chỉ số nguồn, chỉ số mô hình trả, chỉ số đề xuất có thể dùng để xem xét, lý do, xung đột và `confirmed: false`.
- `aiRun`: trạng thái, provider/model, thời gian, token do provider báo hoặc `null` khi không đo được.

Đáp án nguồn giữ nguyên, kể cả khi AI cho đáp án khác; đánh dấu `conflict` để người kiểm tra quyết định. Nguồn mâu thuẫn vẫn giữ `answerIndex: null`. Không dùng kết quả AI để tự chuyển sang trạng thái đã xác nhận.

Khi còn lựa chọn thiếu, `suggestedIndex` luôn null; nếu mô hình vẫn đoán thì giữ riêng tại `modelSuggestedIndex`, có `withheld: true` và lý do chặn. Nếu index AI chỉ vào ô không hợp lệ hoặc mâu thuẫn với một khẳng định đáp án cuối rõ ràng trong lời giải thì từ chối đề xuất của câu đó.

## Guard của bộ chuẩn hóa

- Cho phép sửa khoảng trắng có kiểm tra, giữ nguyên các đoạn LaTeX/code có delimiter và các số liệu hiện có.
- Code C++/Python nhận diện được ở dạng văn bản được xử lý thận trọng: không cho sửa nguyên field chứa code. Việc nhận diện code không phải bộ phân tích mọi ngôn ngữ.
- Chỉ bỏ ngoặc dịch có dấu tiếng Việt trong field còn lại là tiếng Anh, trích dẫn nguyên văn từng ngoặc; không bỏ ngoặc có số, công thức hoặc các từ điều kiện/phủ định được chặn. Đây là guard thận trọng, không phải chứng minh ngữ nghĩa.
- Phục dựng chỉ được chấp nhận nếu toàn bộ nội dung mới xuất hiện nguyên văn trong nguồn của chính câu đó hoặc phần mở đầu tài liệu; câu trích dẫn phải chứa nội dung mới. Nội dung không rỗng đã có chỉ được mở rộng theo tiền tố, không thay bằng phương án khác. Vẫn ghi rõ đây là đề xuất AI, không khẳng định là phương án gốc.
- Không cho rephrase tự do chỉ vì AI gọi đó là sửa định dạng. Thay đổi không an toàn làm đề xuất câu đó thành `rejected`; các câu hợp lệ khác vẫn có thể nhận đề xuất (`partial`).

## Bảo vệ và giới hạn phạm vi

Prompt cố định ở system role; toàn bộ tài liệu là JSON user-data. Engine không cung cấp công cụ, không eval/exec, không mở URL hoặc đọc file theo yêu cầu nằm trong tài liệu. Schema allowlist chặn các trường điều khiển do mô hình thêm. Tuy vậy không thể bảo đảm mô hình luôn bỏ qua prompt injection về mặt ngữ nghĩa; không đưa bí mật vào prompt, vẫn phải kiểm tra đáp án và escape mọi chuỗi AI nếu hiển thị lên HTML ở giai đoạn sau.

Giai đoạn 2 chỉ xử lý **một lần gọi tối đa 20 câu**, tổng system+user message tối đa 120.000 ký tự. Bộ 501 câu từ giai đoạn 1 vẫn giữ đủ dữ liệu nhưng trả `limit_exceeded`, không cắt bớt hay tự chia lô. Chưa làm queue, retry, phục hồi batch hoặc kiểm soát đồng thời của endpoint. Khi tích hợp HTTP sau này phải dùng xác thực/ownership/work guard hiện có.

Deadline mặc định 60 giây; có thể truyền `timeoutMs` (1..60000) để kiểm thử. Provider hiện có hủy fetch thật qua AbortSignal. Custom provider phải tôn trọng signal; engine có thể ngừng chờ nhưng không thể ép dừng một provider tùy biến cố tình bỏ qua hủy.

Lỗi kết nối/HTTP/timeout giữ nguyên toàn bộ dữ liệu, trả mã lỗi an toàn. Không trả nguyên lỗi provider vì có thể chứa chi tiết nhạy cảm. Token khi lỗi/truncated có thể không đo được, không được hiểu `null` là 0 token.

## Kiểm thử và kết quả model thật

```sh
node --test tests/quiz-ai-engine.test.js
npm test
# Lệnh riêng có gọi API thật bằng cấu hình server hiện có:
node scripts/check-quiz-ai.js
```

`npm test` chỉ dùng mock/in-process HTTP fixtures, không gọi API AI bên ngoài. Live script dùng dữ liệu tổng hợp 20 câu ở `tests/fixtures/quiz-ai/ai-sample.json`, lưu report tại `artifacts/quiz-ai-phase2/`, không thay dữ liệu người dùng. Mỗi lần chạy sau này lưu một report riêng và một `live-report.json` mới nhất.

Hai lần chạy thực tế trong giai đoạn này dùng Gemini `gemini-3.5-flash-lite` từ cấu hình máy:

| Lần | Thời gian API+engine | Input / Output / Tổng token | Đúng với đáp án kiểm tra đã biết | Để chưa xác định ở câu thiếu dữ kiện |
|---|---:|---:|---:|---:|
| 1 | 4.218 giây | 2.675 / 1.653 / 4.328 | 15/16 | 3/4 |
| 2 | 4.457 giây | 2.720 / 1.673 / 4.393 | 15/16 | 4/4 |

Cả hai nhận đủ 20 đề xuất đúng schema. Câu hóa học có đáp án AI sai vẫn vượt qua kiểm tra cấu trúc ở lần 2; lời giải không có khẳng định nhãn đáp án rõ ràng để guard chữ cái phát hiện. **`success` không có nghĩa đáp án đúng**, chỉ có nghĩa kết quả vượt qua kiểm tra định dạng và các guard hiện có. Kết quả chỉ là một bộ mẫu nhỏ, không phải đánh giá chất lượng tổng quát. Không tiếp tục gọi nhiều lần để chọn một kết quả đẹp hơn.

Sau lần 1 đã bổ sung chặn đoán đáp án khi thiếu lựa chọn và chặn một số mâu thuẫn index/lời giải; các lỗi đó có mock regression test. Vẫn cần người dùng xác nhận tất cả đáp án. Chưa kiểm thử OpenAI thật, Ollama/Qwen/local, OCR, hay AI cho tài liệu hàng trăm câu ở giai đoạn này.
# Tiếp nối giai đoạn 3

Giới hạn 20 câu của một lần gọi AI vẫn giữ nguyên. Để xử lý nhiều lô qua hàng đợi có giới hạn, tiến độ và phục hồi, xem [README-LARGE.md](./README-LARGE.md). Phần dưới ghi nhận phạm vi giai đoạn 2.
