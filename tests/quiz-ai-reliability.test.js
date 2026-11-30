const {test}=require('node:test'),assert=require('node:assert/strict');
const {runAI}=require('../server/quiz-ai/ai-engine');
const {processSmartText}=require('../server/quiz-ai/smart-document');
const {prepareRouting}=require('../server/quiz-ai/smart-routing');
const {createMockProvider}=require('../server/quiz-ai/providers');
const {reviewQuestion}=require('../server/quiz-ai/import-tasks');
const {analyzePatterns}=require('../server/quiz-ai/format-patterns');
const {planBatches}=require('../server/quiz-ai/batch-planner');
const input=()=>prepareRouting(processSmartText('Question 1: Select the correct value.\nA. First B. Second C. Third D. Fourth\nQuestion 2: Select another value.\nA. One B. Two C. Three D. Four'));
const rows=x=>x.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,edits:[],warnings:[],answer:{index:1,reason:'Mock answer for the original question.'},answerBasis:'original'}));
test('Cleaning rejection cannot overwrite original content or erase a separately validated original-answer proposal',async()=>{
  const x=input(),reply=rows(x);reply[0].prompt='An invented question';reply[0].edits=[{field:'prompt',kind:'formatting',reason:'Invalid cleanup',evidenceQuotes:[]}];
  const out=await runAI(x,{provider:createMockProvider({questions:reply})}),q=out.questions[0],dto=reviewQuestion(q);
  assert.equal(q.ai.status,'rejected');assert.ok(q.ai.errors.some(e=>e.code==='UNSAFE_FORMATTING'));assert.equal(dto.prompt,x.questions[0].prompt);assert.deepEqual(dto.options,x.questions[0].options);assert.equal(dto.aiSuggestionIndex,1);assert.equal(dto.resolvedSuggestionIndex,1);assert.equal(dto.confirmed,false);
  delete reply[0].answerBasis;const legacy=await runAI(x,{provider:createMockProvider({questions:reply})});assert.equal(reviewQuestion(legacy.questions[0]).resolvedSuggestionIndex,null);
});
test('Independent answers still reject reason/option contradictions and missing original choices',async()=>{
  const x=input(),reply=rows(x);reply[0].prompt='Bad cleanup';reply[0].answer.reason='The correct answer is D.';
  const out=await runAI(x,{provider:createMockProvider({questions:reply})});assert.equal(reviewQuestion(out.questions[0]).resolvedSuggestionIndex,null);
});
for(const variant of ['truncated','missing','wrong-type','duplicate'])test(`Smart JSON recovery ${variant}: validate by unique ID and retain other records without repairing text`,async()=>{
  const x=input(),reply=rows(x);let text;
  if(variant==='truncated')text='{"questions":['+JSON.stringify(reply[0])+',{"id":"question-2","prompt":"unfinished';
  if(variant==='missing')text=JSON.stringify({questions:[reply[0]]});
  if(variant==='wrong-type'){reply[1].answer.index='B';text=JSON.stringify({questions:reply});}
  if(variant==='duplicate')text=JSON.stringify({questions:[reply[0],reply[0],reply[1]]});
  const out=await runAI(x,{provider:createMockProvider(text)}),good=variant==='duplicate'?1:0,bad=1-good;
  assert.equal(out.questions[good].ai.status,'proposed');assert.equal(out.questions[bad].ai.status,'unavailable');assert.equal(out.questions.length,2);assert.ok(out.questions.every(q=>!q.confirmed));assert.equal(out.aiRun.status,'partial');
});
test('Recorded real-document formatting metadata resolves consistent markings while preserving weaker contradictory evidence',()=>{
  const fixture=require('./fixtures/quiz-ai/source-pattern-regression.json'),questions=structuredClone(fixture.questions);
  analyzePatterns(questions);
  for(const q of questions.slice(0,25)){assert.equal(q.answerEvidence.resolvedIndex,null);assert.equal(q.answerEvidence.suggestedSourceIndex,fixture.expectedPatternIndices[q.id]);assert.equal(q.answerEvidence.conflict,false);}
  assert.ok(questions[3].answerEvidence.items.some(e=>e.type==='format_color'&&!e.reliable));
  for(const q of questions){q.ai={status:'unavailable',errors:[{code:'AI_JSON_INVALID'}]};const dto=reviewQuestion(q);if(q.answerEvidence.suggestedSourceIndex!=null)assert.equal(dto.resolvedSuggestionIndex,q.answerEvidence.suggestedSourceIndex);assert.equal(dto.confirmed,false);}
});
test('Output budget splits long responses instead of silently clamping their required size',()=>{
  const x=input();x.questions=Array.from({length:20},(_,i)=>({...x.questions[0],id:'q-'+i,prompt:'Long text '.repeat(160)}));
  const plan=planBatches(x,{provider:createMockProvider(''),maxInputTokens:100000,contextWindowTokens:200000});
  assert.ok(plan.batches.length>1);assert.ok(plan.batches.every(b=>b.oversized||b.requiredOutputTokens<=plan.budget.maxOutputTokens));assert.equal(plan.batches.flatMap(b=>b.questionIds).length,20);
});
test('Competing reliable patterns remain unresolved; repetition at one fixed option is insufficient',()=>{
  const make=competing=>Array.from({length:8},(_,i)=>({id:'q'+i,scopeId:'part',sourceText:'',sourceAnswers:[],options:['One','Two','Three','Four'],answerSource:'not_provided',answerEvidence:{items:[{type:'format_highlight',format:'arbitrary-one',strength:'formatting',index:competing?i%4:0,coverage:1},...(competing?[{type:'format_background',format:'arbitrary-two',strength:'formatting',index:(i+1)%4,coverage:1}]:[])],resolvedIndex:null,conflict:false,ambiguous:false}}));
  const conflict=make(true);analyzePatterns(conflict);assert.ok(conflict.every(q=>q.answerEvidence.ambiguous&&q.answerEvidence.suggestedSourceIndex===null));
  const constant=make(false);analyzePatterns(constant);assert.ok(constant.every(q=>q.answerEvidence.suggestedSourceIndex===null));
});
test('Repeated highlighting confined to parenthetical glosses does not become a trusted source answer',async()=>{
  const {renderDocx}=require('./generalization-fixtures'),{processAdvancedDocument}=require('../server/quiz-ai/smart-document');
  const spec={labels:'upper',property:'highlight',value:'cyan',questions:Array.from({length:8},(_,i)=>({prompt:'Choose a term.',options:['Alpha (gloss)','Beta (gloss)','Gamma (gloss)','Delta (gloss)'],marked:[i%4]}))};
  const x=prepareRouting(await processAdvancedDocument({buffer:await renderDocx(spec),fileName:'anonymous.docx'}));
  assert.ok(x.questions.every(q=>q.answerEvidence.suggestedSourceIndex===null));assert.ok(x.questions.every(q=>q.answerEvidence.items.some(e=>e.confidence==='parenthetical_emphasis')));
});
test('Native Gemini sends a JSON schema and retains safe completion/usage diagnostics for truncated output without real API',async t=>{
  const http=require('node:http'),{createConfiguredProvider}=require('../server/quiz-ai/providers');const x=input(),reply=rows(x);let payload;
  const server=http.createServer((req,res)=>{let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{payload=JSON.parse(body);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({candidates:[{finishReason:'MAX_TOKENS',content:{parts:[{text:'['+JSON.stringify({id:reply[0].id,answer:'B',reason:reply[0].answer.reason})+',{"id":"question-2"'}]}}],usageMetadata:{promptTokenCount:32,candidatesTokenCount:64,totalTokenCount:96}}));});});
  server.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const keys=['GEMINI_API_KEY','GEMINI_API_URL','GEMINI_MODEL'],old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  t.after(async()=>{for(const k of keys)if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];await new Promise(resolve=>server.close(resolve));});
  process.env.GEMINI_API_KEY='test-only';process.env.GEMINI_MODEL='test-model';process.env.GEMINI_API_URL='http://127.0.0.1:'+server.address().port+'/generate';
  const result=await runAI(x,{provider:createConfiguredProvider(),maxTokens:4096});
  assert.equal(payload.generationConfig.responseJsonSchema.type,'array');assert.equal(payload.generationConfig.responseMimeType,'application/json');assert.equal(result.aiRun.response.finishReason,'MAX_TOKENS');assert.equal(result.aiRun.httpStatus,200);assert.equal(result.aiRun.usage.totalTokens,96);assert.equal(result.questions[0].ai.status,'proposed');assert.equal(result.questions[1].ai.status,'unavailable');
});
