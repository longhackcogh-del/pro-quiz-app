const valid=index=>Number.isInteger(index)&&index>=0&&index<4;
function importProvenance(q){
  if(!q.contentKind||typeof q.id!=='string')return null;
  const kind=q.manualAnswer?'manual':valid(q.sourceAnswerIndex)&&q.sourceAnswerIndex===q.answerIndex?'source':valid(q.sourcePatternIndex)&&q.sourcePatternIndex===q.answerIndex?'source_pattern':valid(q.aiSuggestionIndex)&&q.aiSuggestionIndex===q.answerIndex?'ai':'manual';
  return JSON.stringify({kind,confirmedByUser:q.confirmed===true,draftId:q.id,fileName:typeof q.sourceFileName==='string'?q.sourceFileName:null,sourceAnswerIndex:valid(q.sourceAnswerIndex)?q.sourceAnswerIndex:null,sourcePatternIndex:valid(q.sourcePatternIndex)?q.sourcePatternIndex:null,aiSuggestionIndex:valid(q.aiSuggestionIndex)?q.aiSuggestionIndex:null,contextText:typeof q.contextText==='string'?q.contextText:null,evidence:(Array.isArray(q.evidence)?q.evidence:[]).slice(0,20).filter(e=>e&&typeof e==='object').map(e=>({index:valid(e.index)?e.index:null,type:String(e.type||''),strength:String(e.strength||''),location:e.location||null}))});
}
module.exports={importProvenance};
