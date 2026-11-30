// Explicit one-question diagnostic. Never imported by tests; no automatic retries.
if(!process.argv.includes('--live'))throw Error('Use --live only with explicit permission for one real request.');
const fs=require('node:fs'),path=require('node:path');process.loadEnvFile(path.join(__dirname,'../.env'));
const {processAdvancedDocument,createSmartDocumentProcessor}=require('../server/quiz-ai');
const {prepareRouting}=require('../server/quiz-ai/smart-routing'),{planBatches}=require('../server/quiz-ai/batch-planner');
const {createConfiguredProvider}=require('../server/quiz-ai/providers'),{aiConfig}=require('../server/ai-client');
const {reviewQuestion}=require('../server/quiz-ai/import-tasks');
const sample='The government is offering attractive( hấp dẫn ) ............... to encourage(khuyen kich) foreign investment.\n\nA. value added tax ( thuế gia tăng )\nB. tax incentives ( ưu đãi thuế)\nC. labour force\nD. income tax ( thuế thu nhập )';
async function main(){
  const config=aiConfig();if(!config)throw Error('AI_NOT_CONFIGURED');
  const base=createConfiguredProvider(),report={requestCount:0,questionCount:1,provider:config.provider,model:config.model,httpStatus:null,providerCode:null,finishReason:null,usage:null};
  const originalFetch=global.fetch;
  global.fetch=async(url,options)=>{
    if(++report.requestCount>1)throw Error('ONE_REQUEST_LIMIT');
    const response=await originalFetch(url,options);report.httpStatus=response.status;
    try{const data=await response.clone().json();report.providerCode=data.error?.status??data.error?.code??null;report.finishReason=data.candidates?.[0]?.finishReason??data.choices?.[0]?.finish_reason??null;
      report.usage=data.usageMetadata?{inputTokens:data.usageMetadata.promptTokenCount??null,outputTokens:data.usageMetadata.candidatesTokenCount??null,totalTokens:data.usageMetadata.totalTokenCount??null}:data.usage?{inputTokens:data.usage.prompt_tokens??null,outputTokens:data.usage.completion_tokens??null,totalTokens:data.usage.total_tokens??null}:null;
      report.providerText=data.candidates?.[0]?.content?.parts?.filter(p=>!p.thought&&typeof p.text==='string').map(p=>p.text).join('')??data.choices?.[0]?.message?.content??null;
    }catch{}return response;
  };
  try{
    const input=await processAdvancedDocument({buffer:Buffer.from(sample),fileName:'one-sample.txt'}),routed=prepareRouting(input),plan=planBatches(routed,{provider:base});
    report.routing=routed.questions.map(q=>({id:q.id,mode:q.routing.mode,needsAI:q.routing.needsAI}));report.batchPlan=plan.batches;
    const result=await createSmartDocumentProcessor({provider:base,maxRetries:0}).process(input);
    report.input=input;report.result=result;report.review=result.questions.map(reviewQuestion);
    const directory=path.join(__dirname,'../artifacts/quiz-ai-debug');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'one-live.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify({requestCount:report.requestCount,provider:report.provider,model:report.model,httpStatus:report.httpStatus,providerCode:report.providerCode,finishReason:report.finishReason,usage:report.usage,routing:report.routing,batches:result.processing.batches.map(b=>({status:b.status,error:b.error,history:b.history})),review:report.review},null,2));
  }finally{global.fetch=originalFetch;}
}
main().catch(e=>{console.error('Diagnostic failed:',e.code||e.name);process.exitCode=1;});
