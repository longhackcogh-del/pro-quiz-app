function withoutAI(question){const {ai,...original}=question;return original;}
function mergeBatch(output,record,result,indexById){
  if(!Array.isArray(result.questions)||result.questions.length!==record.questionIds.length)throw new Error('BATCH_RESULT_COUNT_MISMATCH');
  result.questions.forEach((question,index)=>{
    const original=output.questions[indexById.get(record.questionIds[index])];
    if(question.id!==record.questionIds[index]||JSON.stringify(withoutAI(original))!==JSON.stringify(withoutAI(question)))throw new Error('BATCH_RESULT_SOURCE_MISMATCH');
  });
  result.questions.forEach(question=>{output.questions[indexById.get(question.id)].ai=structuredClone(question.ai);});
}
function markBatch(output,record,indexById,code){
  record.questionIds.forEach(id=>{output.questions[indexById.get(id)].ai={status:'unavailable',requiresReview:true,errors:[{code}]};});
}
module.exports={mergeBatch,markBatch,withoutAI};
