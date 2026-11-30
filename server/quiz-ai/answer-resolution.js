const valid=index=>Number.isInteger(index)&&index>=0&&index<4;
function resolveAnswer(q){
  const evidence=q.answerEvidence||{},source=evidence.resolvedIndex??evidence.suggestedSourceIndex??null;
  const ai=q.ai?.status==='proposed'?q.ai.answer:q.ai?.originalAnswer;
  const conflict=Boolean(evidence.conflict||evidence.ambiguous||ai?.conflict||valid(source)&&valid(ai?.suggestedIndex)&&source!==ai.suggestedIndex);
  if(conflict)return {index:null,origin:null,conflict:true};
  if(valid(source))return {index:source,origin:evidence.resolvedIndex!=null?'explicit_source':'format_pattern',conflict:false};
  if(valid(ai?.suggestedIndex))return {index:ai.suggestedIndex,origin:'ai',conflict:false};
  return {index:null,origin:null,conflict:false};
}
module.exports={resolveAnswer};
