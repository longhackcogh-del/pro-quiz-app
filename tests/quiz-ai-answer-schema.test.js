const {test}=require('node:test'),assert=require('node:assert/strict');
const {processSmartText,createSmartDocumentProcessor}=require('../server/quiz-ai/smart-document');
const {prepareRouting}=require('../server/quiz-ai/smart-routing');
const {createProvider}=require('../server/quiz-ai/providers');
const {runAI}=require('../server/quiz-ai/ai-engine');
const {answerResponseSchema}=require('../server/quiz-ai/answer-contract');
const make=()=>prepareRouting(processSmartText('Read the passage and answer questions 1-2.\nA probe travelled 12 km.\nQuestion 1: Compute \\(2+3\\).\nA. 2 B. 3 C. 5 D. 6\nQuestion 2: What does this Python code print?\n```python\nprint(len([1,2]))\n```\nA. 0 B. 1 C. 2 D. 3'));
function provider(generate){return createProvider({name:'Offline compact test',answerOnlySchema:true,generate});}
test('Answer-only schema sends no content-return fields and preserves originals, evidence and unconfirmed state',async()=>{
  const x=make(),snapshot=structuredClone(x);let sent;
  const out=await runAI(x,{provider:provider(async args=>{sent=args;return {text:JSON.stringify([...x.questions].reverse().map(q=>({id:q.id,answer:'C',reason:'Mock explanation for human review.'})))};})});
  assert.deepEqual(sent.responseSchema,answerResponseSchema);assert.equal(sent.responseSchema.type,'array');assert.deepEqual(Object.keys(sent.responseSchema.items.properties),['id','answer','reason']);
  const data=JSON.parse(sent.messages[1].content);assert.ok(data.preamble.includes('12 km'));assert.ok(!sent.messages[0].content.includes('evidenceQuotes'));
  assert.equal(out.aiRun.status,'success');assert.equal(out.aiRun.responseKind,'answer');
  out.questions.forEach((q,i)=>{assert.equal(q.id,x.questions[i].id);assert.equal(q.ai.answer.suggestedIndex,2);assert.equal(q.confirmed,false);assert.equal(q.answerIndex,null);assert.equal(q.sourceText,snapshot.questions[i].sourceText);assert.equal(q.prompt,snapshot.questions[i].prompt);assert.deepEqual(q.options,snapshot.questions[i].options);assert.deepEqual(q.ai.proposal,{prompt:q.prompt,options:q.options});assert.deepEqual(q.ai.changes,[]);});assert.deepEqual(x,snapshot);
});
for(const variant of ['bad-answer','extra-content','extra-confirmed','missing-id','duplicate-id','reason-conflict','null-answer','truncated'])test(`Answer-only backend guards: ${variant}`,async()=>{
  const x=make(),rows=x.questions.map(q=>({id:q.id,answer:'C',reason:'Mock explanation.'}));let response;
  if(variant==='bad-answer')rows[0].answer='E';
  if(variant==='extra-content')rows[0].prompt='Overwrite source';
  if(variant==='extra-confirmed')rows[0].confirmed=true;
  if(variant==='missing-id')rows.shift();
  if(variant==='duplicate-id')rows.push({...rows[0],answer:'A'});
  if(variant==='reason-conflict')rows[0].reason='The correct answer is A.';
  if(variant==='null-answer')rows[0].answer=null;
  response=variant==='truncated'?'['+JSON.stringify(rows[0])+',{"id":"question-2"':JSON.stringify(rows);
  const out=await runAI(x,{provider:provider(async()=>({text:response}))});
  assert.equal(out.questions.length,2);assert.ok(out.questions.every(q=>q.confirmed===false));
  if(variant==='null-answer'){assert.equal(out.questions[0].ai.status,'proposed');assert.equal(out.questions[0].ai.answer.suggestedIndex,null);}
  else if(variant==='truncated'){assert.equal(out.questions[0].ai.answer.suggestedIndex,2);assert.equal(out.questions[1].ai.status,'unavailable');}
  else{assert.notEqual(out.questions[0].ai.status,'proposed');assert.equal(out.questions[1].ai.answer.suggestedIndex,2);}
});
test('Mixed infer/clean tasks use different schemas without mixing jobs, losing source answers or reordering questions',async()=>{
  const input=processSmartText('Question 1: Compute \\(2+3\\).\nA. 2 B. 3 C. 5 D. 6\nQuestion 2: Select  the source value.\nA. One B. Two C. Three D. Four\nAnswer: B\nQuestion 3: Select a value.\nA. One B. Two C. Three D. Four');const calls=[];
  const processor=createSmartDocumentProcessor({provider:provider(async({messages,responseSchema})=>{
    const data=JSON.parse(messages[1].content);calls.push({schema:responseSchema,ids:data.questions.map(q=>q.id)});
    if(responseSchema?.type==='array')return {text:JSON.stringify(data.questions.map(q=>({id:q.id,answer:'C',reason:'Mock explanation.'})))};
    return {text:JSON.stringify({questions:data.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,edits:[],warnings:[],answer:{index:null,reason:'Source answer retained; cleanup only.'}}))})};
  })});
  const result=await processor.process(input);assert.equal(calls.length,2);assert.deepEqual(calls[0].ids,['question-1','question-3']);assert.equal(calls[0].schema.type,'array');assert.deepEqual(calls[1].ids,['question-2']);assert.equal(calls[1].schema,undefined);assert.deepEqual(result.questions.map(q=>q.id),input.questions.map(q=>q.id));assert.equal(result.questions[1].answerEvidence.resolvedIndex,1);assert.equal(result.questions[1].ai.answer.suggestedIndex,null);assert.ok(result.questions.every(q=>!q.confirmed));
});
for(const count of [300,501,1000])test(`Compact answer contract processes ${count} questions with bounded batches and original IDs`,async()=>{
  const input=processSmartText(Array.from({length:count},(_,i)=>`Question ${i+1}: Select value ${i+1}.\nA. One B. Two C. Three D. Four`).join('\n'));let calls=0,active=0,peak=0;
  const out=await createSmartDocumentProcessor({provider:provider(async({messages,responseSchema})=>{
    calls++;active++;peak=Math.max(peak,active);assert.equal(responseSchema.type,'array');await new Promise(resolve=>setImmediate(resolve));active--;
    return {text:JSON.stringify(JSON.parse(messages[1].content).questions.map(q=>({id:q.id,answer:'B',reason:'Mock explanation, not an accuracy measurement.'})))};
  })}).process(input);
  assert.equal(calls,Math.ceil(count/20));assert.ok(peak<=3);assert.equal(out.questions.length,count);assert.deepEqual(out.questions.map(q=>q.id),input.questions.map(q=>q.id));assert.ok(out.questions.every(q=>q.ai.answer.suggestedIndex===1&&!q.confirmed&&q.answerIndex===null));assert.equal(out.originalText,input.originalText);
});
