# Generalization & Robustness — báo cáo kiểm chứng

## Phạm vi và nguyên nhân

Đã điều tra đúng `D:\giao trinh NAM 2\HK1\tieng anh 2\ta 2\REVIEW UNIT 7 dich-S.docx`. SHA256 trước/sau không đổi: `221e1be15d6d1ac12bf2380f0f2fbf3947b7cc6bd73885d6142938aca60d6de7`.

Ba nguyên nhân đã tái hiện bằng dữ liệu trung gian:

1. Bộ nhận diện cũ yêu cầu toàn bộ run của phương án cùng định dạng. Phương án chỉ tô một phần, còn bản dịch trong ngoặc không tô, bị bỏ sót.
2. Một số lựa chọn dùng đánh số tự động Word. Nhãn nằm trong XML numbering chứ không nằm trong text; reader chưa mở rộng chúng. Nhãn chữ trong lời chú thích cũng có thể bị hiểu nhầm thành lựa chọn.
3. Giao diện chủ yếu hiển thị đáp án nguồn rõ ràng hoặc đề xuất AI; bằng chứng định dạng nằm trong chi tiết, nên khi AI không khả dụng người dùng không thấy gợi ý ở phần chính.

Baseline: 54 khối ứng viên, 36 khối đủ lựa chọn, 28 khối có bằng chứng định dạng. Sau sửa: 64 khối giữ lại, gồm **49 câu trắc nghiệm đủ lựa chọn và 15 khối tự luận/chưa hỗ trợ**, cùng 6 đoạn nội dung ngoài câu hỏi. Có 49 câu có gợi ý định dạng, **0 đáp án nguồn tường minh**. Không đồng nhất 64 khối với 64 câu trắc nghiệm, không coi gợi ý định dạng là đáp án chắc chắn.

Lượt điều tra này dùng provider mock lỗi có chủ đích để kiểm tra phục hồi: 3 request mock, **0 request API thật**. Vì vậy không kết luận provider thật đang lỗi quota hay cấu hình. Chú thích cần hiểu ngữ nghĩa vẫn có thể còn nguyên khi AI không chạy.

## Kiến trúc

`advanced reader → document profiling → structured questions → answer evidence/patterns → smart routing → batch planner/queue → validator/merger → existing import adapter`

- `docx-numbering.js`: đọc numbering XML và định dạng kế thừa cơ bản, giữ metadata vị trí; không sửa dữ liệu gốc.
- `document-profile.js`: nhận diện nhãn chữ, nhãn số, đánh số Word, chương/phần, bố cục, công thức, code, đọc hiểu và nội dung ngoài trắc nghiệm.
- `structured-questions.js`: tái sử dụng parser/normalizer, ánh xạ vị trí phương án về nguồn; giữ các khoảng ngoài câu hỏi trong `retainedContent`.
- `format-patterns.js`: đối chiếu phần được đánh dấu với nền định dạng và quy luật lặp theo phần; kiểm tra bằng chứng độc lập từ đáp án tường minh. Bằng chứng mâu thuẫn vẫn được giữ để người dùng xem.
- Smart routing tiếp tục dùng batch planner, queue giới hạn đồng thời, retry, hủy và merger hiện có. Không đưa câu đủ dữ liệu và đáp án nguồn rõ ràng đi giải lại.
- UI hiện tại bổ sung dòng gợi ý định dạng, ngữ cảnh chung và nội dung giữ lại; không thiết kế lại. Không tự chọn hoặc xác nhận đáp án. Lỗi đọc tài liệu được phân biệt với lỗi AI sau khi đã đọc thành công.

Không có quy tắc theo tên file, môn học, đáp án hay một màu cố định. Các trường hợp chưa chắc chắn được giữ để kiểm tra. Nội dung trong ngoặc không bị xóa hàng loạt; công thức có delimiter và code có fence được bảo vệ.

Word outline level 9 là body text, không phải tiêu đề: [Microsoft Open XML](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.outlinelevel?view=openxml-3.0.1).

## Kiểm thử và đo lường

Toàn bộ `npm test`: **129/129 đạt**, 0 bỏ qua, khoảng 35 giây trong lần chạy được lưu. Không dùng API thật. Các bài trình duyệt chạy ứng dụng và upload thật với Google/AI mock, SQLite tạm riêng.

Tập phát triển và tập đánh giá có nội dung/gold riêng, mỗi tập 18 câu độc nhất, được xuất sang các định dạng phù hợp. Hash tập đánh giá đã khóa: `e89a1bcfd1b37dc2c423d0b452d18960ce317e579fc1f39e139f1b197fc13ed4`.

| Nhóm đánh giá | Quan sát qua định dạng | Phương án đúng | Đáp án tường minh đúng | Nội dung câu khớp | Request mock |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mạng / hệ điều hành | 9 | 24/24 | 6/6 | 9/9 | 0 |
| Lý thuyết dài | 9 | 24/24 | 3/3 | 7/9 | 3 |
| Đánh dấu một phần, màu khác tập phát triển | 6 | 24/24 | 0/0 | 6/6 | 2 |
| Khoa học, công thức, ngoặc | 9 | 24/24 | 6/6 | 8/9 | 0 |
| Định dạng trang trí và đáp án rõ ràng | 6 | 24/24 | 6/6 | 6/6 | 0 |
| Đọc hiểu / code | 6 | 16/16 | 4/4 | 6/6 | 0 |

Tổng: nhận diện số câu/ranh giới 45/45; phương án 136/136; đáp án nguồn tường minh 25/25, không bỏ sót trong mẫu này; gợi ý định dạng 3/3, không nhận nhầm trong mẫu. Nội dung câu khớp **42/45 (93,33%)**: DOCX/TXT 36/36, PDF 6/9. Ba câu PDF có dòng dài vượt bề rộng trang, phần text không đầy đủ sau trích xuất. Không che giấu sai lệch này bằng cách đổi dữ liệu đánh giá.

Tỷ lệ bảo toàn text **sau reader** là 100% theo hợp của khoảng nguồn câu hỏi và khoảng giữ lại; không phải cam kết bảo toàn mọi nội dung của file nhị phân, ảnh hay PDF. Tất cả kết quả vẫn cần người dùng xác nhận.

Lần đánh giá đầu phát hiện phép so sánh tần suất màu bị đảo chiều, bỏ sót 3 dấu định dạng. Đã sửa phép so sánh tổng quát và thêm property test với các bảng màu khác; không sửa gold hoặc thêm ngoại lệ cho màu đánh giá. Báo cáo đầu vẫn được giữ. Kết quả cuối là bằng chứng hồi quy trên tập tổng hợp nhỏ đã được xem xét, không phải chứng minh độc lập mù hoặc cam kết xử lý mọi tài liệu.

### Tài liệu lớn: nửa số câu có đáp án nguồn rõ ràng

| Số câu | Định dạng | Request mock sau routing | Thời gian đo (ms) |
| ---: | --- | ---: | ---: |
| 300 | TXT | 8 | 193 |
| 300 | DOCX | 8 | 463 |
| 501 | TXT | 13 | 401 |
| 501 | DOCX | 13 | 1674 |
| 1000 | TXT | 25 | 4374 |
| 1000 | DOCX | 25 | 7028 |

Đối chiếu gửi tất cả với tối đa 20 câu/lô cần ít nhất 15, 26, 50 request tương ứng. Đây là đo mock trong môi trường kiểm thử có tải, không dự đoán độ trễ hoặc chi phí provider thật. Các mẫu giữ đủ câu, thứ tự, lựa chọn và nội dung nguồn. Đã kiểm tra lại lỗi lô, hủy, giới hạn đồng thời và kết quả một phần. Queue cập nhật thời điểm dispatch thực tế để giữ khoảng cách request khi event loop bị tải.

## File trong phạm vi thay đổi này

Mới: `server/quiz-ai/{docx-numbering,document-profile,structured-questions,format-patterns}.js`, báo cáo này; `scripts/{evaluate-quiz-ai,inspect-quiz-document,capture-quiz-document}.js`; `tests/{generalization-fixtures,quiz-ai-generalization.test,quiz-ai-evaluation.test}.js`; bộ dữ liệu `tests/fixtures/quiz-ai/generalization-{dev,eval,eval-manifest}.json`.

Cập nhật trong module: `advanced-worker.js`, `docx-layout.js`, `answer-extraction.js`, `parse.js`, `smart-routing.js`, `batch-planner.js`, `large-document.js`, `task-queue.js`, `import-tasks.js`, `README.md`. Ngoài module: `public/smart-import.js`, `tests/smart-import-browser.test.js`, `package.json` (thêm test và giới hạn 4 tiến trình test). Các thay đổi cũ đã có trong workspace không thuộc báo cáo này. Không đổi database, không commit/push/deploy.

## Bằng chứng và cách thử

- [Baseline đúng file](../../artifacts/quiz-ai-generalization/original-baseline.json), [sau sửa](../../artifacts/quiz-ai-generalization/original-after.json), [log test](../../artifacts/quiz-ai-generalization/tests.txt).
- [Ảnh desktop](../../artifacts/quiz-ai-phase4/generalization-real-file-desktop.png), [ảnh mobile](../../artifacts/quiz-ai-phase4/generalization-real-file-mobile.png), [kết quả trình duyệt](../../artifacts/quiz-ai-generalization/browser.json).
- Các báo cáo từng nhóm và tài liệu lớn nằm tại `artifacts/quiz-ai-generalization/` (artifact được Git ignore).

Mở `http://localhost:3000`, vào nhập tài liệu thông minh và **tải lại file thành tác vụ mới**. Tác vụ cũ không tự chạy lại theo thuật toán mới. Kiểm tra gợi ý nguồn, dữ liệu gốc, nội dung giữ lại và xác nhận thủ công. Ảnh trên dùng AI mock lỗi: chứng minh gợi ý vẫn hiển thị khi AI lỗi, không chứng minh AI thật đã làm sạch hoặc suy luận thành công.

## Giới hạn còn lại

- Không OCR PDF scan. PDF không đảm bảo đủ định dạng, thứ tự nhiều cột hoặc phần ngoài trang. Công thức dạng ảnh/Word Equation, footnote và ảnh chưa được chuyển đổi đầy đủ.
- Word numbering phức tạp, Roman, template ghép nhiều cấp, liên kết numbering style hoặc theme/conditional style có thể chưa suy ra chắc chắn; giữ cảnh báo/manual review.
- Danh sách số mơ hồ, code không có fence, câu tự luận và trên bốn lựa chọn được giữ để kiểm tra; không tự bịa phương án. Quy tắc không thể hiểu mọi bố cục.
- Định dạng lặp không chứng minh đáp án đúng. File thực tế chưa có gold gán nhãn độc lập, nên không báo độ chính xác đáp án nguồn cho file đó.
- AI lỗi vẫn trả câu và bằng chứng nguồn; làm sạch ngữ nghĩa và suy luận cần provider hoạt động. Chưa benchmark AI thật trong giai đoạn này.
- Hàng đợi/tác vụ nằm trong bộ nhớ một tiến trình, có thời hạn; không tự phục hồi sau restart, không đảm bảo quota toàn cục giữa nhiều server.

Dừng triển khai để người dùng kiểm tra localhost trước bước tiếp theo.
