const {completeRows}=require('./json-recovery');
const {proposeAnswer}=require('./answer-engine');
function validateAnswerResponse(input,text){
  if(typeof text!=='string'||text.length>2*1024*1024)return {error:'AI_RESPONSE_INVALID'};
  let rows,truncated=false;
  try{rows=JSON.parse(text);if(!Array.isArray(rows))return {error:'AI_RESPONSE_INVALID'};}catch{rows=completeRows(text,{array:true});truncated=true;}
  if(rows.length>100)return {error:'AI_RESPONSE_INVALID'};
  const counts=new Map();for(const row of rows)if(typeof row?.id==='string')counts.set(row.id,(counts.get(row.id)||0)+1);
  let recovered=0;const results=input.questions.map(original=>{
    const row=rows.find(row=>row?.id===original.id);
    const fail=(code,field)=>({status:'unavailable',requiresReview:true,errors:[{code,...(field&&{field})}]});
    if(!row)return fail(truncated?'AI_JSON_TRUNCATED':'AI_MISSING_ID');
    if(counts.get(original.id)!==1)return fail('AI_DUPLICATE_ID');
    if(!row||Array.isArray(row)||Object.keys(row).length!==3||!['id','answer','reason'].every(k=>Object.hasOwn(row,k)))return fail('AI_SHAPE_OR_ID_INVALID','record');
    if(typeof row.id!=='string'||!row.id.length||row.id.length>200)return fail('AI_SHAPE_OR_ID_INVALID','id');
    if(row.answer!==null&&!['A','B','C','D'].includes(row.answer))return fail('AI_SHAPE_OR_ID_INVALID','answer');
    if(typeof row.reason!=='string'||!row.reason.trim()||row.reason.length>2000)return fail('AI_SHAPE_OR_ID_INVALID','reason');
    recovered++;
    const answer=proposeAnswer(original,{prompt:original.prompt,options:original.options,answer:{index:row.answer===null?null:'ABCD'.indexOf(row.answer),reason:row.reason}});
    if(answer.error)return {status:'rejected',requiresReview:true,errors:[{code:answer.error}]};
    return {status:'proposed',proposal:{prompt:original.prompt,options:[...original.options]},changes:[],warnings:[],answer:answer.answer,requiresReview:true};
  });
  return recovered?{results,recovery:{truncated,recovered,unresolved:input.questions.length-recovered}}:{error:truncated?'AI_JSON_INVALID':'AI_SHAPE_OR_ID_INVALID'};
}
module.exports={validateAnswerResponse};
