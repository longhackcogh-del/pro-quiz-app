const {validAnswer}=require('../ai-suggestions');
const {conclusionConflict}=require('./answer-consistency');

function proposeAnswer(original,proposal) {
  const modelSuggestedIndex=proposal.answer.index;
  if((original.routing?.mode==='clean_only'||original.routing?.mode==='repair_options'&&original.routing.sourceIndex!==null)&&modelSuggestedIndex!==null)return {error:'SOURCE_ANSWER_SOLVING_NOT_ALLOWED'};
  const incomplete=proposal.options.some(option=>!option);
  const suggestedIndex=incomplete?null:modelSuggestedIndex;
  if(modelSuggestedIndex!==null&&!proposal.prompt.trim())return {error:'ANSWER_WITHOUT_PROMPT'};
  const claims=[...proposal.answer.reason.matchAll(/(?:(?:đáp\s*án\s*đúng|phương\s*án\s*đúng)\s*(?:là|:)?\s*|(?:tương\s*ứng\s*với\s*đáp\s*án|chọn\s*đáp\s*án|correct answer is|choose option)\s+)([A-D])\b/giu)].map(match=>match[1].toUpperCase().charCodeAt(0)-65);
  if(modelSuggestedIndex!==null&&claims.some(index=>index!==modelSuggestedIndex))return {error:'ANSWER_REASON_CONFLICT'};
  if(conclusionConflict(proposal.options,modelSuggestedIndex,proposal.answer.reason))return {error:'ANSWER_REASON_CONFLICT'};
  if(modelSuggestedIndex!==null&&(!validAnswer(modelSuggestedIndex)||!proposal.options[modelSuggestedIndex]))return {error:'ANSWER_WITHOUT_VALID_OPTION'};
  const extracted=original.answerEvidence?.resolvedIndex;
  const sourceIndex=validAnswer(extracted)?extracted:original.answerSource==='source'&&validAnswer(original.answerIndex)?original.answerIndex:null;
  return {answer:{sourceIndex,suggestedIndex,modelSuggestedIndex,withheld:incomplete&&modelSuggestedIndex!==null,reason:proposal.answer.reason,...(incomplete&&{withheldReason:'Bộ lựa chọn chưa đầy đủ; chưa dùng đáp án mô hình đề xuất.'}),conflict:sourceIndex!==null&&modelSuggestedIndex!==null&&sourceIndex!==modelSuggestedIndex,sourceAmbiguous:original.answerSource==='unresolved_source',confirmed:false}};
}
module.exports={proposeAnswer};
