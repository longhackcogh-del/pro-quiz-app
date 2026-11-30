const {normalizeProposal}=require('./ai-normalizer');
const {proposeAnswer}=require('./answer-engine');
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const exact=(value,keys)=>object(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const text=(value,max=60000)=>typeof value==='string'&&value.trim().length>0&&value.length<=max;
const field=value=>value==='prompt'||/^options\.[0-3]$/.test(value);
function shapeIssue(row){
  if(!object(row))return {field:'record',reason:'expected_object'};
  const required=['id','prompt','options','edits','warnings','answer'],missing=required.find(key=>!Object.hasOwn(row,key));
  if(missing)return {field:missing,reason:'missing_field'};
  if(Object.keys(row).some(key=>![...required,'answerBasis'].includes(key)))return {field:'record',reason:'unexpected_field'};
  if(typeof row.id!=='string')return {field:'id',reason:'expected_string'};
  if(typeof row.prompt!=='string')return {field:'prompt',reason:'expected_string'};
  if(!Array.isArray(row.options)||row.options.length!==4)return {field:'options',reason:'expected_four_choices'};
  if(!object(row.answer))return {field:'answer',reason:'expected_object'};
  if(row.answer.index!==null&&(!Number.isInteger(row.answer.index)||row.answer.index<0||row.answer.index>3))return {field:'answer.index',reason:'expected_index_0_to_3_or_null'};
  if(typeof row.answer.reason!=='string'||!row.answer.reason.trim())return {field:'answer.reason',reason:'expected_nonempty_string'};
  return {field:'record',reason:'schema_constraint_failed'};
}
function rowShape(row){
  if(object(row)&&row.answerBasis==='original'){const {answerBasis,...rest}=row;return rowShape(rest);}
  return exact(row,['id','prompt','options','edits','warnings','answer'])&&text(row.id,200)&&typeof row.prompt==='string'&&row.prompt.length<=60000&&Array.isArray(row.options)&&row.options.length===4&&row.options.every(option=>option===null||text(option))&&Array.isArray(row.warnings)&&row.warnings.length<=10&&row.warnings.every(value=>text(value,1000))&&Array.isArray(row.edits)&&row.edits.length<=5&&row.edits.every(edit=>exact(edit,['field','kind','reason','evidenceQuotes'])&&typeof edit.field==='string'&&field(edit.field)&&['formatting','translation_removal','reconstruction'].includes(edit.kind)&&text(edit.reason,2000)&&Array.isArray(edit.evidenceQuotes)&&edit.evidenceQuotes.length<=10&&edit.evidenceQuotes.every(value=>text(value)))&&exact(row.answer,['index','reason'])&&(row.answer.index===null||Number.isInteger(row.answer.index)&&row.answer.index>=0&&row.answer.index<=3)&&text(row.answer.reason,2000);
}
function validateAIResponse(input,responseText,{recover=false}={}){
  if(typeof responseText!=='string'||responseText.length>2*1024*1024)return {error:'AI_RESPONSE_INVALID'};
  if(recover)return require('./json-recovery').recoverResponse(input,responseText,validateAIResponse);
  let parsed;try{const wrapped=responseText.trim().match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);parsed=JSON.parse(wrapped?wrapped[1]:responseText);}catch{return {error:'AI_JSON_INVALID'};}
  if(!exact(parsed,['questions'])||!Array.isArray(parsed.questions)||parsed.questions.length!==input.questions.length)return {error:'AI_QUESTION_COUNT_MISMATCH'};
  const invalid=parsed.questions.findIndex((row,index)=>!rowShape(row)||row.id!==input.questions[index].id);
  if(invalid>=0)return {error:'AI_SHAPE_OR_ID_INVALID',diagnostics:{questionOffset:invalid,...shapeIssue(parsed.questions[invalid])}};
  return {results:parsed.questions.map((row,index)=>{
    const original=input.questions[index],context=input.preamble+(input.contexts||[]).filter(item=>item.questionIds.includes(original.id)).map(item=>'\n'+item.text).join(''),normalized=normalizeProposal(original,row,context);
    const answer=proposeAnswer(original,row);
    if(answer.error)normalized.errors.push({code:answer.error});
    if(normalized.errors.length){
      const originalProposal={...row,prompt:original.prompt,options:original.options};
      const originalAnswer=row.answerBasis==='original'&&original.options.every(Boolean)?proposeAnswer(original,originalProposal):null;
      return {status:'rejected',errors:normalized.errors,cleaning:{status:'rejected',errors:normalized.errors},...(originalAnswer&&!originalAnswer.error&&{originalAnswer:originalAnswer.answer})};
    }
    return {status:'proposed',proposal:normalized.proposal,changes:normalized.changes,warnings:[...row.warnings],answer:answer.answer,requiresReview:true};
  })};
}
module.exports={validateAIResponse};
