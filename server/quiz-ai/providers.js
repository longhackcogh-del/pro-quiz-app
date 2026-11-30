const {aiConfig,generateAI}=require('../ai-client');

// Contract: generate({messages,maxTokens,signal}) -> {text,usage?}. No tools.
function createProvider({name,model,generate,limits={},estimateTokens,answerOnlySchema=false}) {
  if(typeof name!=='string'||!name||typeof generate!=='function')throw new TypeError('Provider cần name và hàm generate.');
  const keys=['maxConcurrency','minIntervalMs','requestsPerMinute','maxQuestions','maxInputCharacters','maxInputTokens','contextWindowTokens','maxOutputTokens','minOutputTokens'];
  if(!limits||typeof limits!=='object'||Object.keys(limits).some(key=>!keys.includes(key)||!Number.isSafeInteger(limits[key])||limits[key]<(key==='minIntervalMs'?0:1))||estimateTokens!==undefined&&typeof estimateTokens!=='function')throw new TypeError('Giới hạn Provider không hợp lệ.');
  if(typeof answerOnlySchema!=='boolean')throw new TypeError('answerOnlySchema không hợp lệ.');
  return Object.freeze({name,model:typeof model==='string'?model:null,generate,answerOnlySchema,limits:Object.freeze({...limits}),...(estimateTokens&&{estimateTokens})});
}

function createConfiguredProvider({limits={}}={}) {
  const config=aiConfig();
  if(!config)throw Object.assign(new Error('Chưa cấu hình kết nối AI trên server.'),{code:'AI_NOT_CONFIGURED'});
  return createProvider({name:config.provider,model:config.model,answerOnlySchema:config.provider==='Gemini',limits:{...limits,minOutputTokens:Math.max(config.provider==='Gemini'?2048:1,limits.minOutputTokens??1)},async generate({messages,maxTokens,signal,responseSchema}){
    let usage=null,diagnostics=null;
    try {
      const text=await generateAI(messages,{jsonMode:true,maxTokens,signal,allowPartial:true,...(config.provider==='Gemini'&&{responseSchema:responseSchema??require('./response-schema').responseSchema}),onDiagnostics:value=>{diagnostics=value;},onUsage:value=>{usage=value;}});
      return {text,usage,diagnostics};
    }catch(error){
      const status=error.httpStatus??Number(error.message.match(/HTTP (\d{3})/)?.[1]);
      throw Object.assign(new Error('Kết nối AI chưa trả được kết quả hợp lệ.'),{code:error.code||'PROVIDER_ERROR',...(Number.isInteger(status)&&{httpStatus:status}),...(Number.isFinite(error.retryAfterMs)&&{retryAfterMs:error.retryAfterMs}),...(diagnostics&&{finishReason:diagnostics.finishReason}),...(usage&&{usage})});
    }
  }});
}

function createMockProvider(reply) {
  return createProvider({name:'Mock',model:'test-only',generate:typeof reply==='function'?reply:async()=>({text:typeof reply==='string'?reply:JSON.stringify(reply)})});
}

module.exports={createProvider,createConfiguredProvider,createMockProvider};
