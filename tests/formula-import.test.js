const test=require('node:test');
const assert=require('node:assert/strict');
const {parseQuizText}=require('../server/parser');
test('Numeric prose and decimal choices are not question boundaries',()=>{
  for(const labelled of [true,false]){
    const text=[1,2].map(n=>`${labelled?'Câu ':''}${n}${labelled?':':'.'} Các giá trị 6, 2, 1, 5. Tính kết quả với mức 2, 1, 4, 3.\nA. 5.5\nB. 4.0\nC. 6.75\nD. 1.75\nĐáp án: C`).join('\n\n');
    const result=parseQuizText(text);
    assert.equal(result.totalBlocks,2);assert.equal(result.invalid.length,0);
    for(const q of result.questions){assert.ok(q.prompt.includes('6, 2, 1, 5.'));assert.deepEqual(q.options,['5.5','4.0','6.75','1.75']);assert.equal(q.answerIndex,2);}
  }
});

test('Common question numbering, inline options and scientific data retain their structure',()=>{
  for(const prefix of ['Câu 1:','Question 1:','1.','1)','1:']){
    const second=prefix.replace('1','2');
    const result=parseQuizText(`${prefix} Giá trị 3.14, 1,75 và 6, 2, 1, 5. Giữ đơn vị m/s².\nA. 0.25 B. 1,75 C. H₂SO₄ D. 10⁻³\nĐáp án: B\n${second} Tính \\(x^2 + 1\\)\nA) 2.5\nB) 3.5\nC) 4.5\nD) 5.5\nĐáp án: A`);
    assert.equal(result.questions.length,2,prefix);assert.equal(result.invalid.length,0,prefix);
    assert.deepEqual(result.questions[0].options,['0.25','1,75','H₂SO₄','10⁻³']);
    assert.ok(result.questions[0].prompt.includes('6, 2, 1, 5.'));
    assert.equal(result.questions[1].prompt,'Tính \\(x^2 + 1\\)');
  }
});

test('Malformed questions remain available for review and missing answers are not invented',()=>{
  const result=parseQuizText('Câu 1: Thiếu lựa chọn\nA. Một\nB. Hai\nCâu 2: Chưa có đáp án\nA. 1\nB. 2\nC. 3\nD. 4');
  assert.equal(result.totalBlocks,2);assert.equal(result.invalid.length,1);assert.equal(result.questions.length,1);
  assert.ok(result.invalid[0].sourceText.includes('Thiếu lựa chọn'));
  assert.equal(result.questions[0].answerIndex,null);assert.equal(result.questions[0].answerSource,'not_provided');
});
test('Markdown STEM questions preserve formulas and separate answer markers',()=>{
  const text=String.raw`**Câu 1:** Đạo hàm của \(y=\ln(x^2+1)\) là:
- A. \(\frac{1}{x^2+1}\)
- B. \(\frac{2x}{x^2+1}\)
- C. \(x\)
- D. \(2\)
- **Đáp án đúng: B.**
**Môn Vật lý**
**Câu 2:** Cho \(x=5\cos(10\pi t+\frac{\pi}{3})\), giá trị \(0.2\) là:
A. \(0.2\)
B. \(1\)
C. \(5\)
D. \(10\)
Đáp án: A
Câu 3: Cân bằng \(\ce{Fe + O2 -> Fe3O4}\):
A. \(3:2:1\)
B. \(2:3:1\)
C. \(3:4:1\)
D. \(4:3:2\)
Đáp án đúng: A`;
  const result=parseQuizText(text);assert.equal(result.invalid.length,0);assert.equal(result.questions.length,3);
  assert.deepEqual(result.questions.map(q=>q.answerIndex),[1,0,0]);
  assert.equal(result.questions[0].options[1],String.raw`\(\frac{2x}{x^2+1}\)`);
  assert.ok(result.questions[1].prompt.includes(String.raw`\(0.2\)`));
  assert.ok(result.questions[2].prompt.includes(String.raw`\ce{Fe + O2 -> Fe3O4}`));
  assert.ok(!result.questions[0].options.some(text=>/Đáp án|FORMULATOKEN/.test(text)));
});
test('Double escaped delimiters, Unicode and numbers remain intact',()=>{
  const result=parseQuizText(String.raw`Câu 1: Tính \\(x^2\\) với α ≤ β và H₂SO₄:
A. 123456789
B. ±∞
C. √2
D. ΔE
Đáp án đúng: D`);
  assert.equal(result.questions.length,1);assert.equal(result.questions[0].prompt,String.raw`Tính \(x^2\) với α ≤ β và H₂SO₄:`);
  assert.deepEqual(result.questions[0].options,['123456789','±∞','√2','ΔE']);
});
