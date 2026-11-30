function createProgressTracker(output,records,onProgress,started){
  if(onProgress!==undefined&&typeof onProgress!=='function')throw new TypeError('onProgress cần là một hàm.');
  let callbackErrors=0;
  function snapshot(){
    const batches={waiting:0,running:0,completed:0,failed:0,cancelled:0,skipped:0};
    const processedIds=new Set();
    let processedQuestions=0,attempts=0,unknownAttempts=0,measured=0;
    const routed=output.questions.some(q=>q.routing),local=output.questions.filter(q=>q.routing&&!q.routing.needsAI);
    local.forEach(q=>processedIds.add(q.id));processedQuestions+=local.length;
    const usage={inputTokens:0,outputTokens:0,totalTokens:0};
    for(const record of records){
      batches[record.status]++;
      if(['completed','failed','skipped'].includes(record.status)){processedQuestions+=record.questionIds.length;record.questionIds.forEach(id=>processedIds.add(id));}
      for(const attempt of record.history){
        attempts++;let complete=true,any=false;
        for(const key of Object.keys(usage)){if(Number.isSafeInteger(attempt.usage?.[key])){usage[key]+=attempt.usage[key];any=true;}else complete=false;}
        if(any)measured++;if(!complete)unknownAttempts++;
      }
    }
    const proposed=output.questions.filter(q=>q.ai?.status==='proposed');
    const routingProgress=routed?{sourceAnswerQuestions:output.questions.filter(q=>q.answerEvidence?.resolvedIndex!==null).length,noAIQuestions:local.length,aiRequiredQuestions:output.questions.length-local.length,aiProcessedQuestions:output.questions.filter(q=>q.routing?.needsAI&&processedIds.has(q.id)&&['proposed','rejected'].includes(q.ai?.status)).length,specialReviewQuestions:output.questions.filter(q=>q.routing?.specialReview).length,errorOrMissingQuestions:output.questions.filter(q=>q.routing?.missingData||q.ai?.status==='unavailable'||q.ai?.status==='rejected').length}:{};
    return {...routingProgress,totalQuestions:output.questions.length,processedQuestions,validProposalQuestions:proposed.length,needsReviewQuestions:processedQuestions,requiresHumanReviewTotal:output.questions.length,attentionQuestions:output.questions.filter(q=>processedIds.has(q.id)&&q.ai&&(['rejected','unavailable'].includes(q.ai.status)||(q.ai.answer?.suggestedIndex===null&&(!q.routing||q.ai.answer?.sourceIndex===null))||q.routing?.specialReview||q.routing?.missingData||q.ai.answer?.conflict||q.ai.answer?.sourceAmbiguous)).length,batches,totalBatches:records.length,percent:output.questions.length?Math.round(processedQuestions/output.questions.length*10000)/100:100,elapsedMs:Math.round(performance.now()-started),attempts,usage:measured?{...usage,complete:unknownAttempts===0,unknownAttempts}:null,usageUnknownAttempts:unknownAttempts,callbackErrors};
  }
  return {snapshot,emit(event,detail={}){const value={event,...snapshot(),...detail};try{onProgress?.(structuredClone(value));}catch{callbackErrors++;}return value;}};
}
module.exports={createProgressTracker};
