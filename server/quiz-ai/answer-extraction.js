const {textLayout}=require('./advanced-reader');
const {maskProtected}=require('./normalize');
const LABELS='ABCD';
const tableHasAnswerHeaders=table=>{
  const cells=table.rows.flat();
  return cells.some(c=>/^(?:câu(?:\s*hỏi)?|cau|question|q|stt)$/iu.test(c.text.trim()))&&cells.some(c=>/^(?:đáp\s*án|dap\s*an|answer|key)$/iu.test(c.text.trim()))&&cells.some(c=>/^\d{1,6}$/.test(c.text.trim()))&&cells.some(c=>/^[A-D1-4]$/i.test(c.text.trim()));
};
const keyTitle=text=>/^(?:đáp\s*án|dap\s*an|answer\s*key|answers)(?:\s+(?:chương|chuong|chapter|phần|phan|part|section)\b.*|\s*[:\-–]?\s*)$/iu.test(text.trim());
const chapter=text=>text.trim().match(/^(?:chương|chuong|chapter)\s+([\p{L}\p{N}]+)(?:\b|[. :\-])/iu);
const section=text=>text.trim().match(/^(?:phần|phan|part|section)\s+([\p{L}\p{N}]+)(?:\b|[. :\-])/iu);
const location=(node,range=node.range)=>({...node.location,range:{...range}});
function documentStructure(layout){
  const annotations=[],scopes=new Map(),issues=[];let chapterId='root',sectionId='',chapterCode=null,keyMode=false,keyScope=null;
  scopes.set('root',{id:'root',chapter:null,section:null});
  for(const block of layout.paragraphs){
    const c=chapter(block.text),s=section(block.text);let heading=false;
    const questionHeader=/^\s*(?:(?:Câu|Cau|Question|Q)\s*\d+[.):]|\d+[.):]\s+(?![A-D](?:\s|$))\S)/iu.test(block.text);
    const outlineHeading=block.outlineLevel!==null&&block.outlineLevel!==undefined&&Number(block.outlineLevel)>=0&&Number(block.outlineLevel)<9;
    if(!questionHeader&&!keyTitle(block.text)&&(c||s||outlineHeading)){
      heading=true;keyMode=false;keyScope=null;
      if(c||String(block.outlineLevel)==='0'){chapterId='chapter-'+block.range.start;chapterCode=c?.[1]??block.text;sectionId='';}
      else sectionId='section-'+block.range.start;
    }
    const scope=sectionId?chapterId+'/'+sectionId:chapterId;
    scopes.set(scope,{id:scope,chapter:chapterCode,section:s?.[1]??scopes.get(scope)?.section??null});
    if(keyTitle(block.text)){
      keyMode=true;const ref=block.text.match(/(?:chương|chuong|chapter)\s+([\p{L}\p{N}]+)/iu);
      const part=block.text.match(/(?:phần|phan|part|section)\s+([\p{L}\p{N}]+)/iu);
      if(ref||part){const matches=[...scopes.values()].filter(item=>(!ref||item.chapter===ref[1])&&(!part||item.section===part[1]));keyScope=matches.length===1?matches[0].id:null;if(!keyScope)issues.push({code:'ANSWER_KEY_SCOPE_AMBIGUOUS',location:location(block)});}
      else keyScope=scope;
    }else if(questionHeader){keyMode=false;keyScope=null;}
    annotations.push({...block,scopeId:scope,heading,keyTitle:keyTitle(block.text),keyMode,keyScope});
  }
  return {blocks:annotations,scopes:[...scopes.values()],issues};
}
function buildStructuredInput(layout){
  if(Buffer.byteLength(layout.text,'utf8')>12*1024*1024)throw new RangeError('DOCUMENT_LIMIT');
  const structure=documentStructure(layout);let view=layout.text.split('');
  const keyTables=new Set(layout.tables.filter(tableHasAnswerHeaders).map(t=>t.id));
  for(const block of structure.blocks)if(block.heading||block.keyMode||keyTables.has(block.location?.table))for(let i=block.range.start;i<block.range.end;i++)if(!/[\r\n]/.test(view[i]))view[i]=' ';
  // Markers are kept in raw source and interpreted separately; don't pollute option text.
  const masked=view.join('').replace(/(^|\n)([ \t]*)[✓✔☑★*][ \t]*(?=[A-D][.):])/gu,match=>match.replace(/[✓✔☑★*]/u,' ')).replace(/[ \t]+[✓✔☑★*](?=[ \t]*(?:\r?$))/gmu,match=>match.replace(/[✓✔☑★*]/u,' '));
  const base=require('./index').processText(masked);base.originalText=layout.text;
  const structured=require('./structured-questions').structuredQuestions(layout,structure,masked);
  base.questions=structured.questions;base.documentProfile=structured.profile;base.retainedContent=structured.retained;
  base.preamble=base.questions.length?layout.text.slice(0,base.questions[0].sourceRange.start):layout.text;
  base.stats={totalQuestions:base.questions.length,completeQuestions:base.questions.filter(q=>q.completeness==='complete').length,incompleteQuestions:base.questions.filter(q=>q.completeness==='incomplete').length,ambiguousQuestions:base.questions.filter(q=>q.completeness==='ambiguous').length,missingAnswerQuestions:base.questions.filter(q=>q.answerIndex===null).length};
  base.questions.forEach(q=>{q.sourceText=layout.text.slice(q.sourceRange.start,q.sourceRange.end);q.readerWarnings=[...new Set(layout.paragraphs.filter(p=>(p.range.end>q.sourceRange.start||p.range.start===p.range.end&&p.range.start>=q.sourceRange.start)&&p.range.start<q.sourceRange.end).flatMap(p=>p.unsupportedContent||[]))];q.scopeId=structure.blocks.find(b=>b.range.start<=q.sourceRange.start&&b.range.end>=q.sourceRange.start)?.scopeId||'root';});
  const reading=structure.blocks.filter(b=>/^(?:Read\b[^\n]*(?:passage|text)|Đọc\b[^\n]*(?:đoạn|văn))/iu.test(b.text.trim()));
  base.contexts=[];
  for(const [i,b] of reading.entries()){
    const range=b.text.match(/(?:questions?|câu)\s+(\d+)\s*[-–—]\s*(\d+)/iu);
    const related=base.questions.filter(q=>q.scopeId===b.scopeId&&q.sourceRange.start>b.range.end&&(!reading[i+1]||q.sourceRange.start<reading[i+1].range.start)&&(!range||Number(q.sourceNumber)>=Number(range[1])&&Number(q.sourceNumber)<=Number(range[2])));
    if(!related.length)continue;const text=layout.text.slice(b.range.start,related[0].sourceRange.start);related.forEach(q=>{q.contextText=text;});if(!base.preamble.includes(text))base.contexts.push({id:'profile-passage-'+b.range.start,text,questionIds:related.map(q=>q.id)});
  }
  return {...base,document:{...layout,structure}};
}
function extractAnswers(input){
  const result=structuredClone(input),layout=result.document||textLayout(result.originalText),structure=layout.structure||documentStructure(layout),byScopeNumber=new Map(),unmatched=[],keyEvidence=[];
  for(const q of result.questions){
    q.scopeId??=structure.blocks.find(b=>b.range.start<=q.sourceRange?.start&&b.range.end>=q.sourceRange.start)?.scopeId||'root';
    q.answerEvidence={items:[],resolvedIndex:null,conflict:false,ambiguous:false,requiresReview:true};
    const key=q.scopeId+':'+(q.sourceNumber===null?null:String(Number(q.sourceNumber)));if(!byScopeNumber.has(key))byScopeNumber.set(key,[]);byScopeNumber.get(key).push(q);
  }
  const add=(q,type,strength,index,rawText,where,details={})=>q.answerEvidence.items.push({type,strength,index,rawText,location:where,...details});
  const allRuns=layout.paragraphs.flatMap(p=>p.runs);
  const runsBetween=(start,end)=>{let lo=0,hi=allRuns.length;while(lo<hi){const mid=(lo+hi)>>1;if(allRuns[mid].range.end<=start)lo=mid+1;else hi=mid;}const found=[];while(lo<allRuns.length&&allRuns[lo].range.start<end)found.push(allRuns[lo++]);return found;};
  const atRange=(start,end)=>({...layout.paragraphs.find(p=>p.range.start<=start&&p.range.end>start)?.location,range:{start,end}});
  const link=(number,label,scope,node,type='answer_key')=>{
    const evidence={number:String(Number(number)),label,index:/^[1-4]$/.test(label)?Number(label)-1:LABELS.indexOf(label),scopeId:scope,rawText:node.text,location:location(node),type};keyEvidence.push(evidence);
    const matches=byScopeNumber.get(scope+':'+String(Number(number)))||[];
    if(matches.length!==1){unmatched.push({...evidence,code:matches.length?'ANSWER_KEY_NUMBER_AMBIGUOUS':'ANSWER_KEY_QUESTION_NOT_FOUND'});return;}
    if(/^[1-4]$/.test(label)&&!matches[0].optionSpans?.some(o=>/^[1-4]$/.test(o.label))){unmatched.push({...evidence,code:'ANSWER_KEY_LABEL_SCHEME_MISMATCH'});return;}
    add(matches[0],type,'explicit',evidence.index,evidence.rawText,evidence.location);
  };
  for(const block of structure.blocks){
    if(!block.keyMode||block.keyTitle||block.location?.table||block.keyScope===null)continue;
    for(const m of block.text.matchAll(/(?<![\p{L}\p{N}])(\d{1,6})\s*[.():=\-]?\s*([A-D])(?![\p{L}\p{N}])/giu))link(m[1],m[2].toUpperCase(),block.keyScope,{...block,range:{start:block.range.start+m.index,end:block.range.start+m.index+m[0].length},text:m[0]});
  }
  const number=text=>/^\d{1,6}$/.test(text.trim()),letter=text=>/^[A-D1-4]$/i.test(text.trim());
  const qHeader=text=>/^(?:câu(?:\s*hỏi)?|cau|question|q|stt)$/iu.test(text.trim());
  const aHeader=text=>/^(?:đáp\s*án|dap\s*an|answer|key)$/iu.test(text.trim());
  for(const table of layout.tables){
    const at=structure.blocks.find(b=>b.location?.table===table.id),rows=table.rows;
    if(!at||(!at.keyMode&&!tableHasAnswerHeaders(table)))continue;
    const scope=at.keyMode?at.keyScope:at.scopeId;if(scope===null)continue;
    const merged=rows.some(row=>row.some(c=>c.verticalMerge||Number(c.gridSpan)>1));
    if(merged){unmatched.push({code:'ANSWER_KEY_MERGED_TABLE_UNSUPPORTED',location:{table:table.id,range:table.range}});continue;}
    for(let r=0;r<rows.length;r++){
      const row=rows[r],next=rows[r+1];
      if(next&&row.length===next.length&&((qHeader(row[0]?.text||'')&&aHeader(next[0]?.text||''))||row.every(c=>number(c.text))&&next.every(c=>letter(c.text)))){
        const start=qHeader(row[0].text)?1:0;
        for(let c=start;c<row.length;c++)if(number(row[c].text)&&letter(next[c].text))link(row[c].text,next[c].text.toUpperCase(),scope,next[c],'answer_table');
        r++;continue;
      }
      for(let c=0;c+1<row.length;c+=2)if(number(row[c].text)&&letter(row[c+1].text))link(row[c].text,row[c+1].text.toUpperCase(),scope,row[c+1],'answer_table');
    }
  }
  for(const q of result.questions){
    const begin=q.sourceRange?.start??0,end=q.sourceRange?.end??begin+q.sourceText.length;
    const boundaries=structure.blocks.filter(b=>(b.heading||b.keyMode)&&b.range.start>begin&&b.range.start<end).map(b=>b.range.start);
    const contentEnd=Math.min(end,...boundaries),raw=result.originalText.slice(begin,contentEnd),view=maskProtected(raw);
    for(const match of view.matchAll(/(?<![\p{L}\p{N}_])(?:Đáp\s*án|Dap\s*an|Answer)(?:\s+(?:đúng|correct))?(?:[ \t]*[:=][ \t]*|[ \t]+)([A-D1-4])\b/giu)){
      if(/^[1-4]$/.test(match[1])&&!q.optionSpans?.some(o=>/^[1-4]$/.test(o.label)))continue;
      if(!/[:=]/.test(match[0])&&view.slice(view.lastIndexOf('\n',match.index-1)+1,match.index).trim())continue;
      add(q,'inline_answer','explicit',/^[1-4]$/.test(match[1])?Number(match[1])-1:LABELS.indexOf(match[1].toUpperCase()),raw.slice(match.index,match.index+match[0].length),atRange(begin+match.index,begin+match.index+match[0].length));
      let offset=match.index+match[0].length,more;
      while((more=view.slice(offset).match(/^\s*(?:[,/;&+]|và|and|hoặc|or)\s*([A-D1-4])\b/iu))){add(q,'inline_answer','explicit',/^[1-4]$/.test(more[1])?Number(more[1])-1:LABELS.indexOf(more[1].toUpperCase()),more[0],atRange(begin+offset,begin+offset+more[0].length));offset+=more[0].length;}
    }
    const options=q.optionSpans?.map(o=>({index:o.start-begin,0:raw.slice(o.start-begin,o.contentStart-begin),1:LABELS[o.index],sourceEnd:o.end-begin}))||[...view.matchAll(/(?:^|\s)([A-D])[ \t]*[.):][ \t]*/gmu)];
    const formatting=[];
    options.forEach((m,i)=>{
      const index=LABELS.indexOf(m[1]),optionStart=begin+m.index,optionEnd=Math.min(contentEnd,begin+(m.sourceEnd??options[i+1]?.index??raw.length)),runs=runsBetween(optionStart,optionEnd).filter(run=>run.formatReliable!==false);
      const bodyStart=begin+m.index+m[0].length,answerAt=raw.slice(m.index+m[0].length,(options[i+1]?.index??raw.length)).search(/(?:Đáp\s*án|Dap\s*an|Answer)\s*[:=]/iu);
      const bodyEnd=answerAt<0?optionEnd:bodyStart+answerAt;
      const bodyRuns=runs.filter(run=>run.range.end>bodyStart&&run.range.start<bodyEnd&&run.text.slice(Math.max(0,bodyStart-run.range.start),Math.min(run.text.length,bodyEnd-run.range.start)).trim());
      const types=[],bodyText=result.originalText.slice(bodyStart,bodyEnd),bodyLength=bodyText.replace(/\s/g,'').length;
      for(const prop of ['bold','underline','italic','color','background','highlight']){
        const values=[...new Set(bodyRuns.map(run=>run.format[prop]).filter(value=>Boolean(value)&&!['auto','none'].includes(String(value).toLowerCase())).map(value=>typeof value==='string'?value.toUpperCase():value))];
        for(const value of values){const marked=bodyRuns.filter(run=>(typeof run.format[prop]==='string'?run.format[prop].toUpperCase():run.format[prop])===value);const chars=marked.reduce((n,run)=>n+result.originalText.slice(Math.max(bodyStart,run.range.start),Math.min(bodyEnd,run.range.end)).replace(/\s/g,'').length,0);if(chars)types.push({prop,value,coverage:bodyLength?chars/bodyLength:0,markedRanges:marked.map(run=>({start:Math.max(bodyStart,run.range.start),end:Math.min(bodyEnd,run.range.end)}))});}
      }
      formatting.push({index,types,runs:bodyRuns,unknown:runsBetween(optionStart,optionEnd).some(run=>run.formatReliable===false),range:{start:bodyStart,end:bodyEnd}});
      const local=raw.slice(m.index,(options[i+1]?.index??raw.length));const mark=local.match(/^[\s]*[A-D][.):].*?[ \t]+([✓✔☑★*])[ \t]*(?:\n|$)/u);
      const before=raw.slice(Math.max(0,m.index-4),m.index+m[0].length);
      if(mark||/[✓✔☑★*]\s*[A-D][.):]/u.test(before))add(q,'option_mark','formatting',index,mark?.[0]||before,{range:{start:optionStart,end:optionEnd}});
    });
    for(const item of formatting)for(const type of item.types){
      if(['color','background'].includes(type.prop)&&formatting.some(item=>item.unknown))continue;
      const same=formatting.filter(other=>other.types.some(t=>t.prop===type.prop&&t.value===type.value));
      if(same.length===formatting.length)continue;
      if(['color','background'].includes(type.prop)&&formatting.some(other=>other.types.some(t=>t.prop===type.prop&&t.value!==type.value&&formatting.filter(f=>f.types.some(x=>x.prop===t.prop&&x.value===t.value)).length<same.length)))continue;
      add(q,'format_'+type.prop,'formatting',item.index,result.originalText.slice(item.range.start,item.range.end),{...item.runs[0]?.location,range:item.range},{format:type.value,coverage:type.coverage,markedRanges:type.markedRanges,styleChains:item.runs.map(run=>run.styleChain)});
    }
    const evidence=q.answerEvidence,explicit=[...new Set(evidence.items.filter(e=>e.strength==='explicit').map(e=>e.index))],inferred=[...new Set(evidence.items.filter(e=>e.strength==='formatting').map(e=>e.index))];
    evidence.conflict=explicit.length>1||explicit.length===1&&inferred.some(i=>i!==explicit[0]);
    evidence.ambiguous=!evidence.conflict&&(inferred.length>1||q.answerSource==='unresolved_source'&&q.sourceAnswers.some(a=>!a.labels.length||a.labels.some(label=>!LABELS.includes(label))));
    evidence.resolvedIndex=explicit.length===1&&!evidence.conflict?explicit[0]:null;
    evidence.inferredIndices=inferred;
  }
  const patterns=require('./format-patterns').analyzePatterns(result.questions);
  result.documentProfile={...(result.documentProfile||{}),markingPatterns:patterns};
  result.answerExtraction={version:'3.1',unmatched,keys:keyEvidence,issues:[...layout.issues,...structure.issues],scopes:structure.scopes};return result;
}
module.exports={buildStructuredInput,extractAnswers,documentStructure};
