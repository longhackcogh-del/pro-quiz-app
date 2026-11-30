// Offline evaluation only: no configured provider, no .env, no real API calls.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {processSmartText,processAdvancedDocument,createSmartDocumentProcessor}=require('../server/quiz-ai');
const {createMockProvider}=require('../server/quiz-ai/providers');
const {renderText,renderDocx}=require('../tests/generalization-fixtures');
async function evaluate(spec,format){
  const start=performance.now(),text=renderText(spec);
  const input=format==='txt'?processSmartText(text):await processAdvancedDocument({buffer:format==='docx'?await renderDocx(spec):require('../tests/document-fixtures').pdf(text),fileName:'anonymous.'+format});
  let requests=0;
  const result=await createSmartDocumentProcessor({provider:createMockProvider(async({messages})=>{requests++;const data=JSON.parse(messages[1].content);return {text:JSON.stringify({questions:data.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,edits:[],warnings:[],answer:{index:null,reason:'Offline fixture; no model answer is being evaluated.'}}))})};}),maxRetries:0}).process(input);
  let recognized=0,promptExact=0,optionTotal=0,optionCorrect=0,explicitGold=0,explicitPredicted=0,explicitCorrect=0,formatGold=0,formatCorrect=0,formatPredicted=0,formatFalse=0;
  const mismatches=[];
  spec.questions.forEach((gold,i)=>{
    const q=result.questions[i];if(!q){mismatches.push({question:i+1,kind:'missing_question'});return;}
    if(q.sourceNumber===String(i+1)&&q.prompt.trim())recognized++;else mismatches.push({question:i+1,kind:'prompt_boundary'});
    if(q.prompt===require('../server/quiz-ai/normalize').normalizeText(gold.prompt))promptExact++;else mismatches.push({question:i+1,kind:'prompt_text_difference'});
    if(gold.options.length)gold.options.forEach((o,j)=>{optionTotal++;if(q.options[j]===o)optionCorrect++;else mismatches.push({question:i+1,kind:'option',index:j});});
    if(gold.source!==undefined)explicitGold++;
    if(q.answerEvidence.resolvedIndex!==null){explicitPredicted++;if(q.answerEvidence.resolvedIndex===gold.source)explicitCorrect++;else mismatches.push({question:i+1,kind:'explicit_answer'});}
    const marked=format==='docx'&&!gold.decorative?gold.marked||[]:[];formatGold+=marked.length;
    for(const index of q.answerEvidence.inferredIndices){formatPredicted++;if(marked.includes(index))formatCorrect++;else formatFalse++;}
  });
  const ranges=[...result.questions.map(q=>({range:q.sourceRange,text:q.sourceText})),...(result.retainedContent||[])].sort((a,b)=>a.range.start-b.range.start);
  let cursor=0,preserved=true;for(const part of ranges){if(part.range.start!==cursor||part.text!==input.originalText.slice(part.range.start,part.range.end))preserved=false;cursor=part.range.end;}preserved&&=cursor===input.originalText.length&&result.originalText===input.originalText;
  const ratio=(a,b)=>b?a/b:null;
  return {group:spec.id,format,expectedQuestions:spec.questions.length,detectedQuestions:result.questions.length,questionRecall:ratio(recognized,spec.questions.length),questionPrecision:ratio(recognized,result.questions.length),exactPromptTextRate:ratio(promptExact,spec.questions.length),optionAccuracy:ratio(optionCorrect,optionTotal),explicitPrecision:ratio(explicitCorrect,explicitPredicted),explicitMissRate:ratio(explicitGold-explicitCorrect,explicitGold),formatCandidatePrecision:ratio(formatCorrect,formatPredicted),formatMissRate:ratio(formatGold-formatCorrect,formatGold),formatFalsePositiveCount:formatFalse,textPreservation:preserved?1:0,aiRequests:requests,elapsedMs:Math.round(performance.now()-start),humanReviewQuestions:result.questions.filter(q=>q.requiresReview).length,specialReviewQuestions:result.processing.progress.specialReviewQuestions,counts:{recognized,promptExact,optionCorrect,optionTotal,explicitGold,explicitPredicted,explicitCorrect,formatGold,formatPredicted,formatCorrect},mismatches};
}
async function evaluateAll(){
  const root=path.join(__dirname,'../tests/fixtures/quiz-ai'),manifest=JSON.parse(fs.readFileSync(path.join(root,'generalization-eval-manifest.json'))),data=fs.readFileSync(path.join(root,manifest.file));
  if(createHash('sha256').update(data).digest('hex')!==manifest.sha256)throw Error('Evaluation set changed after freezing');
  const rows=[];for(const spec of JSON.parse(data))for(const format of ['txt','docx'])rows.push(await evaluate(spec,format));
  for(const spec of JSON.parse(data).filter(s=>['network-operating-systems','science-parentheses','long-theory'].includes(s.id)))rows.push(await evaluate(spec,'pdf'));
  const report={kind:'offline-evaluation',realApiRequests:0,evaluationSha256:manifest.sha256,notes:'Synthetic independent content/labels, shared file renderer. Metrics describe extraction and marking evidence, not correctness of subject answers or arbitrary real documents. null means no denominator.',rows};
  const dir=path.join(__dirname,'../artifacts/quiz-ai-generalization');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'evaluation.json'),JSON.stringify(report,null,2));return report;
}
if(require.main===module)evaluateAll().then(r=>console.log(JSON.stringify(r.rows.map(({group,format,detectedQuestions,optionAccuracy,explicitMissRate,formatFalsePositiveCount,textPreservation,mismatches})=>({group,format,detectedQuestions,optionAccuracy,explicitMissRate,formatFalsePositiveCount,textPreservation,mismatches})),null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={evaluate,evaluateAll};
