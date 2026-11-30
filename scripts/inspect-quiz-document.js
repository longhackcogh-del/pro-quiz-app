// Read-only local diagnostics, with an explicitly unavailable Mock Provider. No .env/API calls.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {processAdvancedDocument,createSmartDocumentProcessor}=require('../server/quiz-ai');
const {createMockProvider}=require('../server/quiz-ai/providers');
async function inspect(filePath){
  const buffer=fs.readFileSync(filePath),start=performance.now(),input=await processAdvancedDocument({buffer,fileName:path.basename(filePath)});let mockCalls=0;
  const output=await createSmartDocumentProcessor({provider:createMockProvider(async()=>{mockCalls++;throw Object.assign(Error('Offline diagnostic'),{code:'AI_NOT_CONFIGURED'});}),maxRetries:0}).process(input);
  const report={fileName:path.basename(filePath),sha256:createHash('sha256').update(buffer).digest('hex'),realApiRequests:0,mockCalls,elapsedMs:Math.round(performance.now()-start),questionBlocks:output.questions.length,completeOptions:output.questions.filter(q=>q.options.every(Boolean)).length,explicitAnswers:output.questions.filter(q=>q.answerEvidence.resolvedIndex!==null).length,formatEvidenceQuestions:output.questions.filter(q=>q.answerEvidence.inferredIndices.length).length,openOrUnsupported:output.questions.filter(q=>q.contentKind==='open_or_unsupported').length,retainedBlocks:output.retainedContent.length,profile:output.documentProfile,readerIssues:[...new Set(input.document.issues.map(i=>i.code))],questions:output.questions.map(q=>({id:q.id,sourceNumber:q.sourceNumber,kind:q.contentKind,complete:q.options.every(Boolean),sourceIndex:q.answerEvidence.resolvedIndex,formatIndices:q.answerEvidence.inferredIndices,conflict:q.answerEvidence.conflict,aiStatus:q.ai.status,routing:q.routing.mode}))};
  const dir=path.join(__dirname,'../artifacts/quiz-ai-generalization');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'original-after.json'),JSON.stringify(report,null,2));return report;
}
if(require.main===module){if(!process.argv[2])throw Error('Pass a local DOCX/PDF/TXT path.');inspect(process.argv[2]).then(({questions,profile,...r})=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.code||e.name);process.exitCode=1;});}
module.exports={inspect};
