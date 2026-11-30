// Explicit manual live check. Never runs as part of npm test.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
try{const env=require('node:util').parseEnv(fs.readFileSync(path.join(root,'.env'),'utf8'));for(const key of ['GEMINI_API_KEY','GEMINI_MODEL','GEMINI_API_URL','OPENAI_API_KEY','OPENAI_MODEL','OPENAI_API_URL'])if(env[key]!==undefined&&!process.env[key])process.env[key]=env[key];}catch(error){if(error.code!=='ENOENT')throw error;}
const {processText,runAI}=require('../server/quiz-ai');
const {createConfiguredProvider}=require('../server/quiz-ai/providers');
const fixture=require('../tests/fixtures/quiz-ai/ai-sample.json');
async function main(){
 const text=fixture.cases.map((q,index)=>`Question ${index+1}: ${q.prompt}\n${q.options.map((value,i)=>value===null?'':`${String.fromCharCode(65+i)}. ${value}`).filter(Boolean).join('\n')}${q.sourceAnswer?'\nAnswer: '+q.sourceAnswer:''}`).join('\n\n');
 const input=processText(text);
 if(input.questions.length!==20)throw Error('Live fixture must contain exactly 20 questions.');
 let provider;
 try{provider=createConfiguredProvider();}catch(error){if(error.code==='AI_NOT_CONFIGURED'){console.log(JSON.stringify({liveAttempted:false,status:'not_configured'}));return;}throw error;}
 const output=await runAI(input,{provider});
 const checks=fixture.cases.map((q,index)=>({id:input.questions[index].id,expectedIndex:q.expectedIndex,suggestion:output.questions[index].ai.answer?.suggestedIndex??null,status:output.questions[index].ai.status,conflict:output.questions[index].ai.answer?.conflict??false,errors:output.questions[index].ai.errors||[]}));
 const known=checks.filter(check=>check.expectedIndex!==null);
 const summary={liveAttempted:true,...output.aiRun,questions:input.questions.length,knownAnswers:known.length,knownAnswersMatched:known.filter(check=>check.status==='proposed'&&check.suggestion===check.expectedIndex).length,insufficientContext:checks.filter(check=>check.expectedIndex===null).length,insufficientContextLeftUnknown:checks.filter(check=>check.expectedIndex===null&&check.status==='proposed'&&check.suggestion===null).length};
 const directory=path.join(root,'artifacts/quiz-ai-phase2');fs.mkdirSync(directory,{recursive:true});const report=JSON.stringify({summary,checks,input,output},null,2)+'\n';fs.writeFileSync(path.join(directory,`live-${Date.now()}.json`),report,{flag:'wx'});fs.writeFileSync(path.join(directory,'live-report.json'),report);console.log(JSON.stringify(summary,null,2));
}
main().catch(()=>{console.error('Live check failed before a safe report could be produced. No credentials are printed.');process.exitCode=1;});
