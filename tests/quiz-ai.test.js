const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {processText,processDocument}=require('../server/quiz-ai');
const {normalizeText}=require('../server/quiz-ai/normalize');
const {docx,pdf}=require('./document-fixtures');
const has=(question,code)=>question.issues.some(issue=>issue.code===code);
const sample=fs.readFileSync(path.join(__dirname,'fixtures/quiz-ai/raw-mixed.txt'),'utf8');

test('QuizAI retains every raw question, missing data and ambiguous source answers',()=>{
 const result=processText(sample);assert.equal(result.originalText,sample);assert.equal(result.questions.length,7);assert.ok(result.preamble.includes('ÔN TẬP'));
 assert.equal(result.preamble+result.questions.map(question=>question.sourceText).join(''),sample);
 for(const question of result.questions){assert.equal(sample.slice(question.sourceRange.start,question.sourceRange.end),question.sourceText);assert.equal(question.confirmed,false);assert.equal(question.requiresReview,true);assert.equal(question.answerStatus,'unconfirmed');}
 const [one,two,three,four,five,six,seven]=result.questions;
 assert.deepEqual(one.options,['Hà Nội','Đà Nẵng','Huế','Hải Phòng']);assert.equal(one.answerIndex,0);
 assert.deepEqual(two.options,['Có dữ liệu',null,'Vẫn phải giữ lựa chọn C',null]);assert.equal(two.answerIndex,null);assert.ok(has(two,'MISSING_OPTION'));assert.ok(has(two,'MISSING_ANSWER'));
 assert.deepEqual(three.options,['One','Two','Three','Four']);assert.equal(three.answerIndex,2);assert.ok(has(three,'OPTION_ORDER_NORMALIZED'));
 assert.ok(four.prompt.includes(String.raw`\(y=\ln(x^2+1)\)`));assert.equal(four.options[1],String.raw`\(\frac{2x}{x^2+1}\)`);assert.equal(four.options[3],'12345678901234567890');
 assert.equal(five.detectedOptions.length,5);assert.equal(five.options[0],null);assert.equal(five.answerIndex,null);assert.ok(has(five,'DUPLICATE_OPTION'));
 for(const option of one.detectedOptions)assert.ok(one.contentText.slice(option.contentRange.start,option.contentRange.end).startsWith(option.marker));
 assert.equal(six.answerIndex,null);assert.ok(has(six,'CONFLICTING_ANSWERS'));assert.deepEqual(six.sourceAnswers.map(answer=>answer.label),['A','D']);
 assert.equal(seven.prompt,'');assert.deepEqual(seven.options,[null,null,null,null]);assert.ok(has(seven,'MISSING_PROMPT'));
 assert.equal(result.stats.totalQuestions,7);
});

test('Cleaning preserves math, code, Unicode and raw input byte-for-byte as text',()=>{
 const raw='\ufeff**Câu 1:**\r\n- A. Hà\u00a0Nội\t\t đẹp\r\nB. Hai\r\nC. Ba\r\nD. Bốn\r\nĐáp án: A';
 const result=processText(raw);assert.equal(result.originalText,raw);assert.equal(result.questions.length,1);assert.equal(result.questions[0].options[0],'Hà Nội đẹp');assert.ok(!result.normalizedText.includes('\r'));
 const formula=String.raw`\[\begin{matrix}1. & A. \\ 2. & B.\end{matrix}\]`;
 const text=String.raw`Câu 1: Tính ${formula} và \(x^2\) là gì?
A. $0.2$ B. 0.1 C. H₂SO₄ D. α ≤ β
Đáp án: A`;
 const parsed=processText(text);assert.equal(parsed.questions.length,1);assert.ok(parsed.questions[0].prompt.includes(formula));assert.ok(parsed.questions[0].prompt.includes(String.raw` và \(x^2\) là`));assert.equal(parsed.questions[0].options[0],'$0.2$');
 assert.equal(normalizeText(String.raw`x**2 + y**2`),String.raw`x**2 + y**2`);
 const code='Câu 1: Giữ `Question 99: A. fake` trong nội dung.\nA. `B. literal` B. Hai C. Ba D. Bốn';
 assert.equal(processText(code).questions.length,1);assert.equal(processText(code).questions[0].options[0],'`B. literal`');
 assert.equal(processText(raw.normalize('NFD')).questions.length,1);
 const collision='\0QUIZAI_0\0 '+String.raw`\(x\)`;assert.equal(normalizeText(collision),collision);
 const malformed='Câu 1: '+String.raw`\(`.repeat(4000);assert.equal(processText(malformed).originalText,malformed);
});

test('Numbered, inline, repeated and unnumbered blocks are retained without fabricating answers',()=>{
 const text='1. Giá 1.5 USD và mã 2026.11.29\nA. $5 B. $6 C. $7 D. $8\nĐáp án: D\n2) Câu thiếu lựa chọn\nCâu 1: Bộ khác A. Một B. Hai C. Ba D. Bốn Câu 2: Câu cuối';
 const result=processText(text);assert.equal(result.questions.length,4);assert.deepEqual(result.questions[0].options,['$5','$6','$7','$8']);assert.equal(result.questions[0].answerIndex,3);assert.ok(has(result.questions[0],'NUMBERED_BOUNDARY'));assert.ok(has(result.questions[2],'REPEATED_QUESTION_NUMBER'));assert.ok(has(result.questions[3],'INLINE_QUESTION_BOUNDARY'));
 const unnumbered=processText('Văn bản chưa đánh số, vẫn phải giữ lại.');assert.equal(unnumbered.questions.length,1);assert.equal(unnumbered.questions[0].prompt,'Văn bản chưa đánh số, vẫn phải giữ lại.');assert.ok(has(unnumbered.questions[0],'UNNUMBERED_BLOCK'));
 const invalid=processText('Câu 1: Có lựa chọn E\nA. Một B. Hai C. Ba D. Bốn E. Năm\nĐáp án: E').questions[0];assert.ok(has(invalid,'EXTRA_OPTIONS'));assert.ok(has(invalid,'INVALID_ANSWER_LABEL'));assert.equal(invalid.answerIndex,null);
 const noOption=processText('Câu 1: Thiếu D\nA. Một B. Hai C. Ba\nĐáp án: D').questions[0];assert.equal(noOption.answerIndex,null);assert.ok(has(noOption,'ANSWER_WITHOUT_OPTION'));
 const empty=processText(' \r\n');assert.equal(empty.questions.length,0);assert.equal(empty.originalText,' \r\n');assert.equal(empty.issues[0].code,'EMPTY_DOCUMENT');
 assert.throws(()=>processText(null),TypeError);
 assert.equal(processText('**Câu 1**\rChọn đáp án A theo yêu cầu của câu hỏi.\rA) Một\rB) Hai\rC) Ba\rD) Bốn\rCâu 2 — Câu chưa đủ').questions.length,2);
 const prose=processText('Câu 1: Hai đáp án nguồn đang mâu thuẫn.\nA. Một B. Hai C. Ba D. Bốn').questions[0];assert.ok(prose.prompt.includes('đáp án nguồn'));assert.equal(prose.sourceAnswers.length,0);
 for(const marker of ['A/B','A, C','B hoặc D']){const multiple=processText('Câu 1: Nhiều đáp án\nA. Một B. Hai C. Ba D. Bốn\nĐáp án: '+marker).questions[0];assert.equal(multiple.answerIndex,null);assert.ok(has(multiple,'CONFLICTING_ANSWERS'));}
 assert.equal(processText(String.raw`Câu 1: Chỉ có \(x=1\)`).questions[0].prompt,String.raw`Chỉ có \(x=1\)`);
});

function largeDocument(count=501){return Array.from({length:count},(_,index)=>{
 const number=index+1;
 return number%37===0?`Câu ${number}: Thiếu lựa chọn nhưng không được bỏ\nA. ${number}A\nC. ${number}C`:`Câu ${number}: Nội dung ${number}, số 0.25 và 12345678901234567890\nA. ${number}A B) ${number}B\nC: ${number}C\nD. ${number}D\nĐáp án: B`;
}).join('\n\n');}

test('501 questions including incomplete records survive text and real DOCX extraction',async()=>{
 const text=largeDocument();
 for(const result of [processText(text),await processDocument({buffer:await docx(text),fileName:'501-questions.DOCX'})]){
   assert.equal(result.questions.length,501);assert.equal(new Set(result.questions.map(question=>question.id)).size,501);assert.equal(result.questions.at(-1).sourceNumber,'501');
   assert.equal(result.questions.filter(question=>has(question,'MISSING_OPTION')).length,13);
   assert.equal(result.questions[0].options[1],'1B');assert.equal(result.questions.at(-1).options[1],'501B');
   assert.equal(result.preamble+result.questions.map(question=>question.sourceText).join(''),result.originalText);
 }
});

test('File entry point reuses real TXT/DOCX/PDF readers and rejects unreadable input',async()=>{
 const text='Question 1: Choose A. One B. Two C. Three D. Four\nAnswer: C';
 const txt=await processDocument({buffer:Buffer.from('\ufeff'+text),fileName:'quiz.txt'});assert.equal(txt.originalText,'\ufeff'+text);assert.equal(txt.questions[0].answerIndex,2);
 const result=await processDocument({buffer:pdf(text.replace('\n',' ')),fileName:'quiz.pdf'});assert.equal(result.questions.length,1);assert.equal(result.questions[0].answerIndex,2);assert.equal(result.source.extension,'.pdf');
 await assert.rejects(processDocument({buffer:Buffer.from('invalid Word'),'fileName':'bad.docx'}));
 await assert.rejects(processDocument({buffer:Buffer.from([0xff,0xff]),fileName:'bad.txt'}));
 await assert.rejects(processDocument({buffer:Buffer.from('text'),fileName:'bad.exe'}),/Chỉ hỗ trợ/);
 await assert.rejects(processDocument({buffer:Buffer.alloc(10*1024*1024+1),fileName:'large.txt'}),/10 MB/);
 assert.throws(()=>processText('x'.repeat(12*1024*1024+1)),/12 MB/);
});
