const {test}=require('node:test'),assert=require('node:assert/strict');
const {processText,runAI,createLargeDocumentProcessor}=require('../server/quiz-ai');
const {createProvider,createMockProvider}=require('../server/quiz-ai/providers');
const {planBatches}=require('../server/quiz-ai/batch-planner');
const {parseRetryAfter}=require('../server/ai-errors');
const {createTaskQueue}=require('../server/quiz-ai/task-queue');
const fixture=require('./fixtures/quiz-ai/q14-regression.json');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const input=count=>processText(Array.from({length:count},(_,i)=>`Question ${i+1}: Choose value ${i+1}.\nA. One B. Two C. Three D. Four`).join('\n\n'));
function response(payload){return {text:JSON.stringify({questions:payload.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,edits:[],warnings:[],answer:{index:0,reason:'Mock suggestion for testing, not a verified grading answer.'}}))}),usage:{inputTokens:10,outputTokens:5,totalTokens:15}};}
function originalUnchanged(source,result){assert.equal(result.originalText,source.originalText);assert.deepEqual(result.questions.map(q=>q.id),source.questions.map(q=>q.id));result.questions.forEach((q,index)=>{const {ai,...base}=q;assert.deepEqual(base,source.questions[index]);assert.equal(q.confirmed,false);});}
function provider(handler,limits={}){return createProvider({name:'Mock',model:'large-test',limits,generate:async args=>handler(JSON.parse(args.messages[1].content),args)});}

test('Real phase-2 question 14 regression blocks selected D when final conclusion matches A',async()=>{
 const source={version:1,originalText:fixture.question.sourceText,preamble:'',questions:[fixture.question]};
 const result=await runAI(source,{provider:createMockProvider({questions:[fixture.proposal]})});
 assert.equal(result.questions[0].ai.status,'rejected');assert.equal(result.questions[0].ai.errors[0].code,'ANSWER_REASON_CONFLICT');originalUnchanged(source,result);
 for(const [options,index,reason,rejected] of [
  [['7 : 4 : 2','1 : 2 : 3','9 : 8 : 1','8 : 7 : 6'],3,'Hệ số đúng là 7:4:2.',true],
  [['5 m/s','10 m/s','15 m/s','20 m/s'],1,'The result is 5 m/s.',true],
  [['One','Two','Three','Four'],0,'Therefore the correct answer is One.',false],
  [['5','10','15','20'],0,'The result is 5, not 10.',false]
 ]){
  const source=input(1);source.questions[0].options=options;
  const row={id:source.questions[0].id,prompt:source.questions[0].prompt,options,edits:[],warnings:[],answer:{index,reason}};
  const checked=await runAI(source,{provider:createMockProvider({questions:[row]})});assert.equal(checked.questions[0].ai.status,rejected?'rejected':'proposed',reason);
 }
});

for(const count of [1,20,21,100,300,501,1000])test(`Large processing preserves all ${count} questions with at most 3 active requests`,async()=>{
 const source=input(count),events=[];let active=0,peak=0,calls=0;
 const ai=provider(async payload=>{active++;peak=Math.max(peak,active);calls++;assert.ok(payload.questions.length<=20);await sleep(2);active--;return response(payload);});
 const engine=createLargeDocumentProcessor({provider:ai});
 const result=await engine.process(source,{onProgress:event=>events.push(event)});originalUnchanged(source,result);
 assert.equal(result.processing.status,'completed');assert.equal(calls,Math.ceil(count/20));assert.ok(peak<=3);assert.equal(result.processing.progress.processedQuestions,count);assert.equal(result.processing.progress.percent,100);assert.equal(result.processing.progress.needsReviewQuestions,count);assert.equal(result.processing.progress.validProposalQuestions,count);assert.equal(result.processing.progress.usage.totalTokens,calls*15);
 assert.ok(events.every((event,index)=>index===0||event.percent>=events[index-1].percent));
 await sleep(0);assert.equal(engine.stats().activeTasks,0);assert.equal(engine.stats().queue.active,0);
});

test('Batch planner shrinks by character, token and output/context budgets without splitting a question',()=>{
 const source=input(21),ai=provider(payload=>response(payload));
 const single=planBatches(source,{provider:ai,maxQuestions:1}).batches;
 const maxChars=Math.max(...single.map(batch=>batch.characters))+5,maxTokens=Math.max(...single.map(batch=>batch.estimatedInputTokens))+5;
 for(const options of [{maxInputCharacters:maxChars},{maxInputTokens:maxTokens},{contextWindowTokens:maxTokens+2048}]){
  const planned=planBatches(source,{provider:ai,...options});assert.ok(planned.batches.length>2);assert.deepEqual(planned.batches.flatMap(batch=>batch.questionIds),source.questions.map(q=>q.id));assert.ok(planned.batches.every(batch=>batch.fits));
 }
});

test('Oversized question stays intact and is flagged while ordinary questions continue',async()=>{
 const source=processText('Question 1: '+('x'.repeat(10000))+'\nA. One B. Two C. Three D. Four\nQuestion 2: Small\nA. One B. Two C. Three D. Four');let calls=0;
 const engine=createLargeDocumentProcessor({provider:provider(payload=>{calls++;assert.deepEqual(payload.questions.map(q=>q.id),['question-2']);return response(payload);}),batchLimits:{maxInputCharacters:6000}});
 const result=await engine.process(source);originalUnchanged(source,result);assert.equal(calls,1);assert.equal(result.processing.status,'partial');assert.equal(result.questions[0].ai.errors[0].code,'QUESTION_OR_CONTEXT_TOO_LARGE');assert.equal(result.processing.progress.percent,100);
});

test('Shared preamble, inferred reading range and explicit per-question contexts survive batch boundaries',async()=>{
 let text='General instructions must be kept.\n';
 for(let i=1;i<=45;i++){if(i===18)text+='Read the following passage for questions 18-42:\nThe rare bird lives on Island Z and eats seeds. Keep this entire passage.\n';text+=`Question ${i}: Choose.\nA. One B. Two C. Three D. Four\nAnswer: A\n`;}
 const source=processText(text),seen=[];
 const engine=createLargeDocumentProcessor({provider:provider(payload=>{seen.push(payload);assert.ok(payload.preamble.includes('General instructions'));return response(payload);})});
 const result=await engine.process(source);originalUnchanged(source,result);assert.equal(result.questions.length,45);
 for(const payload of seen)for(const q of payload.questions)if(Number(q.id.split('-')[1])>=18&&Number(q.id.split('-')[1])<=42){assert.ok(q.contextIds?.length);assert.ok(payload.contexts.some(context=>context.questionIds.includes(q.id)&&context.text.includes('rare bird lives on Island Z')));}
 const explicit=[{id:'external-passage',text:'Full external passage, not truncated.',questionIds:['question-21','question-22']}];
 const planned=planBatches(source,{provider:provider(payload=>response(payload)),contexts:explicit});assert.ok(planned.contexts.some(context=>context.id==='external-passage'));
});

test('Context provenance is scoped to its own questions and a giant shared context is not truncated',async()=>{
 const source=processText('Question 1: Choose\nA. One B. Two C. Three\nQuestion 2: Choose\nA. One B. Two C. Three');
 const contexts=[{id:'a',text:'Context A: fourth choice A',questionIds:['question-1']},{id:'b',text:'Context B: fourth choice B',questionIds:['question-2']}];
 const ai=provider(payload=>{const reply=response(payload),json=JSON.parse(reply.text);for(const row of json.questions){row.options[3]='fourth choice B';row.edits=[{field:'options.3',kind:'reconstruction',reason:'Requires source evidence.',evidenceQuotes:['Context B: fourth choice B']}];}return {...reply,text:JSON.stringify(json)};});
 const output=await createLargeDocumentProcessor({provider:ai}).process(source,{contexts});assert.equal(output.questions[0].ai.status,'rejected');assert.equal(output.questions[1].ai.status,'proposed');originalUnchanged(source,output);
 let calls=0;const giant=[{id:'giant',text:'z'.repeat(10000),questionIds:['question-1','question-2']}];
 const skipped=await createLargeDocumentProcessor({provider:provider(payload=>{calls++;return response(payload);}),batchLimits:{maxInputCharacters:6000}}).process(source,{contexts:giant});assert.equal(calls,0);assert.ok(skipped.questions.every(q=>q.ai.errors[0].code==='QUESTION_OR_CONTEXT_TOO_LARGE'));assert.equal(skipped.processing.sharedContexts[0].text,giant[0].text);
});

test('Only the failed JSON batch is rerun on explicit resume; successful batches retain results',async()=>{
 const source=input(60),calls=new Map();let fail=true;
 const engine=createLargeDocumentProcessor({provider:provider(payload=>{const id=payload.questions[0].id;calls.set(id,(calls.get(id)||0)+1);return fail&&id==='question-21'?{text:'{broken'}:response(payload);}),retryBaseMs:0});
 const first=await engine.process(source);assert.equal(first.processing.status,'partial');assert.equal(first.processing.batches[1].history.length,1);assert.equal(first.processing.progress.processedQuestions,60);
 const saved=structuredClone(first.questions[0].ai);fail=false;
 const second=await engine.resume(source,first);originalUnchanged(source,second);assert.equal(second.processing.status,'completed');assert.deepEqual(second.questions[0].ai,saved);assert.equal(calls.get('question-1'),1);assert.equal(calls.get('question-21'),2);assert.equal(calls.get('question-41'),1);
 const changed=structuredClone(source);changed.questions[0].prompt='Changed source';await assert.rejects(engine.resume(changed,first),{code:'RESUME_INPUT_MISMATCH'});
});

test('Out-of-order completion does not reorder final question IDs',async()=>{
 const source=input(60),finished=[];
 const result=await createLargeDocumentProcessor({provider:provider(async payload=>{const id=payload.questions[0].id;await sleep(id==='question-1'?30:2);finished.push(id);return response(payload);})}).process(source);
 assert.notEqual(finished[0],'question-1');originalUnchanged(source,result);
});

test('429 retries honor Retry-After; auth, malformed JSON and invalid configuration are not retried',async()=>{
 const source=input(21),times=[];let first=true;
 const ai=provider(payload=>{times.push(Date.now());if(first){first=false;throw Object.assign(Error('quota'),{httpStatus:429,retryAfterMs:25});}return response(payload);});
 const result=await createLargeDocumentProcessor({provider:ai,concurrency:1,retryBaseMs:1,random:()=>0}).process(source);
 assert.equal(result.processing.status,'completed');assert.equal(times.length,3);assert.ok(times[1]-times[0]>=25);assert.equal(result.processing.batches[0].history.length,2);assert.equal(result.processing.progress.usage.complete,false);
 for(const failure of [401,403,400,404,'config','json']){let count=0;const engine=createLargeDocumentProcessor({provider:provider(payload=>{count++;if(failure==='json')return {text:'bad JSON'};throw Object.assign(Error('safe fixture'),failure==='config'?{code:'AI_NOT_CONFIGURED'}:{httpStatus:failure});}),retryBaseMs:0});const output=await engine.process(input(1));assert.equal(output.processing.status,'failed');assert.equal(count,1,String(failure));}
});

test('Temporary failures and timeouts retry at most twice with exponential jittered delays',async()=>{
 for(const mode of ['timeout','network']){
  let calls=0;const events=[];
  const ai=provider((payload,{signal})=>{calls++;if(mode==='network')throw Object.assign(Error('offline'),{code:'ECONNRESET'});return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));});
  const result=await createLargeDocumentProcessor({provider:ai,retryBaseMs:4,random:()=>1}).process(input(1),{timeoutMs:10,onProgress:event=>events.push(event)});
  assert.equal(calls,3);assert.equal(result.processing.status,'failed');assert.deepEqual(events.filter(event=>event.event==='retry_scheduled').map(event=>event.nextRetryMs),[5,10]);
 }
});

test('Cancellation aborts in-flight work, preserves completed results and never starts retry afterwards',async()=>{
 const controller=new AbortController(),source=input(100);let calls=0,aborts=0;
 const ai=provider((payload,{signal})=>{calls++;if(payload.questions[0].id==='question-1')return response(payload);return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{aborts++;reject(Error('aborted'));},{once:true}));});
 const output=await createLargeDocumentProcessor({provider:ai}).process(source,{signal:controller.signal,onProgress:event=>{if(event.event==='batch_completed')controller.abort();}});
 assert.equal(output.processing.status,'cancelled');assert.equal(output.questions[0].ai.status,'proposed');assert.ok(calls<=3);assert.ok(aborts>=1);assert.equal(output.processing.progress.processedQuestions,20);assert.equal(output.processing.progress.percent,20);originalUnchanged(source,output);const count=calls;await sleep(20);assert.equal(calls,count);
 const retryController=new AbortController();let retryCalls=0;
 const retried=await createLargeDocumentProcessor({provider:provider(()=>{retryCalls++;throw Object.assign(Error('quota'),{httpStatus:429,retryAfterMs:100});}),concurrency:1}).process(input(21),{signal:retryController.signal,onProgress:event=>{if(event.event==='retry_scheduled')retryController.abort();}});
 assert.equal(retried.processing.status,'cancelled');assert.equal(retryCalls,1);
});

test('Provider limits apply across concurrent documents and queued tasks can be cancelled',async()=>{
 let active=0,peak=0;const times=[];
 const ai=provider(async payload=>{active++;peak=Math.max(peak,active);times.push(Date.now());await sleep(3);active--;return response(payload);},{maxConcurrency:1,minIntervalMs:8});
 const engine=createLargeDocumentProcessor({provider:ai}),controller=new AbortController();
 const one=engine.process(input(41)),two=engine.process(input(41)),cancelled=engine.process(input(21),{signal:controller.signal});controller.abort();
 const results=await Promise.all([one,two,cancelled]);assert.equal(peak,1);assert.equal(results[2].processing.status,'cancelled');assert.equal(times.length,6);assert.ok(times.slice(1).every((time,index)=>time-times[index]>=8));
});

test('Task count, byte budgets and provider Retry-After beyond allowed wait fail safely',async()=>{
 let release;const ai=provider(async payload=>{await new Promise(resolve=>release=resolve);return response(payload);});
 const engine=createLargeDocumentProcessor({provider:ai,maxTasks:1}),first=engine.process(input(1));
 await assert.rejects(engine.process(input(1)),{code:'TASK_COUNT_LIMIT'});await sleep(0);release();await first;
 await assert.rejects(createLargeDocumentProcessor({provider:ai,maxMemoryBytes:100}).process(input(1)),{code:'TASK_MEMORY_LIMIT'});
 let calls=0;const limited=await createLargeDocumentProcessor({provider:provider(()=>{calls++;throw Object.assign(Error('quota'),{httpStatus:429,retryAfterMs:1000});}),concurrency:1,maxRetryWaitMs:10}).process(input(41));assert.equal(calls,1);assert.equal(limited.processing.status,'failed');assert.ok(limited.questions.every(q=>q.ai.status==='unavailable'));
});

test('Uncooperative providers keep their resource slot until real completion',async()=>{
 let release,calls=0;const ai=provider(payload=>{calls++;return new Promise(resolve=>release=()=>resolve(response(payload)));});
 const engine=createLargeDocumentProcessor({provider:ai,concurrency:1,maxTasks:1,retryBaseMs:0});
 const result=await engine.process(input(41),{timeoutMs:10});assert.equal(result.processing.status,'failed');assert.equal(calls,1);assert.equal(engine.stats().queue.active,1);await assert.rejects(engine.process(input(1)),{code:'TASK_COUNT_LIMIT'});release();await sleep(0);assert.equal(engine.stats().queue.active,0);assert.equal(engine.stats().activeTasks,0);
});

test('Retry-After parser supports seconds and HTTP dates; progress callbacks cannot corrupt work',async()=>{
 assert.equal(parseRetryAfter('2'),2000);assert.equal(parseRetryAfter('Thu, 01 Jan 1970 00:00:02 GMT',1000),1000);assert.equal(parseRetryAfter('bad'),null);
 const output=await createLargeDocumentProcessor({provider:provider(payload=>response(payload))}).process(input(21),{onProgress:event=>{event.batches.completed=999;throw Error('UI callback failed');}});assert.equal(output.processing.status,'completed');assert.ok(output.processing.progress.callbackErrors>0);assert.equal(output.processing.progress.batches.completed,2);
});

test('Queue enforces task/byte caps and keeps reservations for actual unsettled work',async()=>{
 const queue=createTaskQueue({concurrency:1,maxJobs:2,maxBytes:15});let release;
 const first=queue.enqueue(async()=>({value:'done',holdUntil:new Promise(resolve=>release=resolve)}),{bytes:10});assert.equal(await first.result,'done');
 assert.throws(()=>queue.enqueue(async()=>({value:0}),{bytes:6}),{code:'QUEUE_MEMORY_LIMIT'});
 const controller=new AbortController(),second=queue.enqueue(async()=>({value:1}),{bytes:5,signal:controller.signal});
 assert.throws(()=>queue.enqueue(async()=>({value:2})),{code:'QUEUE_TASK_LIMIT'});
 controller.abort();await assert.rejects(second.result,{code:'QUEUE_CANCELLED'});await second.drained;assert.equal(queue.stats().reservedBytes,10);assert.equal(queue.stats().active,1);release();await first.drained;assert.equal(queue.stats().reservedBytes,0);
});
