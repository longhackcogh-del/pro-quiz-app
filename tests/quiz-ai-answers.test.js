const {test}=require('node:test'),assert=require('node:assert/strict');
const {processDocument,processSmartText,processAdvancedDocument,createSmartDocumentProcessor}=require('../server/quiz-ai');
const {prepareRouting}=require('../server/quiz-ai/smart-routing');
const {createProvider}=require('../server/quiz-ai/providers');
const fixtures=require('./quiz-ai-answer-fixtures');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const makeText=(count,answer=i=>'Answer: A')=>Array.from({length:count},(_,i)=>`Question ${i+1}: Pick a value.\nA. One B. Two C. Three D. Four\n${answer(i)}`).join('\n');
function provider(handler){return createProvider({name:'Mock',model:'routing-tests',generate:async args=>{
  const payload=JSON.parse(args.messages[1].content);if(handler)return handler(payload,args);
  return reply(payload);
}});}
function reply(payload){return {text:JSON.stringify({questions:payload.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,edits:[],warnings:[],answer:{index:q.task==='clean_only'||q.task==='repair_options'&&q.sourceIndex!==null?null:0,reason:'Mock answer for human review.'}}))})};}
function unchanged(source,result){assert.equal(result.originalText,source.originalText);assert.deepEqual(result.questions.map(q=>q.id),source.questions.map(q=>q.id));result.questions.forEach((q,i)=>{for(const [key,value] of Object.entries(source.questions[i]))assert.deepEqual(q[key],value,key);assert.equal(q.confirmed,false);assert.equal(q.answerStatus,'unconfirmed');});}

test('Real DOCX preserves runs, inherited styles, table cells and structural positions; formatting is evidence only',async()=>{
  const buffer=require('node:fs').readFileSync(require('node:path').join(__dirname,'fixtures/quiz-ai/answers-formatting.docx')),input=await processAdvancedDocument({buffer,fileName:'real.docx'}),output=prepareRouting(input),q=output.questions;
  assert.equal(q.length,13);assert.equal(q[0].answerEvidence.resolvedIndex,null);assert.ok(q[0].answerEvidence.items.some(e=>e.type==='format_bold'&&e.index===0));
  assert.equal(q[1].answerEvidence.items.length,0);assert.equal(q[2].answerEvidence.items.length,0);
  assert.equal(q[3].answerEvidence.ambiguous,true);assert.equal(q[3].routing.mode,'conflict_review');
  const inherited=q[4].answerEvidence.items;assert.ok(inherited.some(e=>e.type==='format_bold'&&e.index===1));assert.ok(inherited.some(e=>e.type==='format_highlight'));assert.ok(inherited.some(e=>e.type==='format_background'));assert.ok(inherited.some(e=>e.type==='format_italic'));
  assert.ok(inherited.some(e=>e.styleChains.some(chain=>chain.includes('AnswerBase')&&chain.includes('AnswerChild'))));
  assert.equal(q[5].answerEvidence.conflict,true);assert.equal(q[5].answerEvidence.resolvedIndex,null);assert.equal(q[5].routing.needsAI,false);
  assert.equal(q[6].answerEvidence.resolvedIndex,2);assert.ok(q[6].answerEvidence.items.some(e=>e.type==='option_mark'));
  assert.ok(q[7].answerEvidence.items.some(e=>e.type==='format_underline'));
  assert.ok(!q[8].answerEvidence.items.some(e=>e.type==='format_bold'));
  assert.deepEqual(q.slice(9).map(q=>q.answerEvidence.resolvedIndex),[1,3,2,0]);
  assert.equal(output.answerExtraction.unmatched[0].number,'999');assert.ok(output.document.tables.length>=3);
  for(const p of input.document.paragraphs)for(const run of p.runs)assert.equal(input.originalText.slice(run.range.start,run.range.end),run.text);
  const e=q[5].answerEvidence.items.find(e=>e.type==='answer_table');assert.equal(e.location.table,'table-0');assert.equal(e.location.cell,1);assert.equal(e.strength,'explicit');
  const legacy=await processDocument({buffer,fileName:'real.docx'});assert.equal(legacy.document,undefined);
});

test('Compact keys, repeated numbers and duplicate keys are scoped, retained and never silently resolved',()=>{
  const source=processSmartText('Chapter 1\n'+makeText(3,()=>'' )+'Answer key\n1A 2B 3C 99D\nChapter 2\nQuestion 1: Pick.\nA. One B. Two C. Three D. Four\nAnswer key\n1D 1A');
  const out=prepareRouting(source);assert.equal(out.questions.length,4);assert.deepEqual(out.questions.slice(0,3).map(q=>q.answerEvidence.resolvedIndex),[0,1,2]);assert.equal(out.questions[3].answerEvidence.conflict,true);assert.equal(out.answerExtraction.unmatched.length,1);assert.equal(out.questions[0].answerIndex,null);
});

for(const count of [300,501,1000])for(const mode of ['clear','none','mixed'])test(`${count} questions ${mode}: routing preserves all questions and reduces only unnecessary requests`,async()=>{
  const source=processSmartText(makeText(count,i=>mode==='clear'||mode==='mixed'&&i%2===0?'Answer: A':''));let calls=0,seen=0;const events=[];
  const engine=createSmartDocumentProcessor({provider:provider(payload=>{calls++;seen+=payload.questions.length;return reply(payload);})});
  const out=await engine.process(source,{onProgress:p=>events.push(p)}),needed=mode==='clear'?0:mode==='none'?count:Math.floor(count/2);
  unchanged(source,out);assert.equal(seen,needed);assert.equal(calls,Math.ceil(needed/20));assert.equal(out.processing.progress.percent,100);assert.equal(out.processing.progress.sourceAnswerQuestions,count-needed);assert.equal(out.processing.progress.noAIQuestions,count-needed);assert.equal(out.processing.progress.aiRequiredQuestions,needed);assert.equal(out.processing.progress.aiProcessedQuestions,needed);assert.equal(out.processing.progress.processedQuestions,count);assert.equal(out.processing.progress.needsReviewQuestions,count);assert.ok(events.every((e,i)=>!i||e.percent>=events[i-1].percent));
});

test('Clean-only forbids solving source answers, missing options use existing guards, severe omissions stay local',async()=>{
  const source=processSmartText('Question 1: Pick  a value.\nA. One B. Two C. Three D. Four\nAnswer: B\nQuestion 2: Pick.\nA. One B. Two\nQuestion 3:\nA. One B. Two C. Three D. Four');const tasks=[];
  const out=await createSmartDocumentProcessor({provider:provider(payload=>{tasks.push(...payload.questions.map(q=>q.task));return reply(payload);})}).process(source);
  unchanged(source,out);assert.deepEqual(tasks,['clean_only','repair_options']);assert.equal(out.questions[0].ai.answer.sourceIndex,1);assert.equal(out.questions[0].ai.answer.suggestedIndex,null);assert.equal(out.questions[1].ai.answer.suggestedIndex,null);assert.equal(out.questions[2].routing.mode,'insufficient_data');assert.equal(out.processing.progress.errorOrMissingQuestions,2);
  const malicious=await createSmartDocumentProcessor({provider:provider(payload=>{const r=JSON.parse(reply(payload).text);r.questions[0].answer.index=0;return {text:JSON.stringify(r)};})}).process(source);
  assert.equal(malicious.questions[0].ai.status,'rejected');assert.equal(malicious.questions[0].ai.errors[0].code,'SOURCE_ANSWER_SOLVING_NOT_ALLOWED');
});

test('Filtering retains passage context when its first question needs no AI',async()=>{
  const source=processSmartText('Read the following passage for questions 1-3:\nThe rare bird lives on Island Z.\n'+makeText(3,i=>i===0?'Answer: A':''));let observed;
  const out=await createSmartDocumentProcessor({provider:provider(payload=>{observed=payload;return reply(payload);})}).process(source);
  assert.equal(out.questions.length,3);assert.equal(observed.questions.length,2);assert.ok(observed.preamble.includes('Island Z'));
  const later=processSmartText(makeText(1)+'\nRead the following passage for questions 2-3:\nA second bird lives on Island Y.\nQuestion 2: Pick.\nA. One B. Two C. Three D. Four\nAnswer: A\nQuestion 3: Pick.\nA. One B. Two C. Three D. Four');
  await createSmartDocumentProcessor({provider:provider(payload=>{assert.ok(payload.contexts.some(c=>c.text.includes('Island Y')&&c.questionIds.includes('question-3')));return reply(payload);})}).process(later);
});

test('Smart resume retries failed batch only, preserving local evidence and successful AI overlays',async()=>{
  const source=processSmartText(makeText(100,i=>i%2===0?'Answer: A':'')),counts={};let fail=true;
  const engine=createSmartDocumentProcessor({provider:provider(payload=>{const id=payload.questions[0].id;counts[id]=(counts[id]||0)+1;return id==='question-42'&&fail?{text:'broken JSON'}:reply(payload);})});
  const first=await engine.process(source);assert.equal(first.processing.status,'partial');fail=false;
  const second=await engine.resume(source,first);assert.equal(second.processing.status,'completed');assert.deepEqual(Object.values(counts),[1,2,1]);unchanged(source,second);assert.deepEqual(second.questions[0].answerEvidence,first.questions[0].answerEvidence);assert.deepEqual(second.questions[1].ai,first.questions[1].ai);assert.equal(second.processing.progress.aiProcessedQuestions,50);
});

test('Cancellation stops further smart requests, keeps local results and resumes remaining batches',async()=>{
  const source=processSmartText(makeText(100,i=>i%2===0?'Answer: A':'')),controller=new AbortController();let calls=0;
  const engine=createSmartDocumentProcessor({concurrency:1,provider:provider(async(payload,{signal})=>{calls++;if(calls===1){controller.abort();await sleep(1);}assert.ok(signal.aborted||calls>1);return reply(payload);})});
  const out=await engine.process(source,{signal:controller.signal});assert.equal(out.processing.status,'cancelled');assert.equal(calls,1);assert.equal(out.processing.progress.processedQuestions,50);assert.equal(out.questions[0].ai.status,'not_required');
  const next=await engine.resume(source,out);assert.equal(next.processing.status,'completed');assert.equal(calls,4);unchanged(source,next);
});

test('PDF has text/page provenance but no invented bold, color, underline or table formatting',async()=>{
  const input=await processAdvancedDocument({buffer:require('./document-fixtures').pdf('Question 1: Pick.\nA. One B. Two C. Three D. Four\nAnswer: B'),fileName:'sample.pdf'}),out=prepareRouting(input);
  assert.equal(out.questions.length,1);assert.equal(out.questions[0].answerEvidence.resolvedIndex,1);assert.equal(out.document.capabilities.formatting,false);assert.ok(out.answerExtraction.issues.some(i=>i.code==='PDF_FORMATTING_UNAVAILABLE'));assert.ok(out.questions[0].answerEvidence.items.every(e=>e.strength==='explicit'));
});

test('Reader rejects malformed XML and unsafe archives and obeys pre-cancellation',async()=>{
  const buffer=await fixtures.docxBody('<w:p><w:r><w:t>bad</w:p>');await assert.rejects(processAdvancedDocument({buffer,fileName:'broken.docx'}),{code:'DOCUMENT_INVALID'});
  const zip=await require('jszip').loadAsync(await fixtures.docxBody(''));zip.file('word/styles.xml','<!DOCTYPE x [<!ENTITY e SYSTEM "file:///C:/private">]><w:styles/>');await assert.rejects(processAdvancedDocument({buffer:await zip.generateAsync({type:'nodebuffer'}),fileName:'entity.docx'}),{code:'DOCUMENT_INVALID'});
  const controller=new AbortController();controller.abort();await assert.rejects(processAdvancedDocument({buffer:await fixtures.mixedDocx(),fileName:'cancel.docx',signal:controller.signal}),{code:'DOCUMENT_CANCELLED'});
});

test('Unlabelled horizontal keys, missing/extra rows, explicit chapter references and ambiguous numbering fail conservatively',async()=>{
  const body=fixtures.paragraph('Chapter 1')+fixtures.question(1)+fixtures.question(2)+fixtures.question(3)+fixtures.paragraph('Chapter 2')+fixtures.question(1)+fixtures.paragraph('Answer key Chapter 1')+fixtures.table([['1','2','99'],['A','B','C']])+fixtures.paragraph('Answer key Chapter 2')+fixtures.table([['Question','Answer'],['1','D']]);
  const out=prepareRouting(await processAdvancedDocument({buffer:await fixtures.docxBody(body),fileName:'keys.docx'}));
  assert.equal(out.questions.length,4);assert.deepEqual(out.questions.map(q=>q.answerEvidence.resolvedIndex),[0,1,null,3]);assert.equal(out.answerExtraction.unmatched.length,1);assert.equal(out.questions[2].routing.mode,'infer_answer');
  const duplicate=prepareRouting(processSmartText('Question 1: First.\nA. One B. Two C. Three D. Four\nQuestion 1: Second.\nA. One B. Two C. Three D. Four\nAnswer key\n1A'));
  assert.ok(duplicate.questions.every(q=>q.answerEvidence.resolvedIndex===null));assert.equal(duplicate.answerExtraction.unmatched[0].code,'ANSWER_KEY_NUMBER_AMBIGUOUS');
});

test('PDF chapter titles cannot erase the page; page provenance is attached to answers',async()=>{
  const input=await processAdvancedDocument({buffer:require('./document-fixtures').pdf('Chapter 1\nQuestion 1: Pick.\nA. One B. Two C. Three D. Four\nAnswer: B\nChapter 2\nQuestion 1: Pick.\nA. One B. Two C. Three D. Four\nAnswer: D'),fileName:'chapters.pdf'}),out=prepareRouting(input);
  assert.equal(out.questions.length,2);assert.deepEqual(out.questions.map(q=>q.answerEvidence.resolvedIndex),[1,3]);assert.ok(out.questions.every(q=>q.answerEvidence.items[0].location.page===1));
});

test('Label-only styling, style toggles and theme/conditional formatting do not become certain answers',async()=>{
  const p=fixtures.paragraph,run=fixtures.run;
  const body=p('Question 1: Pick.')+'<w:p>'+run('A. ','<w:b/>')+run('One')+'</w:p>'+p('B. Two')+p('C. Three')+p('D. Four')+
    fixtures.question(2,{formats:{0:'<w:color w:val="FF0000" w:themeColor="accent1"/>'}})+
    '<w:tbl><w:tblPr><w:tblStyle w:val="Conditional"/></w:tblPr><w:tr><w:tc>'+fixtures.question(3,{formats:{0:'<w:b/>'}})+'</w:tc></w:tr></w:tbl>';
  const styles=fixtures.styles.replace('</w:styles>','<w:style w:type="table" w:styleId="Conditional"><w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr></w:tblStylePr></w:style></w:styles>');
  const out=prepareRouting(await processAdvancedDocument({buffer:await fixtures.docxBody(body,styles),fileName:'uncertain.docx'}));
  assert.equal(out.questions.length,3);assert.ok(out.questions.every(q=>q.answerEvidence.items.length===0));assert.ok(out.answerExtraction.issues.some(i=>i.code==='THEME_COLOR_UNRESOLVED'));assert.ok(out.answerExtraction.issues.some(i=>i.code==='CONDITIONAL_TABLE_STYLE_UNRESOLVED'));
});

test('Asterisk and check marks remain inferred; ordinary prose mentioning answer A is not a source answer',()=>{
  const out=prepareRouting(processSmartText('Question 1: Is answer A suitable?\n* A. One\nB. Two\nC. Three\nD. Four\nQuestion 2: Pick.\nA. One\nB. Two *\nC. Three\nD. Four\nQuestion 3: Pick.\nA. One B. Two C. Three D. Four\nAnswer A'));
  assert.equal(out.questions[0].answerEvidence.resolvedIndex,null);assert.ok(out.questions[0].answerEvidence.items.some(e=>e.type==='option_mark'));assert.equal(out.questions[1].answerEvidence.resolvedIndex,null);assert.ok(out.questions[1].answerEvidence.items.some(e=>e.type==='option_mark'&&e.index===1));assert.equal(out.questions[2].answerEvidence.resolvedIndex,0);assert.ok(out.questions.every(q=>!q.confirmed));
});

test('Empty and already-cancelled smart tasks do not call the provider',async()=>{
  let calls=0;const engine=createSmartDocumentProcessor({provider:provider(payload=>{calls++;return reply(payload);})});const empty=await engine.process(processSmartText(''));
  assert.equal(empty.processing.progress.totalQuestions,0);assert.equal(empty.processing.progress.percent,100);
  const controller=new AbortController();controller.abort();const cancelled=await engine.process(processSmartText(makeText(21,()=>'')),{signal:controller.signal});assert.equal(cancelled.processing.status,'cancelled');assert.equal(calls,0);
});

for(const count of [300,501,1000])test(`Real DOCX ${count} questions with an answer table keeps every source and requires zero AI calls`,async()=>{
  const body=Array.from({length:count},(_,i)=>fixtures.question(i+1)).join('')+fixtures.paragraph('Answer key')+fixtures.table([['Question','Answer'],...Array.from({length:count},(_,i)=>[String(i+1),'B'])]);
  const input=await processAdvancedDocument({buffer:await fixtures.docxBody(body),fileName:'large.docx'});let calls=0;
  const output=await createSmartDocumentProcessor({provider:provider(payload=>{calls++;return reply(payload);})}).process(input);
  unchanged(input,output);assert.equal(output.questions.length,count);assert.equal(calls,0);assert.equal(output.processing.progress.sourceAnswerQuestions,count);assert.ok(output.questions.every(q=>q.answerEvidence.resolvedIndex===1));assert.equal(output.processing.progress.percent,100);
});

test('Uniform bold on incomplete choices remains repairable rather than a conflicting answer key',async()=>{
  const input=await processAdvancedDocument({buffer:await fixtures.docxBody(fixtures.question(1,{all:'<w:b/>',missing:true})),fileName:'incomplete.docx'}),out=prepareRouting(input);
  assert.equal(out.questions[0].answerEvidence.items.length,0);assert.equal(out.questions[0].routing.mode,'repair_options');assert.equal(out.questions[0].options[3],null);
});

test('Unextracted Word equations are serious missing data, retained locally without an AI request',async()=>{
  const body=fixtures.paragraph('Question 1: Compute.')+'<w:p xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMath><m:r><m:t>x squared</m:t></m:r></m:oMath></w:p>'+fixtures.paragraph('A. One B. Two C. Three D. Four');
  const input=await processAdvancedDocument({buffer:await fixtures.docxBody(body),fileName:'equation.docx'});let calls=0;
  const output=await createSmartDocumentProcessor({provider:provider(payload=>{calls++;return reply(payload);})}).process(input);
  assert.equal(calls,0);assert.equal(output.questions[0].routing.mode,'insufficient_data');assert.ok(output.questions[0].readerWarnings.includes('WORD_EQUATION_NOT_EXTRACTED'));assert.equal(output.processing.progress.errorOrMissingQuestions,1);
});

test('A normal question table containing the word Answer is not swallowed as an answer-key table',async()=>{
  const input=await processAdvancedDocument({buffer:await fixtures.docxBody(fixtures.table([['Question 1: Choose the correct word.'],['A. Answer'],['B. Other'],['C. Third'],['D. Fourth']])),fileName:'question-table.docx'});
  assert.equal(input.questions.length,1);assert.deepEqual(input.questions[0].options,['Answer','Other','Third','Fourth']);assert.equal(prepareRouting(input).questions[0].answerEvidence.resolvedIndex,null);
});
