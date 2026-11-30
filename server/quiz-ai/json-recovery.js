// Extract only fully closed JSON records. Never invent closing braces or field values.
function completeRows(text,{array=false}={}){
  const start=text.match(array?/^\s*\[/:/^\s*\{\s*"questions"\s*:\s*\[/);if(!start)return [];
  const rows=[];let depth=0,quoted=false,escaped=false,begin=-1;
  for(let i=start[0].length;i<text.length;i++){
    const c=text[i];
    if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}
    if(c==='"'){if(depth===0)break;quoted=true;continue;}
    if(c==='{'){if(depth===0)begin=i;depth++;}
    else if(c==='}'){if(!depth)break;if(--depth===0){try{rows.push(JSON.parse(text.slice(begin,i+1)));}catch{break;}if(rows.length>20)return [];}}
    else if(depth===0&&!/[\s,]/.test(c))break;
  }
  return rows;
}
function recoverResponse(input,text,validate){
  let parsed,rows,truncated=false;
  const wrapped=text.trim().match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);text=wrapped?wrapped[1]:text;
  try{parsed=JSON.parse(text);if(!parsed||Array.isArray(parsed)||Object.keys(parsed).length!==1||!Array.isArray(parsed.questions))return {error:'AI_RESPONSE_INVALID'};rows=parsed.questions;}
  catch{rows=completeRows(text);truncated=true;}
  const counts=new Map();for(const row of rows)if(typeof row?.id==='string')counts.set(row.id,(counts.get(row.id)||0)+1);
  let recovered=0;const results=input.questions.map(q=>{
    const row=rows.find(row=>row?.id===q.id),code=counts.get(q.id)>1?'AI_DUPLICATE_ID':row?'AI_SHAPE_OR_ID_INVALID':truncated?'AI_JSON_TRUNCATED':'AI_MISSING_ID';let diagnostics;
    if(row&&counts.get(q.id)===1){const ids=new Set([q.id]),single={...input,questions:[q],contexts:(input.contexts||[]).map(c=>({...c,questionIds:c.questionIds.filter(id=>ids.has(id))})).filter(c=>c.questionIds.length)};const value=validate(single,JSON.stringify({questions:[row]}));if(!value.error){recovered++;return value.results[0];}diagnostics=value.diagnostics;}
    return {status:'unavailable',requiresReview:true,errors:[{code,...(diagnostics&&{field:diagnostics.field,reason:diagnostics.reason})}]};
  });
  return recovered?{results,recovery:{truncated,recovered,unresolved:input.questions.length-recovered}}:{error:truncated?'AI_JSON_INVALID':'AI_SHAPE_OR_ID_INVALID'};
}
module.exports={completeRows,recoverResponse};
