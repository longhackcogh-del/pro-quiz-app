const {extractAnswers}=require('./answer-extraction');
const {maskProtected}=require('./normalize');
const {vietnameseGloss}=require('./ai-normalizer');
function prepareRouting(input){
  const output=extractAnswers(input);
  for(const q of output.questions){
    const evidence=q.answerEvidence,missing=q.options.some(o=>!o?.trim()),source=evidence.resolvedIndex??evidence.suggestedSourceIndex??null;
    const text=maskProtected(q.sourceText),translated=[...text.matchAll(/\([^()]*\)/g)].some(m=>vietnameseGloss(m[0]));
    let mode,needsAI=false;
    const severe=!q.prompt.trim()||Boolean(q.readerWarnings?.length)||q.contentKind==='open_or_unsupported'||q.issues?.some(i=>i.code==='EXTRA_OPTIONS');
    if(severe)mode='insufficient_data';
    else if(evidence.conflict||evidence.ambiguous)mode='conflict_review';
    else if(missing){mode='repair_options';needsAI=true;}
    else if(source!==null){
      const rough=translated||/[ \t]{2,}|[\t\u00a0\u200b]/u.test(text)||q.issues?.some(i=>['OPTION_ORDER_NORMALIZED','TEXT_AFTER_ANSWER'].includes(i.code));
      mode=rough?'clean_only':'source_ready';needsAI=rough;
    }else{mode='infer_answer';needsAI=true;}
    q.routing={mode,needsAI,needsCleaning:translated,sourceIndex:source,specialReview:['conflict_review','insufficient_data'].includes(mode)||evidence.inferredIndices.length>0,missingData:missing||severe,requiresReview:true};
  }
  return output;
}
function localResult(question){return {status:'not_required',requiresReview:true,answer:{sourceIndex:question.answerEvidence.resolvedIndex,suggestedIndex:null,confirmed:false},warnings:[question.routing.mode]};}
module.exports={prepareRouting,localResult};
