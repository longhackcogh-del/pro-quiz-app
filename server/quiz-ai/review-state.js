const valid=index=>Number.isInteger(index)&&index>=0&&index<4;
function failureReason(q){
  if(q.routing?.mode==='insufficient_data')return 'missing_data';
  if(q.answerEvidence?.conflict||q.answerEvidence?.ambiguous)return 'conflict';
  const codes=(q.ai?.errors||[]).map(e=>e.code);
  if(codes.some(code=>/JSON|SHAPE|COUNT|RESPONSE_INVALID|MISSING_ID|DUPLICATE_ID|OUTPUT_TRUNCATED/.test(code)))return 'response_structure';
  if(q.ai?.status==='rejected')return 'validator';
  if(q.ai?.status==='unavailable')return 'api';
  if(q.ai?.status==='proposed'&&!valid(q.ai.answer?.suggestedIndex)&&q.answerEvidence?.resolvedIndex==null&&q.answerEvidence?.suggestedSourceIndex==null){
    const explanation=[...(q.ai.warnings||[]),q.ai.answer?.reason||''].join(' ');
    if(/missing (?:context|passage)|thiếu (?:ngữ cảnh|đoạn văn)|không có đoạn văn/i.test(explanation))return 'missing_context';
    if(q.routing?.missingData||/missing (?:data|facts|information)|thiếu (?:dữ kiện|thông tin)/i.test(explanation))return 'missing_data';
    return 'undetermined';
  }
  if(q.routing?.missingData)return 'missing_data';
  return null;
}
function needsAnswer(q){return q.routing?.needsAI&&(!q.ai||['unavailable','rejected'].includes(q.ai.status)||q.ai.status==='proposed'&&!valid(q.ai.answer?.suggestedIndex)&&q.answerEvidence?.resolvedIndex==null);}
module.exports={failureReason,needsAnswer};
