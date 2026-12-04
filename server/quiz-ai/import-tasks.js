const {randomUUID}=require('node:crypto');
const {processAdvancedDocument,createSmartDocumentProcessor}=require('./smart-document');
const {createConfiguredProvider,createProvider}=require('./providers');
const {failureReason,needsAnswer}=require('./review-state');
const {resolveAnswer}=require('./answer-resolution');
const error=(code,status=409)=>Object.assign(new Error(code),{code,status});
const size=value=>Buffer.byteLength(JSON.stringify(value??null),'utf8');
const terminal=task=>!['reading','processing','cancelling'].includes(task.status);
function configuredProvider(){
  const limits={maxConcurrency:Number(process.env.QUIZ_AI_CONCURRENCY)||3,requestsPerMinute:Number(process.env.QUIZ_AI_REQUESTS_PER_MINUTE)||10};
  try{return createConfiguredProvider({limits});}catch{return createProvider({name:'Unavailable',limits,generate:async()=>{throw error('AI_NOT_CONFIGURED',503);}});}
}
function reviewQuestion(q){
  const resolution=resolveAnswer(q),ai=q.ai?.status==='proposed'?q.ai:null,answer=ai?.answer??q.ai?.originalAnswer,source=q.answerEvidence?.resolvedIndex??null;
  return {readerWarnings:q.readerWarnings||[],validationErrors:(q.ai?.errors||[]).map(e=>({code:e.code,field:e.field??null,reason:e.reason??null})),cleaningStatus:ai?'validated':q.ai?.status??null,inferenceStatus:answer?.suggestedIndex!=null?'proposed':q.routing?.sourceIndex!=null?'not_required':q.ai?.status??null,resolvedSuggestionIndex:resolution.index,resolutionOrigin:resolution.origin,sourcePatternIndex:q.answerEvidence?.suggestedSourceIndex??null,errorCodes:(q.ai?.errors||[]).map(e=>e.code),blockedData:q.routing?.mode==='insufficient_data',failureReason:failureReason(q),aiStatus:q.ai?.status??null,contextText:q.contextText||null,formatSuggestionIndices:q.answerEvidence?.inferredIndices||[],contentKind:q.contentKind||'multiple_choice',id:q.id,prompt:ai?.proposal?.prompt??q.prompt,options:(ai?.proposal?.options??q.options).map(x=>x??''),sourceText:q.sourceText,answerIndex:null,confirmed:false,answerStatus:'unconfirmed',answerSource:'not_provided',draftAnswerIndex:source,sourceAnswerIndex:source,aiSuggestionIndex:answer?.suggestedIndex??null,aiSuggestionReason:answer?.reason??null,evidence:q.answerEvidence?.items??[],conflict:resolution.conflict,missingData:Boolean(q.routing?.missingData&&!(ai?.proposal?.prompt?.trim()&&ai.proposal.options.every(o=>o?.trim()))),specialReview:Boolean(q.routing?.specialReview),sourceEligible:['source_ready','clean_only'].includes(q.routing?.mode)&&source!==null&&!q.routing?.missingData,warning:q.readerWarnings?.includes('IMAGE_NOT_EXTRACTED')?"Câu hỏi có hình ảnh: hiện chưa hỗ trợ đọc nội dung hình. Hãy đối chiếu tài liệu gốc và bổ sung dữ kiện bằng văn bản; câu này chưa đủ điều kiện xác nhận/lưu.":q.readerWarnings?.includes('WORD_EQUATION_NOT_EXTRACTED')?"Câu có công thức Word chưa đọc được. Hãy bổ sung công thức dạng văn bản hoặc LaTeX trước khi xác nhận.":q.issues?.some(i=>i.code==='EXTRA_OPTIONS')?'Câu có phương án ngoài cấu trúc bốn lựa chọn. Nguồn được giữ, chưa tự chuyển đổi.':q.contentKind==='open_or_unsupported'?'Nội dung tự luận hoặc chưa rõ cấu trúc trắc nghiệm; được giữ nguyên, chưa tự chuyển thành câu A–D.':q.routing?.mode==='insufficient_data'?'Thiếu dữ kiện hoặc có hình/công thức chưa đọc được.':q.ai?.status==='unavailable'?'Chưa xử lý được phần này. Bạn có thể sửa thủ công hoặc xử lý lại phần lỗi.':q.ai?.status==='rejected'?'Đề xuất AI chưa qua kiểm tra. Hãy đối chiếu dữ liệu gốc.':q.answerEvidence?.inferredIndices?.length?'Định dạng được đánh dấu chỉ là gợi ý, chưa phải đáp án đúng.':null};
}
function createImportTasks({provider=configuredProvider(),ttlMs=30*60*1000,maxRunMs=15*60*1000,maxTasks=8,maxPerUser=2,maxBytes=64*1024*1024,maxTaskBytes=32*1024*1024,now=Date.now,processorOptions={}}={}){
  const processor=createSmartDocumentProcessor({provider,...processorOptions}),tasks=new Map(),instanceId=randomUUID();let bytes=0,closed=false;
  function reserve(task,next){if(next>maxTaskBytes||bytes-task.bytes+next>maxBytes)throw error('TASK_MEMORY_LIMIT',503);bytes+=next-task.bytes;task.bytes=next;}
  function remove(task){tasks.delete(task.id);bytes-=task.bytes;task.bytes=0;task.input=null;task.result=null;task.buffer=null;}
  function cleanup(){for(const task of tasks.values())if(terminal(task)&&task.expiresAt<=now())remove(task);}
  const cleaner=setInterval(cleanup,Math.min(60000,Math.max(100,ttlMs)));cleaner.unref();
  function get(owner,id){cleanup();const task=tasks.get(id);if(!task||task.owner!==owner)throw error('TASK_NOT_FOUND',404);return task;}
  function describe(task){return {id:task.id,fileName:task.fileName,status:task.status,stage:task.stage,progress:task.progress,expiresAt:task.expiresAt,canRetry:terminal(task)&&Boolean(task.result?.questions.some(needsAnswer)),hasResult:Boolean(task.result),error:task.error||null,instanceId,temporary:true};}
  async function run(task,previous){
    task.controller=new AbortController();task.status=task.input?'processing':'reading';task.error=null;
    const timer=setTimeout(()=>{task.timedOut=true;task.status='cancelling';task.controller.abort();},maxRunMs);timer.unref();
    try{
      if(!task.input){task.stage='reading';task.input=await processAdvancedDocument({buffer:task.buffer,fileName:task.fileName,signal:task.controller.signal});task.buffer=null;reserve(task,size(task.input));}
      task.releaseReader?.();task.stage='processing';task.status=task.controller.signal.aborted?'cancelling':'processing';
      if(previous){
        const retryIds=new Set(previous.questions.filter(q=>needsAnswer(q)&&(!task.retryIds||task.retryIds.has(q.id))).map(q=>q.id)),questions=task.input.questions.filter(q=>retryIds.has(q.id));
        const input={...task.input,questions,contexts:(task.input.contexts||[]).map(c=>({...c,questionIds:c.questionIds.filter(id=>retryIds.has(id))})).filter(c=>c.questionIds.length)};
        const kept=previous.questions.filter(q=>!retryIds.has(q.id)),fixed=kept.length;
        const progress=value=>({...value,totalQuestions:previous.questions.length,processedQuestions:fixed+value.processedQuestions,percent:Math.round((fixed+value.processedQuestions)/previous.questions.length*10000)/100,sourceAnswerQuestions:kept.filter(q=>q.answerEvidence?.resolvedIndex!=null).length+value.sourceAnswerQuestions,noAIQuestions:kept.filter(q=>!q.routing?.needsAI).length+value.noAIQuestions,aiRequiredQuestions:kept.filter(q=>q.routing?.needsAI).length+value.aiRequiredQuestions,aiProcessedQuestions:kept.filter(q=>q.routing?.needsAI&&['proposed','rejected'].includes(q.ai?.status)).length+value.aiProcessedQuestions,validProposalQuestions:kept.filter(q=>q.ai?.status==='proposed').length+value.validProposalQuestions,requiresHumanReviewTotal:previous.questions.length});
        const smaller=previous.questions.some(q=>retryIds.has(q.id)&&['response_structure','validator'].includes(failureReason(q)));
        const retried=await processor.process(input,{signal:task.controller.signal,maxBatchQuestions:smaller?Math.max(1,Math.floor((task.retryBatchSize??20)/2)):20,onProgress:value=>{task.progress=progress(value);}});
        if(smaller)task.retryBatchSize=Math.max(1,Math.floor((task.retryBatchSize??20)/2));
        const byId=new Map(retried.questions.map(q=>[q.id,q]));
        task.result={...previous,questions:previous.questions.map(q=>byId.get(q.id)||q),processing:{...retried.processing,previousRuns:[...(previous.processing.previousRuns||[]),{status:previous.processing.status,progress:previous.processing.progress}],progress:progress(retried.processing.progress)}};
        if(task.result.questions.some(needsAnswer)&&task.result.processing.status!=='cancelled')task.result.processing.status=task.result.questions.some(q=>!needsAnswer(q))?'partial':'failed';
      }else task.result=await processor.process(task.input,{signal:task.controller.signal,onProgress:value=>{task.progress=value;}});
      reserve(task,size(task.input)+size(task.result));task.progress=task.result.processing.progress;task.status=task.result.processing.status;task.stage='review';
      if(task.timedOut)task.error='TASK_TIMEOUT';
    }catch(e){
      task.error=task.controller.signal.aborted?'TASK_CANCELLED':!task.input?'DOCUMENT_READING_FAILED':['DOCUMENT_LIMIT','TASK_MEMORY_LIMIT','TASK_QUESTION_LIMIT'].includes(e.code)?e.code:'DOCUMENT_PROCESSING_FAILED';
      task.status=task.controller.signal.aborted?'cancelled':'failed';task.stage='review';
      if(e.code==='TASK_MEMORY_LIMIT'){task.input=null;task.result=null;task.buffer=null;reserve(task,0);}
    }finally{clearTimeout(timer);task.releaseReader?.();task.buffer=null;if(!task.result){task.input=null;reserve(task,0);}task.expiresAt=now()+ttlMs;task.controller=null;}
  }
  function start(owner,file){
    cleanup();if(closed)throw error('SERVICE_CLOSED',503);
    if(tasks.size>=maxTasks||[...tasks.values()].filter(t=>t.owner===owner).length>=maxPerUser)throw error('TASK_COUNT_LIMIT',429);
    if([...tasks.values()].some(t=>t.owner===owner&&!terminal(t)))throw error('TASK_ALREADY_RUNNING',409);
    const task={id:randomUUID(),owner,fileName:require('node:path').basename(file.originalname).replace(/[\u0000-\u001f]/g,'').slice(0,255),buffer:file.buffer,input:null,result:null,bytes:0,status:'reading',stage:'reading',progress:null,expiresAt:null};
    reserve(task,file.buffer.length);tasks.set(task.id,task);task.readDone=new Promise(resolve=>{task.releaseReader=resolve;});task.done=run(task);return task;
  }
  function retry(owner,id,{questionIds}={}){const task=get(owner,id);if(!terminal(task))throw error('TASK_ALREADY_RUNNING');if(!task.input||!task.result)throw error('TASK_CANNOT_RETRY');if(!describe(task).canRetry)throw error('TASK_CANNOT_RETRY');if(questionIds!==undefined&&(!Array.isArray(questionIds)||!questionIds.length||questionIds.length>task.input.questions.length||questionIds.some(id=>typeof id!=='string'||!task.input.questions.some(q=>q.id===id))))throw error('TASK_CANNOT_RETRY',400);task.retryIds=questionIds?new Set(questionIds):null;if(!task.result.questions.some(q=>needsAnswer(q)&&(!task.retryIds||task.retryIds.has(q.id))))throw error('TASK_CANNOT_RETRY');task.timedOut=false;task.done=run(task,task.result);return task;}
  return {start,retry,describe,get,list(owner){cleanup();return {instanceId,temporary:true,tasks:[...tasks.values()].filter(t=>t.owner===owner).map(describe)};},cancel(owner,id){const task=get(owner,id);if(!terminal(task)){task.status='cancelling';task.controller?.abort();}return describe(task);},result(owner,id){const task=get(owner,id);if(!terminal(task)||!task.result)throw error('TASK_RESULT_NOT_READY');return {...describe(task),questions:task.result.questions.map(q=>({...reviewQuestion(q),sourceFileName:task.fileName})),retainedContent:task.result.retainedContent||[],unmatchedCount:task.result.answerExtraction?.unmatched.length??0,documentWarnings:task.result.answerExtraction?.issues.map(i=>i.code)??[],diagnostics:{provider:task.result.processing.provider,model:task.result.processing.model,batches:task.result.processing.batches.map(b=>({id:b.id,questionIds:b.questionIds,status:b.status,outputTokens:b.outputTokens,history:b.history.map(h=>({status:h.status,error:h.error??null,httpStatus:h.httpStatus??null,response:h.response??null,recovery:h.recovery??null,usage:h.usage??null}))}))}};},discard(owner,id){const task=get(owner,id);if(!terminal(task))throw error('TASK_ALREADY_RUNNING');remove(task);},cleanup,stats:()=>({tasks:tasks.size,bytes,maxBytes,processor:processor.stats()}),dispose(){closed=true;clearInterval(cleaner);for(const task of tasks.values())task.controller?.abort();}};
}
module.exports={createImportTasks,reviewQuestion};
