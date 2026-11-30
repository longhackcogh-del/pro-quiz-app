const {parseQuestion}=require('./parse');
const {normalizeText}=require('./normalize');
const {profileDocument}=require('./document-profile');
function structuredQuestions(layout,structure,masked){
  const profile=profileDocument({...layout,text:masked},structure);
  const headers=profile.questions.length?profile.questions:layout.text.trim()?[{start:0,contentStart:0,number:null,kind:'unnumbered',inline:false}]:[];
  const questions=headers.map((header,index)=>{
    const next=headers[index+1]?.start??layout.text.length;
    const end=structure.blocks.find(b=>(b.heading||b.keyMode||/^(?:Read\b[^\n]*(?:passage|text)|Đọc\b[^\n]*(?:đoạn|văn))/iu.test(b.text.trim()))&&b.range.start>header.start&&b.range.start<next)?.range.start??next;
    const block={...header,end},numericAnswers=profile.options.some(o=>o.start>=header.contentStart&&o.start<end&&/^[1-4]$/.test(o.label)),q=parseQuestion(masked,block,index,{numericAnswers});
    const stop=structure.blocks.find(b=>(b.heading||b.keyMode||/^(?:Giải thích|Lời giải|Explanation|Solution)\s*:/iu.test(b.text.trim()))&&b.range.start>header.start&&b.range.start<end)?.range.start??end;
    const candidates=profile.options.filter(o=>o.start>=header.contentStart&&o.start<stop);
    // Do not reinterpret a numbered prose list or duplicate labels as a clean set.
    const spans=candidates.map((o,i)=>({...o,end:candidates[i+1]?.start??stop}));
    if(spans.length){
      const answer=layout.text.slice(header.contentStart,stop).search(/(?:Đáp\s*án|Dap\s*an|Answer)(?:\s+(?:đúng|correct))?\s*[:=]/iu),answerAt=answer<0?stop:header.contentStart+answer;
      q.prompt=normalizeText(masked.slice(header.contentStart,spans[0].start));
      q.optionSpans=spans.filter(o=>o.start<answerAt).map(o=>({...o,end:Math.min(o.end,answerAt)}));
      const choices='ABCD'.split('').map((label,i)=>{const found=q.optionSpans.filter(o=>o.index===i);return {label,text:found.length===1?normalizeText(masked.slice(found[0].contentStart,found[0].end))||null:null};});
      q.choices=choices;q.options=choices.map(o=>o.text);
      const labels=[...new Set(q.sourceAnswers.flatMap(a=>a.labels))];
      if(labels.length===1&&'ABCD'.includes(labels[0])&&q.options['ABCD'.indexOf(labels[0])]){q.answerIndex='ABCD'.indexOf(labels[0]);q.answerSource='source';q.issues=q.issues.filter(i=>i.code!=='ANSWER_WITHOUT_OPTION');}
      q.issues=q.issues.filter(i=>!['MISSING_PROMPT','MISSING_OPTION','DUPLICATE_OPTION','EMPTY_OPTION'].includes(i.code));
      if(!q.prompt)q.issues.push({code:'MISSING_PROMPT'});
      choices.forEach((o,i)=>{if(!o.text)q.issues.push({code:'MISSING_OPTION',label:o.label});if(q.optionSpans.filter(s=>s.index===i).length>1)q.issues.push({code:'DUPLICATE_OPTION',label:o.label});});
    }
    q.sourceText=layout.text.slice(header.start,end);q.sourceRange={start:header.start,end};
    q.contentKind=q.options.every(o=>o===null)?'open_or_unsupported':'multiple_choice';
    q.contentFeatures={math:/\\[([]|\$|[∫∑√∞±≤≥]/u.test(q.sourceText),code:/```|#include|\bdef\s+\w+\(|\bint\s+main\s*\(/m.test(q.sourceText),parentheses:/\([^()]+\)/u.test(q.sourceText),explanation:/(?:Giải thích|Lời giải|Explanation|Solution)\s*:/iu.test(q.sourceText)};
    q.requiresReview=true;q.confirmed=false;q.answerStatus='unconfirmed';
    q.completeness=q.options.some(o=>!o)||!q.prompt||q.answerIndex===null?'incomplete':'complete';
    return q;
  });
  // All non-question spans remain available, including unsupported prose and passages.
  const retained=[];let cursor=0;for(const q of questions){if(q.sourceRange.start>cursor)retained.push({range:{start:cursor,end:q.sourceRange.start},text:layout.text.slice(cursor,q.sourceRange.start)});cursor=q.sourceRange.end;}
  if(cursor<layout.text.length)retained.push({range:{start:cursor,end:layout.text.length},text:layout.text.slice(cursor)});
  profile.summary.questionTypes={multipleChoice:questions.filter(q=>q.contentKind==='multiple_choice').length,openOrUnsupported:questions.filter(q=>q.contentKind==='open_or_unsupported').length};
  profile.summary.labelVariants=[...new Set(profile.options.map(o=>/^[1-4]$/.test(o.label)?'numeric':o.label===o.label.toUpperCase()?'uppercase':'lowercase'))];
  profile.summary.optionLayouts={inTables:questions.filter(q=>q.optionSpans?.some(o=>layout.paragraphs.some(p=>p.location?.table&&o.start>=p.range.start&&o.start<=p.range.end))).length,sameLine:questions.filter(q=>q.optionSpans?.some((o,i,arr)=>i&&layout.text.slice(arr[i-1].start,o.start).indexOf('\n')<0)).length};
  return {questions,profile:profile.summary,retained};
}
module.exports={structuredQuestions};
