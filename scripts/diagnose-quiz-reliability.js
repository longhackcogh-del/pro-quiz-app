// Offline only: preserve the file, exercise the real reader and fail the Mock AI deliberately.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {processAdvancedDocument,createSmartDocumentProcessor}=require('../server/quiz-ai');
const {createMockProvider}=require('../server/quiz-ai/providers');
const {reviewQuestion}=require('../server/quiz-ai/import-tasks');
async function diagnose(filePath){
  const buffer=fs.readFileSync(filePath),input=await processAdvancedDocument({buffer,fileName:path.basename(filePath)});let requests=0;
  const result=await createSmartDocumentProcessor({maxRetries:0,provider:createMockProvider(async()=>{requests++;throw Object.assign(Error('Offline only'),{code:'AI_NOT_CONFIGURED'});})}).process(input);
  const questions=result.questions.map(q=>{const dto=reviewQuestion(q);return {id:q.id,mode:q.routing.mode,sourceExplicit:q.answerEvidence.resolvedIndex,sourcePattern:q.answerEvidence.suggestedSourceIndex,resolved:dto.resolvedSuggestionIndex,origin:dto.resolutionOrigin,conflict:dto.conflict,errorCodes:dto.errorCodes,confirmed:dto.confirmed};});
  const report={fileName:path.basename(filePath),sha256:createHash('sha256').update(buffer).digest('hex'),realApiRequests:0,mockRequests:requests,total:questions.length,resolved:questions.filter(q=>q.resolved!==null).length,first25:{count:questions.slice(0,25).length,resolved:questions.slice(0,25).filter(q=>q.resolved!==null).length,conflicts:questions.slice(0,25).filter(q=>q.conflict).length},questions};
  const directory=path.join(__dirname,'../artifacts/quiz-ai-reliability');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'known-document-after.json'),JSON.stringify(report,null,2));return report;
}
if(require.main===module)diagnose(process.argv[2]).then(({questions,...summary})=>console.log(JSON.stringify(summary))).catch(e=>{console.error(e.code||e.name);process.exitCode=1;});
module.exports={diagnose};
