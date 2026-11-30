const {normalizeText,maskProtected}=require('./normalize');
const LABELS=['A','B','C','D'];

function parseQuestion(originalText,block,index,{numericAnswers=false}={}) {
  const sourceText=originalText.slice(block.start,block.end);
  const content=normalizeText(originalText.slice(block.contentStart,block.end));
  const view=maskProtected(content),tokens=[],issues=[];
  const issue=(code,details={})=>issues.push({code,...details});
  const answerPattern=/(?<![\p{L}\p{N}_])(?:Đáp\s*án|Dáp\s*án|Dap\s*an|Answer)(?:\s+(?:đúng|dung|correct))?[ \t]*[:=\-]?[ \t]*/giu;
  for(const match of view.matchAll(answerPattern)) {
    const value=view.slice(match.index+match[0].length).match(numericAnswers?/^\s*([A-Z1-4])\b/iu:/^\s*([A-Z])\b/iu);
    const atLineStart=!view.slice(view.lastIndexOf('\n',match.index-1)+1,match.index).trim();
    const delimited=/[:=\-][ \t]*$/.test(match[0]);
    if(!delimited&&(!value||!atLineStart))continue;
    let end=match.index+match[0].length+(value?.[0].length||0);
    const canonicalLabel=label=>/^[1-4]$/.test(label)?LABELS[Number(label)-1]:label.toUpperCase();
    const labels=value?[canonicalLabel(value[1])]:[];
    let next;
    while((next=view.slice(end).match(numericAnswers?/^\s*(?:[,/;&+]|và|and|hoặc|or)\s*([A-H1-4])\b/iu:/^\s*(?:[,/;&+]|và|and|hoặc|or)\s*([A-H])\b/iu))){labels.push(canonicalLabel(next[1]));end+=next[0].length;}
    tokens.push({kind:'answer',start:match.index,end,label:labels[0]??null,labels,...(value&&/^[1-4]$/.test(value[1])&&{sourceLabel:value[1]})});
  }
  const optionPattern=/(?<!\S)(?:\(([A-H])\)|([A-H])[ \t]*[.):]|([A-H])[ \t]+[-–—][ \t]+)[ \t]*/giu;
  for(const match of view.matchAll(optionPattern)) {
    if(tokens.some(token=>match.index>=token.start&&match.index<token.end))continue;
    tokens.push({kind:'option',start:match.index,end:match.index+match[0].length,label:(match[1]||match[2]||match[3]).toUpperCase()});
  }
  tokens.sort((a,b)=>a.start-b.start);
  const prompt=content.slice(0,tokens[0]?.start??content.length).trim();
  const rawOptions=[],sourceAnswers=[],notes=[];
  tokens.forEach((token,tokenIndex)=>{
    const end=tokens[tokenIndex+1]?.start??content.length;
    const text=content.slice(token.end,end).trim();
    if(token.kind==='option')rawOptions.push({label:token.label,text,marker:content.slice(token.start,token.end),contentRange:{start:token.start,end}});
    else {
      sourceAnswers.push({label:token.label,labels:token.labels,marker:content.slice(token.start,token.end),contentRange:{start:token.start,end:token.end},...(token.sourceLabel&&{sourceLabel:token.sourceLabel})});
      if(text.replace(/^[\s.,;:)]+/u,'').trim())notes.push(text);
    }
  });
  const choices=LABELS.map(label=>{
    const matches=rawOptions.filter(option=>option.label===label);
    if(!matches.length)issue('MISSING_OPTION',{label});
    else if(matches.length>1)issue('DUPLICATE_OPTION',{label,count:matches.length});
    else if(!matches[0].text)issue('EMPTY_OPTION',{label});
    return {label,text:matches.length===1&&matches[0].text?matches[0].text:null};
  });
  if(!prompt)issue('MISSING_PROMPT');
  const extra=rawOptions.filter(option=>!LABELS.includes(option.label));
  if(extra.length)issue('EXTRA_OPTIONS',{labels:extra.map(option=>option.label)});
  if(rawOptions.filter(option=>LABELS.includes(option.label)).map(option=>option.label).join('')!=='ABCD'&&choices.every(choice=>choice.text!==null))issue('OPTION_ORDER_NORMALIZED');
  const labels=[...new Set(sourceAnswers.flatMap(answer=>answer.labels.length?answer.labels:[null]))];
  let answerIndex=null;
  if(!sourceAnswers.length)issue('MISSING_ANSWER');
  else if(labels.length>1)issue('CONFLICTING_ANSWERS',{labels});
  else if(!LABELS.includes(labels[0]))issue('INVALID_ANSWER_LABEL',{label:labels[0]});
  else if(choices[LABELS.indexOf(labels[0])].text===null)issue('ANSWER_WITHOUT_OPTION',{label:labels[0]});
  else answerIndex=LABELS.indexOf(labels[0]);
  if(sourceAnswers.length>1)issue('MULTIPLE_ANSWER_MARKERS',{count:sourceAnswers.length});
  if(notes.length)issue('TEXT_AFTER_ANSWER');
  if(block.kind==='unnumbered')issue('UNNUMBERED_BLOCK');
  if(block.kind==='numbered')issue('NUMBERED_BOUNDARY');
  if(block.inline)issue('INLINE_QUESTION_BOUNDARY');
  const ambiguous=issues.some(item=>['DUPLICATE_OPTION','EXTRA_OPTIONS','CONFLICTING_ANSWERS','MULTIPLE_ANSWER_MARKERS'].includes(item.code));
  return {id:`question-${index+1}`,importIndex:index+1,sourceNumber:block.number,sourceText,sourceRange:{start:block.start,end:block.end},normalizedText:normalizeText(sourceText),contentText:content,prompt,choices,options:choices.map(choice=>choice.text),detectedOptions:rawOptions,sourceAnswers,notes,answerIndex,answerSource:answerIndex!==null?'source':sourceAnswers.length?'unresolved_source':'not_provided',answerStatus:'unconfirmed',confirmed:false,requiresReview:true,completeness:ambiguous?'ambiguous':(!prompt||choices.some(choice=>choice.text===null)||answerIndex===null?'incomplete':'complete'),issues};
}

module.exports={parseQuestion};
