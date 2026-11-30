// Mock-only benchmark: no configured provider, API key or external AI call.
const fs=require('node:fs'),path=require('node:path');
const {processText,createLargeDocumentProcessor}=require('../server/quiz-ai');
const {createMockProvider}=require('../server/quiz-ai/providers');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const document=count=>processText(Array.from({length:count},(_,index)=>`Question ${index+1}: Mock benchmark ${index+1}.\nA. One B. Two C. Three D. Four`).join('\n\n'));
function reply(payload){return {text:JSON.stringify({questions:payload.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,edits:[],warnings:[],answer:{index:0,reason:'Mock output; not a correctness benchmark.'}}))}),usage:null};}
async function main(){
 const rows=[],progress=[];
 for(const count of [1,20,21,100,300,501,1000]){
  let active=0,peak=0,calls=0;
  const provider=createMockProvider(async({messages})=>{active++;peak=Math.max(peak,active);calls++;await sleep(5);active--;return reply(JSON.parse(messages[1].content));});
  const engine=createLargeDocumentProcessor({provider}),started=performance.now();
  const output=await engine.process(document(count),{onProgress:event=>{if(count===1000&&(event.event==='started'||event.event==='batch_completed'&&event.batches.completed===1||event.event==='completed'))progress.push(event);}});
  rows.push({questions:count,batches:output.processing.batches.length,providerCalls:calls,peakActive:peak,elapsedMs:Math.round(performance.now()-started),status:output.processing.status,tokenUsage:output.processing.progress.usage});
 }
 const source=document(60),calls={};let fail=true;
 const provider=createMockProvider(async({messages})=>{const payload=JSON.parse(messages[1].content),id=payload.questions[0].id;calls[id]=(calls[id]||0)+1;await sleep(2);return fail&&id==='question-21'?{text:'{invalid'}:reply(payload);});
 const engine=createLargeDocumentProcessor({provider}),first=await engine.process(source);fail=false;
 const resumed=await engine.resume(source,first);
 const recovery={initialStatus:first.processing.status,initialBatches:first.processing.progress.batches,resumedStatus:resumed.processing.status,resumedBatches:resumed.processing.progress.batches,providerCallsPerBatch:calls,successfulResultPreserved:JSON.stringify(first.questions[0].ai)===JSON.stringify(resumed.questions[0].ai)};
 const report={kind:'mock-only',simulatedProviderDelayMs:5,notes:'Wall-clock includes parsing/planning/validation/merging. No real model or token billing is measured.',rows,progress,recovery};
 const directory=path.resolve(__dirname,'../artifacts/quiz-ai-phase3');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'mock-benchmark.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error.code||'MOCK_BENCHMARK_FAILED');process.exitCode=1;});
