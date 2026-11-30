const {createHash}=require('node:crypto');
const {runAI,validateInput}=require('./ai-engine');
const {planBatches,makeBatchInput,sharedContexts}=require('./batch-planner');
const {prepareRouting,localResult}=require('./smart-routing');
const {createTaskQueue}=require('./task-queue');
const {createProgressTracker}=require('./progress-tracker');
const {mergeBatch,markBatch,withoutAI}=require('./result-merger');
const error=code=>Object.assign(new Error(code),{code});
function delay(ms,signal){return new Promise((resolve,reject)=>{
  if(signal?.aborted)return reject(error('QUEUE_CANCELLED'));
  const done=()=>{signal?.removeEventListener('abort',abort);resolve();};
  const timer=setTimeout(done,ms),abort=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);reject(error('QUEUE_CANCELLED'));};
  signal?.addEventListener('abort',abort,{once:true});
});}

function createLargeDocumentProcessor({provider,concurrency=3,maxTasks=8,maxQueueJobs=64,maxMemoryBytes=64*1024*1024,maxQuestions=10000,maxRetries=2,retryBaseMs=500,maxRetryWaitMs=60000,random=Math.random,batchLimits={},smartRouting=false}={}){
  if(!provider||typeof provider.generate!=='function'||typeof provider.name!=='string')throw new TypeError('Cần AI Provider.');
  for(const [key,value] of Object.entries({concurrency,maxTasks,maxQueueJobs,maxMemoryBytes,maxQuestions}))if(!Number.isSafeInteger(value)||value<1)throw new TypeError(key+' không hợp lệ.');
  if(concurrency>16||maxTasks>64||!Number.isInteger(maxRetries)||maxRetries<0||maxRetries>2||!Number.isSafeInteger(retryBaseMs)||retryBaseMs<0||!Number.isSafeInteger(maxRetryWaitMs)||maxRetryWaitMs<0||maxRetryWaitMs>60000||typeof random!=='function')throw new TypeError('Cấu hình xử lý không hợp lệ.');
  const actualConcurrency=Math.min(concurrency,provider.limits?.maxConcurrency??concurrency);
  const queueBytes=Math.max(1,Math.floor(maxMemoryBytes/4)),documentBudget=maxMemoryBytes-queueBytes;
  const minIntervalMs=Math.max(provider.limits?.minIntervalMs??0,provider.limits?.requestsPerMinute?Math.ceil(60000/provider.limits.requestsPerMinute):0);
  const queue=createTaskQueue({concurrency:actualConcurrency,maxJobs:maxQueueJobs,maxBytes:queueBytes,minIntervalMs});
  let activeTasks=0,reservedBytes=0;

  async function process(input,{signal,onProgress,contexts,previousResult,timeoutMs=60000,maxBatchQuestions=20}={}){
    validateInput(input);
    if(signal!==undefined&&!(signal instanceof AbortSignal))throw new TypeError('signal cần là AbortSignal.');
    if(onProgress!==undefined&&typeof onProgress!=='function')throw new TypeError('onProgress cần là một hàm.');
    if(!Number.isFinite(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw new TypeError('timeoutMs không hợp lệ.');
    if(!Number.isInteger(maxBatchQuestions)||maxBatchQuestions<1||maxBatchQuestions>20)throw new TypeError('maxBatchQuestions không hợp lệ.');
    if(input.questions.length>maxQuestions)throw error('TASK_QUESTION_LIMIT');
    if(activeTasks>=maxTasks)throw error('TASK_COUNT_LIMIT');
    const weight=Buffer.byteLength(JSON.stringify({input,contexts}),'utf8')*3;
    if(reservedBytes+weight>documentBudget)throw error('TASK_MEMORY_LIMIT');
    activeTasks++;reservedBytes+=weight;
    const drains=[];let released=false;
    const release=()=>{if(released)return;released=true;activeTasks--;reservedBytes-=weight;};
    try{
      const started=performance.now(),original=smartRouting?prepareRouting(input):structuredClone(input);
      let plannedInput=original,planContexts=contexts;
      if(smartRouting){
        const allContexts=sharedContexts(original,contexts??original.contexts??[]),selected=original.questions.filter(q=>q.routing.needsAI),ids=new Set(selected.map(q=>q.id));
        planContexts=allContexts.map(c=>({...c,questionIds:c.questionIds.filter(id=>ids.has(id))})).filter(c=>c.questionIds.length);
        plannedInput={...original,questions:selected,contexts:planContexts};
      }
      const plan=planBatches(plannedInput,{...batchLimits,maxQuestions:Math.min(batchLimits.maxQuestions??20,maxBatchQuestions),provider,...(planContexts!==undefined&&{contexts:planContexts})});
      const fingerprint=createHash('sha256').update(JSON.stringify({input:original,contexts:plan.contexts,budget:plan.budget,batches:plan.batches,provider:provider.name,model:provider.model??null})).digest('hex');
      const output=structuredClone(original);output.questions.forEach(q=>{delete q.ai;});
      if(smartRouting)output.questions.filter(q=>!q.routing.needsAI).forEach(q=>{q.ai=localResult(q);});
      const indexById=new Map(output.questions.map((q,index)=>[q.id,index]));
      const records=plan.batches.map(batch=>({...batch,status:'waiting',history:[],resumed:false}));
      if(previousResult){
        if(previousResult.processing?.fingerprint!==fingerprint||previousResult.questions?.length!==original.questions.length||previousResult.questions.some((q,index)=>JSON.stringify(withoutAI(q))!==JSON.stringify(withoutAI(original.questions[index]))))throw error('RESUME_INPUT_MISMATCH');
        records.forEach((record,index)=>{
          const old=previousResult.processing.batches[index];
          if(!old||JSON.stringify(old.questionIds)!==JSON.stringify(record.questionIds))throw error('RESUME_BATCH_MISMATCH');
          record.history=structuredClone(old.history);
          if(old.status==='completed'){
            const questions=record.questionIds.map(id=>previousResult.questions[indexById.get(id)]);
            mergeBatch(output,record,{questions},indexById);record.status='completed';record.resumed=true;
          }
        });
      }
      const tracker=createProgressTracker(output,records,onProgress,started);
      let cursor=0,providerStalled=false;
      tracker.emit('started');
      async function execute(record){
        if(record.oversized){record.status='skipped';markBatch(output,record,indexById,'QUESTION_OR_CONTEXT_TOO_LARGE');tracker.emit('batch_skipped',{batchId:record.id});return;}
        for(let attempt=0;attempt<=maxRetries;attempt++){
          if(signal?.aborted)throw error('QUEUE_CANCELLED');
          if(providerStalled)throw error('PROVIDER_STILL_RUNNING');
          const questions=record.questionIds.map(id=>original.questions[indexById.get(id)]),batch=makeBatchInput(original,questions,plan.contexts);
          const lease=queue.enqueue(async()=>{
            if(signal?.aborted)throw error('QUEUE_CANCELLED');
            record.status='running';tracker.emit('batch_started',{batchId:record.id,attempt:attempt+1});
            let operation,settled=true;
            const wrapped={...provider,generate(args){settled=false;operation=Promise.resolve().then(()=>{try{return provider.generate(args);}finally{queue.requestStarted();}}).finally(()=>{settled=true;});return operation;}};
            const result=await runAI(batch,{provider:wrapped,timeoutMs,signal,maxTokens:record.outputTokens});
            if(result.aiRun.httpStatus===429||result.aiRun.retryAfterMs>0){const wait=Math.max(result.aiRun.retryAfterMs??0,Math.min(maxRetryWaitMs,retryBaseMs*2**attempt));queue.pause(wait,{failFast:wait>maxRetryWaitMs});}
            return {value:{result,settled},holdUntil:operation?.catch(()=>{})};
          },{signal,bytes:record.bytes*2});
          drains.push(lease.drained);
          const {result,settled}=await lease.result;
          if(settled)await lease.drained;
          record.history.push({...result.aiRun});
          if(signal?.aborted||result.aiRun.status==='cancelled')throw error('QUEUE_CANCELLED');
          if(['success','partial'].includes(result.aiRun.status)){
            mergeBatch(output,record,result,indexById);record.status='completed';tracker.emit('batch_completed',{batchId:record.id});return;
          }
          const retryAfterMs=result.aiRun.retryAfterMs??0;
          if(result.aiRun.httpStatus===429||retryAfterMs>0)queue.pause(retryAfterMs,{failFast:retryAfterMs>maxRetryWaitMs});
          if(!result.aiRun.retryable||!settled||attempt===maxRetries||retryAfterMs>maxRetryWaitMs){
            if(!settled)providerStalled=true;
            record.status='failed';record.error=!settled?'PROVIDER_STILL_RUNNING':result.aiRun.error;markBatch(output,record,indexById,record.error);tracker.emit('batch_failed',{batchId:record.id});return;
          }
          const sample=random();if(!Number.isFinite(sample)||sample<0||sample>1)throw error('INVALID_RANDOM_SOURCE');
          const base=Math.min(maxRetryWaitMs,retryBaseMs*2**attempt),wait=Math.max(retryAfterMs,Math.min(maxRetryWaitMs,base+Math.floor(base*.25*sample)));
          if(result.aiRun.httpStatus===429)queue.pause(wait);
          record.status='waiting';tracker.emit('retry_scheduled',{batchId:record.id,attempt:attempt+1,nextRetryMs:wait});await delay(wait,signal);
        }
      }
      async function worker(){
        while(cursor<records.length){const record=records[cursor++];if(record.status==='completed')continue;
          try{await execute(record);}catch(cause){
            record.status=signal?.aborted||cause.code==='QUEUE_CANCELLED'?'cancelled':'failed';record.error=record.status==='cancelled'?'AI_CANCELLED':cause.code||'BATCH_PROCESSING_ERROR';markBatch(output,record,indexById,record.error);tracker.emit(record.status==='cancelled'?'batch_cancelled':'batch_failed',{batchId:record.id});
          }
        }
      }
      await Promise.all(Array.from({length:Math.min(actualConcurrency,records.length)},worker));
      const hasFailure=records.some(record=>['failed','skipped'].includes(record.status))||output.questions.some(q=>['rejected','unavailable'].includes(q.ai?.status));
      const hasSourceResults=output.questions.some(q=>q.ai?.status==='not_required'&&q.answerEvidence?.resolvedIndex!==null);
      const status=signal?.aborted?'cancelled':hasFailure?(records.some(record=>record.status==='completed')||hasSourceResults?'partial':'failed'):'completed';
      tracker.emit(status);
      output.processing={version:3,status,fingerprint,provider:provider.name,model:provider.model??null,budget:plan.budget,sharedContexts:plan.contexts,batches:records,progress:tracker.snapshot()};
      return output;
    }finally{
      // An uncooperative custom provider still owns its queue/memory reservation.
      Promise.allSettled(drains).then(release);
      if(!drains.length)release();
    }
  }
  return {process,resume:(input,previousResult,options={})=>process(input,{...options,previousResult}),stats:()=>({activeTasks,reservedDocumentBytes:reservedBytes,maxMemoryBytes,queue:queue.stats()})};
}
module.exports={createLargeDocumentProcessor};
