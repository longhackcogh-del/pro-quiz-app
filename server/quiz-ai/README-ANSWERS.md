# QuizAI Engine — giai đoạn 3.1

Độc lập với website: chưa có endpoint, chưa đổi frontend/database, không tự xác nhận đáp án. Entry point cũ giữ nguyên; `createLargeDocumentProcessor` mặc định không bật smart routing. Không commit/push/deploy.

## Kiến trúc và sử dụng

```text
processAdvancedDocument / processSmartText
  → text + layout, chương/phần, vị trí
createSmartDocumentProcessor.process
  → trích xuất bằng chứng đáp án → phân luồng
  → tìm ngữ cảnh trên toàn tài liệu trước khi lọc
  → local hoặc Batch Planner → Task Queue giai đoạn 3
  → validator → Progress Tracker + Result Merger hiện có
```

```js
const {processAdvancedDocument, createSmartDocumentProcessor} = require('./server/quiz-ai');
const input = await processAdvancedDocument({buffer, fileName: 'de.docx', signal});
const processor = createSmartDocumentProcessor({provider}); // provider hiện có
const result = await processor.process(input, {signal, onProgress});
// Phục hồi chủ động, dùng đúng input/snapshot/cấu hình ban đầu:
const recovered = await processor.resume(input, result, {signal, onProgress});
```

Không xây lại queue/merger. Merger chỉ ghép `.ai`; ID, thứ tự, dữ liệu gốc và bằng chứng được giữ. Ghép đáp án theo scope chương/phần + số câu. Trùng số trong cùng scope hoặc tham chiếu chương còn nhiều phần phù hợp: báo mơ hồ, không ghép tùy ý.

## Reader nâng cao

DOCX: đọc ZIP bằng yauzl và XML bằng `@xmldom/xmldom` (đã có trong cây mammoth, nay khai báo phụ thuộc trực tiếp). Không sửa reader/worker cũ.

Giữ text/range UTF-16, paragraph/run, style chain, direct properties, bold/italic/underline, color/highlight/run background, paragraph/cell properties, nguyên styles XML, hàng/cột/ô và chapter/part headings. Vị trí là offset/cấu trúc XML, không phải tọa độ trang Word.

Kế thừa: defaults → table style cơ bản → paragraph styles → character styles → direct formatting. Bold/italic trong style dùng toggle; direct run là giá trị tuyệt đối. Tham chiếu Microsoft: [RunProperties](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.runproperties?view=openxml-3.0.1), [Bold](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.bold?view=openxml-3.0.1).

Theme/conditional table styling chưa resolve: giữ thông tin/cảnh báo, không dùng run không chắc chắn làm bằng chứng định dạng. PDF chỉ lấy text theo trang/dòng/offset bằng pdf-parse; không suy đoán bold/màu/gạch chân/bảng từ text. PDF không có text có cảnh báo cần OCR; chưa có OCR.

Worker riêng: 15 giây, heap 192 MiB; file 10 MiB, DOCX giải nén tổng 32 MiB/2.000 entry, PDF 300 trang, text 12 MiB, layout JSON 24 MiB. Chặn XML DTD/entity. AbortSignal dừng worker trước khi trả lỗi. `originalText` là text sau trích xuất, không thay thế file nhị phân; caller cần giữ file gốc để đối chiếu ảnh/công thức/bố cục.

## Bằng chứng và phân luồng

`answerEvidence.items[]`: `type`, `strength`, index 0..3, `rawText`, `location`, style nếu có. `resolvedIndex` chỉ có khi bằng chứng rõ ràng đồng nhất, không mâu thuẫn; vẫn `requiresReview:true`. Không sửa `answerIndex`, `confirmed`, `answerStatus` nguồn.

Hỗ trợ đáp án dưới câu; compact keys trong vùng có tiêu đề đáp án; bảng ngang/dọc/nhiều cặp cột, từng chương/phần. Key không ghép được giữ ở `answerExtraction.unmatched`. Câu thiếu đáp án trong bảng vẫn còn và được phân luồng tiếp.

Định dạng và dấu ✓/✔/☑/★/* chỉ là bằng chứng suy ra, không tự thành đáp án rõ ràng. Style đồng phục các phương án hoặc chỉ nhãn không được coi là đáp án. Nhiều lựa chọn có tín hiệu hoặc bảng A nhưng định dạng B được giữ để kiểm tra.

| Mode | AI | Hành vi |
| --- | --- | --- |
| source_ready | Không | Đủ, sạch, đáp án nguồn rõ ràng |
| clean_only | Có | Chỉ làm sạch; guard bắt `answer.index:null`, không giải lại |
| infer_answer | Có | Suy luận theo guard cũ, phải duyệt |
| repair_options | Có | Không bịa distractor; có nguồn thì không giải lại |
| conflict_review | Không | Giữ bằng chứng và yêu cầu kiểm tra |
| insufficient_data | Không | Thiếu prompt hoặc reader báo mất ảnh/equation/symbol liên quan |

“Còn thô” hiện dựa trên whitespace ngang bất thường, tab/ký tự ẩn, thứ tự lựa chọn đã chuẩn hóa và văn bản sau đáp án, chưa đánh giá mọi lỗi ngữ nghĩa. Chưa có thao tác riêng gọi AI giải thích câu mâu thuẫn. Thiếu dữ kiện ngầm không có dấu vết trong nguồn có thể chưa phát hiện được.

## Ví dụ DOCX thực tế

Fixture `tests/fixtures/quiz-ai/answers-formatting.docx`: 13 câu, 3 chương, có phần A/B.

- Câu 1/chương 1: A đậm → `format_bold`, strength `formatting`, `resolvedIndex:null`, không tự chọn A.
- Câu 6/chương 1: bảng A (`table-0`, row 1, cell 1); B đậm (paragraph 28) → conflict, `resolvedIndex:null`, `conflict_review`, không gọi AI.
- Câu 1/chương 2, ID `question-10`: bảng B → `answer_table`, strength `explicit`, `resolvedIndex:1`, `source_ready`; vẫn `confirmed:false`, `answerIndex:null`.
- Key 999 không có câu tương ứng → unmatched kèm vị trí.

Đầu ra đầy đủ: `artifacts/quiz-ai-phase3.1/mock-routing.json` (artifact local, gitignore).

## Tiến độ và phục hồi

Callback thêm `sourceAnswerQuestions` (nguồn rõ ràng không xung đột), `noAIQuestions` (xử lý tại chỗ, kể cả chờ duyệt), `aiRequiredQuestions`, `aiProcessedQuestions` (đã nhận/kiểm tra response, không tính lỗi vận chuyển như câu trả lời), `specialReviewQuestions` và `errorOrMissingQuestions`. Các nhóm có thể giao nhau.

`processedQuestions` gồm local và lô đã kết thúc; 100% không nghĩa là đáp án đúng/đã duyệt. Token không đo được là null. Ngữ cảnh tìm trước khi lọc nên bỏ qua câu đầu passage không làm mất passage của câu sau. Hủy/retry/cooldown/concurrency dùng queue cũ. Resume chỉ chạy lô chưa hoàn thành, giữ local evidence và AI thành công. Hàng đợi vẫn trong bộ nhớ, không tự phục hồi sau restart.

## Kiểm thử và benchmark mock

```sh
node --test tests/quiz-ai-answers.test.js
npm test
node scripts/benchmark-quiz-ai-routing.js
```

Toàn bộ **95/95 đạt**: 67 cũ + 28 mới. Có DOCX thật 300/501/1.000 câu, PDF thật, XML/DTD, style, scope, hủy/resume và tiến độ. Có regression giữ câu hỏi trong bảng chứa từ “Answer”, tránh nhầm bảng câu hỏi thành bảng đáp án. Fixture được đọc bằng reader nâng cao và mammoth cũ. Script XSD OOXML riêng chưa chạy được do Python thiếu `lxml`; không tuyên bố đã qua schema validation/render Word.

Request đo bằng Mock Provider, không gọi API thật hoặc đo token tính phí:

| Câu | Trước | Sau: 100% nguồn sạch | Sau: khoảng 50% cần AI | Sau: 100% cần AI |
| ---: | ---: | ---: | ---: | ---: |
| 300 | 15 | 0 | 8 | 15 |
| 501 | 26 | 0 | 13 | 26 |
| 1000 | 50 | 0 | 25 | 50 |

Không suy rộng tốc độ mock thành tốc độ model. Nội dung thô hoặc context lớn có thể cần thêm lô.

## Giới hạn

- Không chứng minh đáp án đúng về chuyên môn. Nguồn có thể sai; màu để nhấn mạnh thuật ngữ có thể bị nhận nhầm là tín hiệu định dạng. Vì vậy định dạng chỉ là bằng chứng suy ra.
- Ô gộp trong bảng đáp án được cảnh báo thay vì đoán. Header lạ, nhiều câu/ô, bảng lồng phức tạp, scope không rõ có thể không ghép được; không tự điền đáp án thiếu.
- Chương/phần nhận diện chủ yếu qua Chapter/Chương/Part/Phần/Section hoặc outline; tiêu đề tùy ý và numbering Word tự động chưa xử lý hoàn chỉnh.
- Chưa resolve theme, conditional table formatting, numbering styles, font symbol, ảnh và Word Equation. Câu mất ảnh/equation/symbol được giữ để kiểm tra. Header/footer/footnote/endnote/comment không nhập vào luồng chính.
- PDF chưa suy ra bảng từ tọa độ, chưa OCR/style; text nhiều cột có thể sai thứ tự đọc. Không giả định PDF bảo toàn định dạng.

## File giai đoạn 3.1

Mới: `server/quiz-ai/advanced-reader.js`, `advanced-worker.js`, `docx-layout.js`, `answer-extraction.js`, `smart-routing.js`, `smart-document.js`, `README-ANSWERS.md`; `tests/quiz-ai-answer-fixtures.js`, `tests/quiz-ai-answers.test.js`, `tests/fixtures/quiz-ai/answers-formatting.docx`; `scripts/benchmark-quiz-ai-routing.js`.

Sửa: `server/quiz-ai/index.js`, `batch-planner.js`, `large-document.js`, `progress-tracker.js`, `ai-prompts.js`, `answer-engine.js`, liên kết README; `package.json`, `package-lock.json`. `task-queue.js`, `result-merger.js`, frontend, database, reader cũ không bị sửa bởi giai đoạn 3.1.
