const {performance}=require('node:perf_hooks');
const {buildMessages}=require('./ai-prompts');
const {validateAIResponse}=require('./ai-validator');
const {answerOnly,buildAnswerMessages,answerResponseSchema}=require('./answer-contract');
const MAX_QUESTIONS=20,MAX_INPUT_CHARACTERS=120000;

function validateInput(input){
  if(!input||input.version!==1||typeof input.originalText!=='string'||typeof input.preamble!=='string'||!Array.isArray(input.questions)||input.questions.some(question=>!question||typeof question.id!=='string'||typeof question.prompt!=='string'||typeof question.sourceText!=='string'||question.confirmed!==false||question.answerStatus!=='unconfirmed'||!Array.isArray(question.options)||question.options.length!==4||question.options.some(option=>option!==null&&typeof option!=='string'))||new Set(input.questions.map(question=>question.id)).size!==input.questions.length)throw new TypeError('Cần kết quả hợp lệ từ QuizAI giai đoạn 1.');
  if(input.contexts!==undefined&&(!Array.isArray(input.contexts)||input.contexts.some(context=>!context||typeof context.id!=='string'||typeof context.text!=='string'||!Array.isArray(context.questionIds)||context.questionIds.some(id=>!input.questions.some(q=>q.id===id)))))throw new TypeError('Ngữ cảnh dùng chung không hợp lệ.');
}
async function runAI(input,{provider,timeoutMs=60000,signal,maxTokens=12000}={}) {
  validateInput(input);
  if(!provider||typeof provider.generate!=='function'||typeof provider.name!=='string')throw new TypeError('Cần truyền AI Provider.');
  if(!Number.isFinite(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw new TypeError('timeoutMs cần từ 1 đến 60000.');
  if(!Number.isSafeInteger(maxTokens)||maxTokens<1||maxTokens>12000)throw new TypeError('maxTokens không hợp lệ.');
  if(signal!==undefined&&!(signal instanceof AbortSignal))throw new TypeError('signal cần là AbortSignal.');
  const started=performance.now(),output=structuredClone(input);
  output.questions.forEach(question=>{delete question.ai;});
  const metadata={provider:provider.name,model:provider.model??null,usage:null,durationMs:0};
  const finish=(status,results,error)=>{
    output.questions=output.questions.map((question,index)=>({...question,ai:results?.[index]||{status:'unavailable',errors:[{code:error}]}}));
    output.aiRun={...metadata,status,durationMs:Math.round(performance.now()-started),proposed:output.questions.filter(question=>question.ai.status==='proposed').length,rejected:output.questions.filter(question=>question.ai.status==='rejected').length,...(error&&{error})};
    return output;
  };
  if(signal?.aborted)return finish('cancelled',null,'AI_CANCELLED');
  if(!input.questions.length)return finish('empty',[]);
  if(input.questions.length>MAX_QUESTIONS)return finish('limit_exceeded',null,'PHASE2_SMALL_SET_LIMIT');
  const compact=answerOnly(input,provider),messages=compact?buildAnswerMessages(input):buildMessages(input);
  metadata.responseKind=compact?'answer':'content';
  if(messages.reduce((total,message)=>total+message.content.length,0)>MAX_INPUT_CHARACTERS)return finish('limit_exceeded',null,'AI_INPUT_TOO_LARGE');
  const controller=new AbortController(),combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;let timer,timedOut=false,onAbort;
  try{
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{timedOut=true;controller.abort();reject(new Error('timeout'));},timeoutMs);});
    const cancelled=new Promise((_,reject)=>{onAbort=()=>reject(new Error('cancelled'));signal?.addEventListener('abort',onAbort,{once:true});});
    const reply=await Promise.race([Promise.resolve().then(()=>{if(combined.aborted)throw new Error('cancelled');return provider.generate({messages,maxTokens,signal:combined,...(compact&&{responseSchema:answerResponseSchema})});}),timeout,cancelled]);
    if(reply?.usage&&['inputTokens','outputTokens','totalTokens'].every(key=>reply.usage[key]===null||Number.isSafeInteger(reply.usage[key])&&reply.usage[key]>=0))metadata.usage={inputTokens:reply.usage.inputTokens,outputTokens:reply.usage.outputTokens,totalTokens:reply.usage.totalTokens};
    if(reply?.diagnostics){metadata.response={finishReason:reply.diagnostics.finishReason??null,outputCharacters:reply.text?.length??0};if(Number.isInteger(reply.diagnostics.httpStatus))metadata.httpStatus=reply.diagnostics.httpStatus;}
    const validated=compact?require('./answer-response').validateAnswerResponse(input,reply?.text):validateAIResponse(input,reply?.text,{recover:input.questions.some(q=>q.routing)});
    if(validated.error)return finish('invalid_response',null,validated.error);
    if(validated.recovery)metadata.recovery=validated.recovery;
    return finish(validated.results.some(result=>result.status!=='proposed')?'partial':'success',validated.results);
  }catch(error){
    const known=['AI_NOT_CONFIGURED','AI_NETWORK_ERROR','AI_TIMEOUT','AI_OUTPUT_TRUNCATED','AI_RESPONSE_EMPTY','AI_JSON_INVALID'];
    const network=['ECONNRESET','ECONNREFUSED','EAI_AGAIN','ENETUNREACH','ETIMEDOUT'].includes(error.code);
    const code=signal?.aborted?'AI_CANCELLED':timedOut?'AI_TIMEOUT':network?'AI_NETWORK_ERROR':known.includes(error.code)?error.code:'AI_PROVIDER_ERROR';
    if(Number.isInteger(error.httpStatus)&&error.httpStatus>=400&&error.httpStatus<600)metadata.httpStatus=error.httpStatus;
    if(Number.isSafeInteger(error.retryAfterMs)&&error.retryAfterMs>=0)metadata.retryAfterMs=error.retryAfterMs;
    if(error.finishReason)metadata.response={finishReason:error.finishReason,outputCharacters:error.outputCharacters??0};
    if(error.usage)metadata.usage=error.usage;
    metadata.retryable=!signal?.aborted&&([408,429,500,502,503,504].includes(metadata.httpStatus)||['AI_TIMEOUT','AI_NETWORK_ERROR'].includes(code));
    return finish(signal?.aborted?'cancelled':'provider_error',null,code);
  }finally{clearTimeout(timer);if(onAbort)signal?.removeEventListener('abort',onAbort);}
}
module.exports={runAI,MAX_QUESTIONS,validateInput};
