// Mock only: never loads .env or creates a configured provider.
const fs=require('node:fs'),path=require('node:path');
const {processSmartText,processAdvancedDocument,createLargeDocumentProcessor,createSmartDocumentProcessor}=require('../server/quiz-ai');
const {createProvider}=require('../server/quiz-ai/providers');
const fixtures=require('../tests/quiz-ai-answer-fixtures');
async function main(){
  const fixture=await fixtures.mixedDocx(),fixturePath=path.join(__dirname,'../tests/fixtures/quiz-ai/answers-formatting.docx');
  fs.writeFileSync(fixturePath,fixture);
  const rows=[];
  for(const count of [300,501,1000])for(const mode of ['clear','none','mixed']){
    const input=processSmartText(Array.from({length:count},(_,i)=>`Question ${i+1}: Pick a value.\nA. One B. Two C. Three D. Four\n${mode==='clear'||mode==='mixed'&&i%2===0?'Answer: A':''}`).join('\n'));
    async function run(smart){let requests=0;const provider=createProvider({name:'Mock',generate:async({messages})=>{
      requests++;const data=JSON.parse(messages[1].content);return {text:JSON.stringify({questions:data.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,edits:[],warnings:[],answer:{index:q.task==='clean_only'?null:0,reason:'Mock only; human review required.'}}))})};
    }}),engine=(smart?createSmartDocumentProcessor:createLargeDocumentProcessor)({provider}),start=performance.now();
      const result=await engine.process(input);return {requests,elapsedMs:Math.round(performance.now()-start),status:result.processing.status,progress:result.processing.progress};
    }
    const before=await run(false),after=await run(true);rows.push({count,mode,beforeRequests:before.requests,afterRequests:after.requests,beforeMs:before.elapsedMs,afterMs:after.elapsedMs,status:after.status,progress:after.progress});
  }
  const docx=await createSmartDocumentProcessor({provider:createProvider({name:'Mock',generate:async({messages})=>{
    const data=JSON.parse(messages[1].content);return {text:JSON.stringify({questions:data.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,edits:[],warnings:[],answer:{index:q.task==='clean_only'?null:0,reason:'Mock only.'}}))})};
  }})}).process(await processAdvancedDocument({buffer:fixture,fileName:path.basename(fixturePath)}));
  const report={kind:'mock-only',realAPICalls:0,notes:'Request counts measured with actual module. No real model or billed tokens measured.',rows,docxExample:{fixture:'tests/fixtures/quiz-ai/answers-formatting.docx',questions:docx.questions.map(q=>({id:q.id,number:q.sourceNumber,scopeId:q.scopeId,answerIndex:q.answerIndex,confirmed:q.confirmed,answerEvidence:q.answerEvidence,routing:q.routing})),unmatched:docx.answerExtraction.unmatched}};
  const directory=path.join(__dirname,'../artifacts/quiz-ai-phase3.1');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'mock-routing.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(rows.map(({count,mode,beforeRequests,afterRequests,status})=>({count,mode,beforeRequests,afterRequests,status})),null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
