const {test}=require('node:test'),assert=require('node:assert/strict');
const {processSmartText,processAdvancedDocument,createSmartDocumentProcessor}=require('../server/quiz-ai');
const {createMockProvider}=require('../server/quiz-ai/providers');
const {renderText,renderDocx}=require('./generalization-fixtures');
const {reviewQuestion}=require('../server/quiz-ai/import-tasks');
const dev=require('./fixtures/quiz-ai/generalization-dev.json');
test('Missing punctuation in headers and individual option labels preserves all questions and decimals',()=>{
  const input=processSmartText('Câu 1: Chọn giá trị\nA. 1.25\nB. 2.5\nC 3.75\nD. 4.0\nCâu 2 Chọn giá trị khác\nA. Một\nB. Hai\nC. Ba\nD Bốn');
  assert.equal(input.questions.length,2);
  assert.deepEqual(input.questions[0].options,['1.25','2.5','3.75','4.0']);
  assert.deepEqual(input.questions[1].options,['Một','Hai','Ba','Bốn']);
  assert.ok(input.questions.every(q=>!q.confirmed&&q.answerIndex===null));
  const ambiguous=processSmartText('Question 1: Discuss\nA value is a variable.\nB. One\nC. Two');
  assert.equal(ambiguous.questions[0].options[0],null,'Do not recover a bare label without three independent alternatives');
});

test('Image-only DOCX paragraphs produce specific review warnings and never request AI',async()=>{
  const {docxBody,paragraph}=require('./quiz-ai-answer-fixtures');
  const input=await processAdvancedDocument({buffer:await docxBody(paragraph('Question 1: Use the diagram.')+'<w:p><w:r><w:pict/></w:r></w:p>'+['A. One','B. Two','C. Three','D. Four'].map(s=>paragraph(s)).join('')),fileName:'image-question.docx'});
  assert.ok(input.questions[0].readerWarnings.includes('IMAGE_NOT_EXTRACTED'));
  const routed=require('../server/quiz-ai/smart-routing').prepareRouting(input);
  assert.equal(routed.questions[0].routing.needsAI,false);
  const review=reviewQuestion(routed.questions[0]);
  assert.ok(review.warning.includes('Câu hỏi có hình ảnh'));assert.equal(review.blockedData,true);assert.equal(review.confirmed,false);
});
for(const spec of dev)for(const format of ['txt','docx'])test(`Development ${spec.id} ${format}: structure, explicit sources, partial marks and lossless originals`,async()=>{
  const input=format==='txt'?processSmartText(renderText(spec)):await processAdvancedDocument({buffer:await renderDocx(spec),fileName:'anonymous.docx'}),original=input.originalText;
  let calls=0;const output=await createSmartDocumentProcessor({provider:createMockProvider(async()=>{calls++;throw Object.assign(Error('Offline'),{code:'AI_NOT_CONFIGURED'});}),maxRetries:0}).process(input);
  assert.equal(output.questions.length,spec.questions.length);assert.equal(output.originalText,original);
  output.questions.forEach((q,i)=>{const gold=spec.questions[i];assert.deepEqual(q.options,gold.options.length?gold.options:[null,null,null,null]);assert.equal(q.sourceText,original.slice(q.sourceRange.start,q.sourceRange.end));assert.equal(q.confirmed,false);if(gold.source!==undefined)assert.equal(q.answerEvidence.resolvedIndex,gold.source);if(gold.kind==='open'){assert.equal(q.routing.needsAI,false);assert.equal(q.contentKind,'open_or_unsupported');}if(format==='docx'&&gold.marked?.length&&!gold.decorative)assert.deepEqual([...q.answerEvidence.inferredIndices].sort(),[...gold.marked].sort());});
  assert.ok(calls<=Math.ceil(spec.questions.length/20));
  if(spec.passage)assert.ok(output.questions[0].contextText?.includes(spec.passage.split('\n')[1]));
});
test('Adaptive patterns use independent keys to avoid interpreting repeated decorative emphasis as correct answers',async()=>{
  const spec={id:'decoration',labels:'upper',property:'bold',questions:Array.from({length:4},(_,i)=>({prompt:'Select the explicit answer.',options:['Decorated word','Correct value','Another value','Last value'],marked:[0],source:1}))};
  const input=await processAdvancedDocument({buffer:await renderDocx(spec),fileName:'any-name.docx'}),output=await createSmartDocumentProcessor({provider:createMockProvider(async()=>{throw Error('must not solve again');})}).process(input);
  for(const q of output.questions){assert.equal(q.answerEvidence.resolvedIndex,1);assert.equal(q.answerEvidence.items.find(e=>e.strength==='formatting').answerCandidate,false);assert.equal(q.routing.needsAI,false);assert.ok(q.answerEvidence.items.some(e=>e.index===0));}
});
test('Partial formatting survives failed AI and is mapped as evidence, never a selected or confirmed answer',async()=>{
  const input=await processAdvancedDocument({buffer:await renderDocx(dev.find(s=>s.id==='partial-format')),fileName:'renamed.docx'}),output=await createSmartDocumentProcessor({provider:createMockProvider(async()=>{throw Object.assign(Error('Offline'),{code:'AI_NOT_CONFIGURED'});}),maxRetries:0}).process(input);
  for(const q of output.questions){const dto=reviewQuestion(q);assert.equal(dto.draftAnswerIndex,null);assert.equal(dto.aiSuggestionIndex,null);assert.equal(dto.confirmed,false);assert.equal(dto.formatSuggestionIndices.length,1);assert.ok(q.answerEvidence.items.some(e=>e.coverage>0&&e.coverage<1));}
});
test('Non-question material and shared reading contexts remain available across filtered batches',async()=>{
  const input=processSmartText('Part 1\nQuestion 1: Choose.\na. One b. Two c. Three d. Four\nAnswer: A\nPart 2\nRead the following passage and answer the questions.\nKeep this scientific text (T=300 K).\nQuestion 1: Choose.\n1. Alpha\n2. Beta\n3. Gamma\n4. Delta');
  const out=await createSmartDocumentProcessor({provider:createMockProvider(async({messages})=>{const data=JSON.parse(messages[1].content);assert.ok(data.contexts.some(c=>c.text.includes('T=300 K')));return {text:JSON.stringify({questions:data.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,edits:[],warnings:[],answer:{index:null,reason:'Mock only.'}}))})};})}).process(input);
  assert.equal(out.questions.length,2);assert.ok(out.retainedContent.some(b=>b.text.includes('T=300 K')));assert.equal(out.questions[1].contextText.includes('(T=300 K)'),true);assert.ok(!out.questions[0].options[3].includes('scientific'));
});

test('Numeric alternatives below a numbered choose question are not split into new questions or confused with essay steps',()=>{
  const input=processSmartText('1. Which number is even?\n1. Three\n2. Four\n3. Five\n4. Seven\n2. Explain the four steps of an experiment.\n1. Preparation\n2. Measurement\n3. Analysis\n4. Reporting');
  assert.deepEqual(input.questions[0].options,['Three','Four','Five','Seven']);assert.equal(input.questions[1].contentKind,'open_or_unsupported');assert.ok(input.questions.slice(1).every(q=>q.options.every(o=>o===null)));assert.equal(input.originalText.includes('Reporting'),true);
});

test('Repeated option-like references inside prose do not replace actual alternatives',()=>{
  const input=processSmartText('Question 1: Choose the appropriate relation.\nReference C: compare variable C. with another variable.\nA. First relation B. Second relation C. Third relation D. Fourth relation');
  assert.deepEqual(input.questions[0].options,['First relation','Second relation','Third relation','Fourth relation']);
});

test('Color contrast selects minority styling rather than the document baseline across unrelated palettes',async()=>{
  for(const [i,value] of ['116699','9A4F12','004444'].entries()){
    const spec={labels:'upper',property:'color',value,questions:[{prompt:'Select a term.',options:i===0?['Alpha','Beta','Gamma','Delta']:['First term','Second term','Third term','Fourth term'],marked:[i]}]};
    const out=await createSmartDocumentProcessor({provider:createMockProvider(async()=>{throw Object.assign(Error('Offline'),{code:'AI_NOT_CONFIGURED'});}),maxRetries:0}).process(await processAdvancedDocument({buffer:await renderDocx(spec),fileName:'palette.docx'}));
    assert.deepEqual(out.questions[0].answerEvidence.inferredIndices,[i]);assert.equal(out.questions[0].answerEvidence.resolvedIndex,null);
  }
});

test('Body-text outline level 9 is not a heading and numeric answers follow their actual label scheme',async()=>{
  const f=require('./quiz-ai-answer-fixtures'),pPr='<w:outlineLvl w:val="9"/>',body=['Question 1: Pick.','A. Ten','B. Twenty','C. Two','D. Zero'].map(text=>f.paragraph(text,'',pPr)).join('');
  const input=await processAdvancedDocument({buffer:await f.docxBody(body),fileName:'body-style.docx'});assert.deepEqual(input.questions[0].options,['Ten','Twenty','Two','Zero']);
  const {prepareRouting}=require('../server/quiz-ai/smart-routing');
  const conflicting=prepareRouting(processSmartText('Question 1: Pick.\n1. Ten\n2. Twenty\n3. Two\n4. Zero\nAnswer: 1, 1, 2'));assert.equal(conflicting.questions[0].answerEvidence.conflict,true);
  const ambiguous=prepareRouting(processSmartText('Question 1: Pick.\nA. Ten B. Twenty C. Two D. Zero\nAnswer: 2'));assert.equal(ambiguous.questions[0].answerEvidence.resolvedIndex,null);
});

test('Unsupported extra alternatives remain in the source and cannot be bulk-confirmed as a four-choice source-ready question',async()=>{
  const input=processSmartText('Question 1: Choose.\nA. One B. Two C. Three D. Four E. Five\nAnswer: A');let calls=0;
  const out=await createSmartDocumentProcessor({provider:createMockProvider(async()=>{calls++;throw Error('must not transform');})}).process(input);assert.equal(calls,0);assert.ok(out.questions[0].sourceText.includes('E. Five'));assert.equal(out.questions[0].routing.mode,'insufficient_data');assert.equal(reviewQuestion(out.questions[0]).sourceEligible,false);
});

for(const count of [300,501,1000])for(const format of ['txt','docx'])test(`Large diverse labels ${count} ${format}: bounded requests, marks, originals and all questions remain`,async()=>{
  const spec={id:'large-mixed',labels:format==='docx'?'auto':'numeric',property:'highlight',value:'magenta',questions:Array.from({length:count},(_,i)=>({prompt:'Select the appropriate value for item '+(i+1)+'.',options:['First value','Second value','Third value','Fourth value'],...(i%2===0?{source:i%4}:{marked:[i%4]})}))};
  const {evaluate}=require('../scripts/evaluate-quiz-ai');const report=await evaluate(spec,format);assert.equal(report.detectedQuestions,count);assert.equal(report.optionAccuracy,1);assert.equal(report.textPreservation,1);assert.equal(report.explicitMissRate,0);assert.equal(report.formatFalsePositiveCount,0);assert.equal(report.aiRequests,format==='docx'?0:Math.ceil(Math.floor(count/2)/20));
  const fs=require('node:fs');fs.mkdirSync('artifacts/quiz-ai-generalization',{recursive:true});fs.writeFileSync('artifacts/quiz-ai-generalization/large-'+count+'-'+format+'.json',JSON.stringify(report,null,2));
});
