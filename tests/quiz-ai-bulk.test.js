const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createImportTasks}=require('../server/quiz-ai/import-tasks');
const {createMockProvider}=require('../server/quiz-ai/providers');
const {failureReason}=require('../server/quiz-ai/review-state');
const text=(count,mode)=>Array.from({length:count},(_,i)=>`Question ${i+1}: Select the valid value ${i+1}.\nA. First B. Second C. Third D. Fourth${mode==='all'||mode==='mixed'&&i%2===0?'\nAnswer: B':''}`).join('\n');
function response(data){return {text:JSON.stringify({questions:data.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,edits:[],warnings:[],answer:{index:q.task==='clean_only'?null:1,reason:'Mock rationale for the selected value.'}}))})};}
function reviewRuntime(){
  const context=vm.createContext({state:{pending:[],smartReview:true},accountEpoch:1,importPreviewPage:1,document:{querySelectorAll:()=>[]},appConfirm:async()=>true,toast:()=>{},renderImportPreview:({questions})=>{context.state.pending=questions;}});
  vm.runInContext(fs.readFileSync(require.resolve('../public/smart-import.js'),'utf8')+'\nfunction collectPreview(){return collectSmartPreview();}',context);return context;
}
for(const count of [300,501,1000])for(const mode of ['none','all','mixed'])test(`Bulk ${count} ${mode}: fill all pages, separate selection/confirmation and avoid solving sources`,async()=>{
  let requests=0,active=0,peak=0;const service=createImportTasks({provider:createMockProvider(async({messages})=>{requests++;active++;peak=Math.max(peak,active);await new Promise(r=>setImmediate(r));active--;return response(JSON.parse(messages[1].content));})});
  try{
    const task=service.start('bulk',{originalname:'arbitrary.txt',buffer:Buffer.from(text(count,mode))});await task.done;
    const rows=service.result('bulk',task.id).questions;assert.equal(rows.length,count);assert.ok(rows.every(q=>!q.confirmed&&q.answerIndex===null));
    const aiCount=mode==='all'?0:mode==='mixed'?Math.floor(count/2):count;
    assert.equal(requests,Math.ceil(aiCount/20));assert.ok(peak<=3);
    const ui=reviewRuntime();ui.rows=rows;vm.runInContext('state.pending=rows.map(fillSmartAnswer)',ui);
    assert.equal(vm.runInContext('state.pending.filter(q=>q.selectedForConfirmation).length',ui),count);
    assert.equal(vm.runInContext('state.pending.filter(smartReady).length',ui),0);
    await vm.runInContext('confirmAllSmartAnswers()',ui);
    assert.equal(vm.runInContext('state.pending.filter(smartReady).length',ui),count);
    const before=requests;assert.equal(service.describe(task).canRetry,false);assert.throws(()=>service.retry('bulk',task.id),{code:'TASK_CANNOT_RETRY'});assert.equal(requests,before);
  }finally{service.dispose();}
});
test('Bulk eligibility excludes incomplete/conflicted drafts, respects unchecked rows and permits explicit individual correction',async()=>{
  const ui=reviewRuntime(),base={id:'a',prompt:'Question',options:['A','B','C','D'],draftAnswerIndex:1,contentKind:'multiple_choice',confirmed:false,selectedForConfirmation:true};
  ui.state.pending=[base,{...base,id:'b',missingData:true},{...base,id:'c',conflict:true},{...base,id:'d',options:['A','B','','D']},{...base,id:'e',selectedForConfirmation:false},{...base,id:'f',draftAnswerIndex:null},{...base,id:'g',contentKind:'open_or_unsupported'},{...base,id:'h',failureReason:'missing_context'},{...base,id:'i',failureReason:'missing_data'}];
  await vm.runInContext('confirmAllSmartAnswers()',ui);assert.equal(vm.runInContext('state.pending.filter(smartReady).length',ui),1);
  assert.equal(ui.state.pending[4].confirmed,false);
  vm.runInContext('state.pending[2].manualAnswer=true;state.pending[2].conflictResolved=true;state.pending[2].draftAnswerIndex=2;confirmSmartQuestion(2)',ui);
  assert.equal(ui.state.pending[2].confirmed,true);assert.equal(ui.state.pending[2].answerIndex,2);
});
test('Partial schema and validator failures retry only unresolved IDs in smaller batches; successful results remain unchanged',async()=>{
  let fail=true;const ids=[],sizes=[];const service=createImportTasks({processorOptions:{maxRetries:0},provider:createMockProvider(async({messages})=>{
    const data=JSON.parse(messages[1].content);ids.push(data.questions.map(q=>q.id));sizes.push(data.questions.length);
    if(fail&&data.questions[0].id==='question-21')return {text:'invalid JSON'};
    const reply=response(data);if(fail&&data.questions[0].id==='question-1'){const value=JSON.parse(reply.text);value.questions[2].answer={index:1,reason:'The correct answer is D.'};return {text:JSON.stringify(value)};}return reply;
  })});
  try{
    const task=service.start('a',{originalname:'partial.txt',buffer:Buffer.from(text(60,'none'))});await task.done;
    const before=structuredClone(task.result),rows=service.result('a',task.id).questions;
    assert.equal(rows[2].failureReason,'validator');assert.equal(rows[20].failureReason,'response_structure');assert.equal(rows[0].aiSuggestionIndex,1);
    fail=false;const offset=ids.length;service.retry('a',task.id,{questionIds:rows.filter(q=>q.failureReason).map(q=>q.id)});await task.done;
    assert.equal(task.status,'completed');assert.ok(sizes.slice(offset).every(n=>n<=10));assert.equal(ids.slice(offset).flat().length,21);assert.ok(!ids.slice(offset).flat().includes('question-1'));
    assert.deepEqual(task.result.questions[0],before.questions[0]);assert.equal(task.result.questions.length,60);assert.equal(task.progress.totalQuestions,60);assert.equal(task.progress.percent,100);
    assert.ok(task.result.questions.every(q=>q.confirmed===false));
  }finally{service.dispose();}
});
test('Failure categories distinguish API, structure, validator, missing facts/context and undetermined answers',()=>{
  assert.equal(failureReason({ai:{status:'unavailable',errors:[{code:'AI_TIMEOUT'}]}}),'api');
  assert.equal(failureReason({ai:{status:'unavailable',errors:[{code:'AI_SHAPE_OR_ID_INVALID'}]}}),'response_structure');
  assert.equal(failureReason({ai:{status:'rejected',errors:[{code:'ANSWER_REASON_CONFLICT'}]}}),'validator');
  assert.equal(failureReason({routing:{mode:'insufficient_data'}}),'missing_data');
  assert.equal(failureReason({ai:{status:'proposed',answer:{suggestedIndex:null},warnings:['Thiếu ngữ cảnh đọc hiểu']}}),'missing_context');
  assert.equal(failureReason({ai:{status:'proposed',answer:{suggestedIndex:null}}}),'undetermined');
});
test('Bulk answer solving preserves reading context, mathematical notation and programming text during answer solving',async()=>{
  const dev=require('./fixtures/quiz-ai/generalization-dev.json'),{renderText}=require('./generalization-fixtures');
  let sawContext=false,expectedContext=null;const service=createImportTasks({provider:createMockProvider(async({messages})=>{
    const data=JSON.parse(messages[1].content);if(expectedContext){assert.ok([data.preamble,...(data.contexts||[]).map(c=>c.text)].join('\n').includes(expectedContext));sawContext=true;}
    return response(data);
  })});
  try{
    for(const group of dev.filter(g=>['english-reading','mathematics','programming'].includes(g.id))){
      expectedContext=group.passage||null;
      const input=renderText({...group,questions:group.questions.map(q=>({...q,source:undefined}))}),task=service.start('subjects',{originalname:'document.txt',buffer:Buffer.from(input)});await task.done;
      assert.equal(task.result.questions.length,group.questions.length);
      const rows=service.result('subjects',task.id).questions;
      rows.forEach((q,i)=>{assert.equal(q.prompt,task.input.questions[i].prompt);assert.deepEqual(q.options,task.input.questions[i].options.map(o=>o??''));assert.equal(q.sourceText,task.input.questions[i].sourceText);});
      const ui=reviewRuntime();ui.rows=rows;vm.runInContext('state.pending=rows.map(fillSmartAnswer)',ui);await vm.runInContext('confirmAllSmartAnswers()',ui);assert.equal(vm.runInContext('state.pending.filter(smartReady).length',ui),rows.filter(q=>!q.missingData&&!q.conflict).length);service.discard('subjects',task.id);
    }
    assert.equal(sawContext,true);
  }finally{service.dispose();}
});
