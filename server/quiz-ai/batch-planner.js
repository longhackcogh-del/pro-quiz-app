const {buildMessages}=require('./ai-prompts');
const {validateInput}=require('./ai-engine');
const {answerOnly,buildAnswerMessages}=require('./answer-contract');

function sharedContexts(input,provided=[]){
  const ids=new Set(input.questions.map(question=>question.id));
  if(!Array.isArray(provided))throw new TypeError('contexts cần là một mảng.');
  const contexts=provided.map(context=>{
    if(!context||typeof context.id!=='string'||!context.id||typeof context.text!=='string'||!Array.isArray(context.questionIds)||!context.questionIds.length||context.questionIds.some(id=>!ids.has(id)))throw new TypeError('Ánh xạ ngữ cảnh không hợp lệ.');
    return {id:context.id,text:context.text,questionIds:[...new Set(context.questionIds)],origin:'provided'};
  });
  let contextBytes=contexts.reduce((sum,context)=>sum+Buffer.byteLength(context.text,'utf8'),0);
  if(contexts.length>256||contextBytes>12*1024*1024)throw Object.assign(new RangeError('Ngữ cảnh vượt ngân sách.'),{code:'CONTEXT_MEMORY_LIMIT'});
  if(new Set(contexts.map(context=>context.id)).size!==contexts.length)throw new TypeError('ID ngữ cảnh bị trùng.');
  for(const match of input.originalText.matchAll(/^[^\r\n]*Read[^\r\n]*(?:passage|text)[^\r\n]*questions?\s+(\d+)\s*[-–—]\s*(\d+)[^\r\n]*/gimu)){
    const first=input.questions.find(question=>question.sourceRange?.start>=match.index+match[0].length&&Number(question.sourceNumber)===Number(match[1]));
    if(!first)continue;
    const firstIndex=input.questions.indexOf(first),selected=[];
    for(const question of input.questions.slice(firstIndex)){
      const number=Number(question.sourceNumber);if(!Number.isInteger(number)||number<Number(match[1])||number>Number(match[2]))break;
      selected.push(question.id);
    }
    const text=input.originalText.slice(match.index,first.sourceRange.start);
    if(!selected.length||input.preamble.includes(text))continue;
    if(contexts.some(context=>context.text===text&&selected.every(id=>context.questionIds.includes(id))))continue;
    const id='inferred-passage-'+match.index;
    const existing=contexts.find(context=>context.id===id);
    if(existing){if(existing.text===text&&selected.every(id=>existing.questionIds.includes(id)))continue;throw new TypeError('ID ngữ cảnh suy ra bị trùng.');}
    contextBytes+=Buffer.byteLength(text,'utf8');if(contexts.length>=256||contextBytes>12*1024*1024)throw Object.assign(new RangeError('Ngữ cảnh vượt ngân sách.'),{code:'CONTEXT_MEMORY_LIMIT'});
    contexts.push({id,text,questionIds:selected,origin:'inferred'});
  }
  return contexts;
}

function makeBatchInput(input,questions,contexts){
  const ids=new Set(questions.map(question=>question.id));
  return {version:1,originalText:questions.map(question=>question.sourceText).join(''),preamble:input.preamble,questions,contexts:contexts.filter(context=>context.questionIds.some(id=>ids.has(id))).map(context=>({...context,questionIds:context.questionIds.filter(id=>ids.has(id))}))};
}

function planBatches(input,{provider,contexts:provided=input.contexts||[],maxQuestions=20,maxInputCharacters=120000,maxInputTokens=32000,contextWindowTokens=64000,maxOutputTokens=12000}={}){
  validateInput(input);
  const limits=provider.limits||{};
  const budget={maxQuestions:Math.min(20,maxQuestions,limits.maxQuestions??20),maxInputCharacters:Math.min(120000,maxInputCharacters,limits.maxInputCharacters??120000),maxInputTokens:Math.min(maxInputTokens,limits.maxInputTokens??maxInputTokens),contextWindowTokens:Math.min(contextWindowTokens,limits.contextWindowTokens??contextWindowTokens),maxOutputTokens:Math.min(12000,maxOutputTokens,limits.maxOutputTokens??12000),minOutputTokens:limits.minOutputTokens??1};
  if(Object.values(budget).some(value=>!Number.isSafeInteger(value)||value<1))throw new TypeError('Ngân sách lô không hợp lệ.');
  const contexts=sharedContexts(input,provided),batches=[];
  function measure(questions){
    const batch=makeBatchInput(input,questions,contexts),compact=answerOnly(batch,provider),messages=compact?buildAnswerMessages(batch):buildMessages(batch);
    const characters=messages.reduce((sum,message)=>sum+message.content.length,0),bytes=Buffer.byteLength(JSON.stringify(messages),'utf8');
    const estimate=provider.estimateTokens?provider.estimateTokens(messages):bytes+256;
    if(!Number.isSafeInteger(estimate)||estimate<0)throw new TypeError('Provider trả ước lượng token không hợp lệ.');
    const requiredOutputTokens=256+questions.reduce((sum,q)=>sum+(compact?Buffer.byteLength(q.id,'utf8')+256:Buffer.byteLength(JSON.stringify({id:q.id,prompt:q.prompt,options:q.options}),'utf8')+320+(q.routing?.mode==='clean_only'?Math.ceil(q.sourceText.length/2):0)),0);
    const outputTokens=Math.max(budget.minOutputTokens,Math.min(budget.maxOutputTokens,Math.max(2048,requiredOutputTokens)));
    return {responseKind:compact?'answer':'content',characters,bytes,estimatedInputTokens:estimate,requiredOutputTokens,outputTokens,fits:requiredOutputTokens<=budget.maxOutputTokens&&questions.length<=budget.maxQuestions&&characters<=budget.maxInputCharacters&&estimate<=budget.maxInputTokens&&outputTokens<=budget.maxOutputTokens&&estimate+outputTokens<=budget.contextWindowTokens};
  }
  let pending=[];
  const flush=()=>{if(pending.length){batches.push({id:'batch-'+(batches.length+1),questionIds:pending.map(q=>q.id),...measure(pending),oversized:false});pending=[];}};
  const compactQuestion=q=>answerOnly({questions:[q]},provider);
  const ordered=provider.answerOnlySchema?[...input.questions.filter(compactQuestion),...input.questions.filter(q=>!compactQuestion(q))]:input.questions;
  for(const question of ordered){
    if(pending.length&&provider.answerOnlySchema&&compactQuestion(pending[0])!==compactQuestion(question))flush();
    if(measure([...pending,question]).fits){pending.push(question);continue;}
    flush();const single=measure([question]);
    if(!single.fits)batches.push({id:'batch-'+(batches.length+1),questionIds:[question.id],...single,oversized:true});
    else pending=[question];
  }
  flush();return {budget,contexts,batches};
}
module.exports={planBatches,makeBatchInput,sharedContexts};
