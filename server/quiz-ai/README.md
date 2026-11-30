# QuizAI Engine v1 — nền tảng giai đoạn 1

Schema giải đáp án tối giản: [hợp đồng mới, hồi quy và ngân sách đang chờ duyệt](README-SIMPLE-ANSWER-SCHEMA.md).

Answer Resolution & AI Reliability: [kết quả đã xác minh và phần còn chờ dữ liệu thực tế](README-RELIABILITY.md).

Tự động đề xuất và xác nhận hàng loạt: [cách dùng, lưu chống trùng và kiểm thử](README-BULK.md).

Generalization & Robustness: [báo cáo điều tra, kiểm thử đa dạng và giới hạn](GENERALIZATION.md).

Giai đoạn 4: [tích hợp website localhost và hướng dẫn thử](README-WEBSITE.md).

Giai đoạn 3.1: [trích xuất đáp án và smart routing](./README-ANSWERS.md), độc lập với website.

Phần AI độc lập của giai đoạn 2 được mô tả tại [README-AI.md](README-AI.md). Các hàm và hợp đồng giai đoạn 1 bên dưới vẫn được giữ nguyên.

Module CommonJS độc lập, dùng Node.js và thư viện đang có. Không được gắn vào route, giao diện, database hoặc Gemini/OpenAI ở giai đoạn này. Không sửa parser đang phục vụ luồng nhập cũ.

## Cấu trúc

- `index.js`: hai đầu vào `processText()` và `processDocument()`, kiểm tra giới hạn và tổng hợp kết quả.
- `normalize.js`: làm sạch Unicode, xuống dòng, khoảng trắng, BOM và dấu định dạng Markdown; bảo vệ các khối LaTeX/code đã đóng cặp.
- `detect.js`: phân đoạn theo Câu/Cau/Question/Q hoặc số đầu dòng, giữ cả khối chưa đủ dữ liệu.
- `parse.js`: tách lựa chọn và đáp án có ghi trong nguồn; sắp lựa chọn theo A–D; tạo cảnh báo.

## Cách gọi

```js
const {processText, processDocument} = require('./server/quiz-ai');

const result = processText('Câu 1: Chọn số.\nA. Một\nC. Ba');
const fromFile = await processDocument({
  buffer: require('node:fs').readFileSync('de.docx'),
  fileName: 'de.docx'
});
```

`processText` nhận chuỗi, trả kết quả đồng bộ. `processDocument` nhận `Buffer` và tên file, trả Promise; không mở đường dẫn do người dùng gửi lên. TXT giải mã UTF-8 nghiêm ngặt; DOCX/PDF gọi lại `server/document-reader.js`, giữ cơ chế subprocess/timeout/kiểm tra ZIP hiện có. Không thêm package mới.

Giới hạn hiện tại: file 10 MB, văn bản 12 MB; bộ đọc hiện có giới hạn DOCX giải nén 32 MB và PDF 300 **trang**, không phải 300 câu. Module không đặt trần 300 câu. Kiểm thử có tài liệu 501 câu, gồm câu thiếu dữ liệu, qua cả chuỗi văn bản và DOCX thật.

## Dữ liệu trả về

Kết quả gồm `version`, `originalText`, `normalizedText`, `preamble`, `questions`, `issues`, `stats` và thêm `source` nếu đọc từ file.

Ví dụ trên thực sự tạo một câu có:

```json
{
  "id": "question-1",
  "sourceNumber": "1",
  "prompt": "Chọn số.",
  "options": ["Một", null, "Ba", null],
  "answerIndex": null,
  "answerSource": "not_provided",
  "answerStatus": "unconfirmed",
  "confirmed": false,
  "requiresReview": true,
  "completeness": "incomplete",
  "issues": [
    {"code": "MISSING_OPTION", "label": "B"},
    {"code": "MISSING_OPTION", "label": "D"},
    {"code": "MISSING_ANSWER"}
  ]
}
```

Đây là phần trích của đối tượng đầy đủ. Các trường đối chiếu trong mỗi câu:

- `sourceText`: nguyên đoạn trích từ `originalText`, không trim hoặc sửa ký tự.
- `sourceRange`: `[start,end)` theo chỉ số UTF-16 trong `originalText`, không phải byte offset trong file.
- `normalizedText`: đoạn đã làm sạch, vẫn gồm số câu.
- `contentText`: đoạn đã làm sạch và bỏ nhãn/số đầu câu; dùng làm hệ quy chiếu cho `contentRange` của các token.
- `detectedOptions`: mọi lựa chọn phát hiện được, gồm cả nhãn trùng hoặc E–H; chưa được gộp hay loại bỏ.
- `choices`: bốn nhãn A–D, mỗi nhãn có `text`; thiếu, rỗng hoặc trùng nhãn thì `text: null`. `options` là bốn giá trị tương ứng, không chèn phương án giả.
- `sourceAnswers`: các dấu đáp án và nhãn thực sự có trong nguồn. Nhiều nhãn mâu thuẫn, đáp án ngoài A–D hoặc trỏ vào lựa chọn thiếu/rỗng/trùng đều để `answerIndex: null`.
- `notes`: phần văn bản sau dấu đáp án, để tránh trộn giải thích vào lựa chọn cuối.

Luôn có thể ghép `preamble + questions.map(q => q.sourceText).join('')` để thu lại chính xác `originalText`. Văn bản chỉ có khoảng trắng được giữ trong `preamble`, trả danh sách rỗng và `EMPTY_DOCUMENT`.

`complete` chỉ có nghĩa đủ cấu trúc và đọc được đáp án nguồn, **không** chứng minh đáp án đúng. Mọi câu đều `confirmed: false`, `requiresReview: true`. Không suy luận đáp án, không gọi AI, không tự xác nhận.

## Các cảnh báo

`MISSING_PROMPT`, `MISSING_OPTION`, `EMPTY_OPTION`, `MISSING_ANSWER`, `DUPLICATE_OPTION`, `EXTRA_OPTIONS`, `INVALID_ANSWER_LABEL`, `ANSWER_WITHOUT_OPTION`, `CONFLICTING_ANSWERS`, `MULTIPLE_ANSWER_MARKERS`, `OPTION_ORDER_NORMALIZED`, `TEXT_AFTER_ANSWER`, `NUMBERED_BOUNDARY`, `INLINE_QUESTION_BOUNDARY`, `UNNUMBERED_BLOCK`, `REPEATED_QUESTION_NUMBER`.

Các nhãn A./A)/A:/(A)/A - được nhận diện ở cùng dòng hoặc khác dòng; nhãn chữ thường được chuẩn hóa. Dấu đáp án hỗ trợ Đáp án/Dap an/Answer, có thể kèm đúng/correct; dấu đáp án cùng dòng phải có dấu phân cách `:`, `=` hoặc `-` để giảm nhầm với lời dẫn. Các câu đánh số lại theo chương không bị loại bỏ.

## Giới hạn đã biết / chưa triển khai

- Đây là nhận diện theo quy tắc, chưa có AI. Số thứ tự trong danh sách, câu nhắc đến “Câu 2:” và chữ A./B. trong văn xuôi vẫn có thể bị coi là ranh giới. Cần người kiểm tra; không coi kết quả là bộ đề đã xác nhận.
- Văn bản không đánh số câu được giữ thành một khối cần kiểm tra, chưa tự phân đoạn theo ngữ nghĩa.
- Chưa nối câu hỏi với bảng đáp án cuối tài liệu, tự nhận đúng/sai qua màu/gạch chân, đoán lựa chọn hay giải đề. Không xử lý tự động đáp án diễn đạt tự do hoặc nhãn lựa chọn thiếu dấu phân cách.
- Chưa phân biệt chắc chắn tiêu đề chương, phần giải thích và văn bản hai cột xen giữa các lựa chọn. Giữ nguồn để giai đoạn sau đối chiếu.
- PDF scan/ảnh chưa có OCR. Ảnh, bố cục bảng/hai cột và Word Equation có thể không có trong văn bản mà bộ đọc hiện tại trích được. `originalText` là văn bản **sau trích xuất**, không thay thế file gốc; caller phải giữ file gốc nếu cần đối chiếu hình ảnh/bố cục.
- Chỉ bảo vệ công thức có delimiter LaTeX đã đóng cặp và code có backtick; không chuyển ảnh/công thức Word sang LaTeX hay sửa công thức lỗi.
- TXT không phải UTF-8, file mã hóa/hỏng hoặc quá giới hạn sẽ báo lỗi thay vì tiếp tục với văn bản bị hỏng.
- Chưa có API, giao diện, xử lý nền hàng đợi hay lưu database. Đầu ra có `null` và cảnh báo, không gửi trực tiếp vào API lưu câu hỏi cũ; cần bước kiểm tra/adapter ở giai đoạn sau.

## Kiểm thử

```sh
node --test tests/quiz-ai.test.js
npm test
```

Dữ liệu mẫu có sẵn tại `tests/fixtures/quiz-ai/raw-mixed.txt`; bộ 501 câu được tạo xác định trong test. Các file DOCX/PDF thử nghiệm dùng lại `tests/document-fixtures.js`, đọc bằng thư viện thật, không mô phỏng kết quả trích xuất.
# Tài liệu các giai đoạn

Phần dưới mô tả nền tảng giai đoạn 1. Xử lý AI theo lô lớn, hàng đợi và phục hồi ở giai đoạn 3 được mô tả tại [README-LARGE.md](./README-LARGE.md).
