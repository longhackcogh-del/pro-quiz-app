const {maskProtected}=require('./normalize');
const {detectQuestions}=require('./detect');
const letters='ABCD';
function profileDocument(layout,structure){
  const view=maskProtected(layout.text),blocks=structure.blocks,options=[],boundaries=[];
  const explicit=detectQuestions(view).blocks.filter(b=>b.kind==='explicit');
  const manual=detectQuestions(view).blocks.filter(b=>b.kind!=='unnumbered');
  const numberedGroups=new Map();for(const p of blocks)if(p.numbering?.resolved&&p.numbering.format==='decimal'){const key=p.scopeId+'|'+p.numbering.numId;if(!numberedGroups.has(key))numberedGroups.set(key,[]);numberedGroups.get(key).push(p);}
  const automaticOptions=new Set();
  const numericOptions=new Set(),meaningful=blocks.filter(b=>b.text.trim()&&!b.heading&&!b.keyMode);
  for(let i=1;i+3<meaningful.length;i++){
    const group=meaningful.slice(i,i+4),labels=group.map(p=>p.text.match(/^\s*([1-4])[.)]\s+/)?.[1]);
    if(labels.join('')!=='1234')continue;
    const anchor=meaningful[i-1].text.replace(/^\s*\d+[.):]\s*/,'');
    if(/^(?:Choose|Select|Which|What|Find|Compute|Chọn|Tính|Đâu)\b/iu.test(anchor)&&!/^\s*(?:Explain|Describe|Discuss|Prove|Trình bày|Giải thích)/iu.test(anchor))group.forEach(p=>numericOptions.add(p.range.start));
  }
  for(const group of numberedGroups.values())if(group.length===4&&group.every((p,i)=>p.numbering.value===i+1)){
    const anchor=manual.filter(q=>q.start<group[0].range.start).at(-1),next=manual.find(q=>q.start>anchor?.start);
    const prompt=anchor?view.slice(anchor.contentStart,group[0].range.start):'';
    if(anchor&&(!next||group.at(-1).range.start<next.start)&&!/^\s*(?:Explain|Describe|Discuss|Prove|Write an? |Trình bày|Giải thích|Chứng minh|Phân tích)/iu.test(prompt))group.forEach(p=>automaticOptions.add(p.range.start));
  }
  for(const block of blocks){
    if(block.heading||block.keyMode)continue;
    const text=view.slice(block.range.start,block.range.end),num=block.numbering;
    if(numericOptions.has(block.range.start)){const m=text.match(/^(\s*([1-4])[.)]\s+)/);options.push({index:Number(m[2])-1,start:block.range.start,contentStart:block.range.start+m[1].length,label:m[2],kind:'numeric'});}
    const matches=[...text.matchAll(/(?<!\S)(?:\(([A-Da-d])\)|([A-Da-d])[.):]|([A-Da-d])\s+[-–—]\s+)[ \t]*/gu)];
    for(const match of matches){if(new Set(matches.map(m=>(m[1]||m[2]||m[3]).toUpperCase())).size===1&&text.slice(0,match.index).trim()&&!/^\s*(?:Question|Câu|Cau|Q)\s*\d/iu.test(text))continue;options.push({index:letters.indexOf((match[1]||match[2]||match[3]).toUpperCase()),start:block.range.start+match.index,contentStart:block.range.start+match.index+match[0].length,label:match[1]||match[2]||match[3],kind:'letter'});}
    if(num?.resolved&&['upperLetter','lowerLetter'].includes(num.format)&&num.value>=1&&num.value<=4)options.push({index:num.value-1,start:block.range.start,contentStart:block.range.start,label:num.label,kind:'word-numbering'});
    if(automaticOptions.has(block.range.start))options.push({index:num.value-1,start:block.range.start,contentStart:block.range.start,label:num.label,kind:'word-numbering'});
    // Numeric alternatives are only unambiguous under an explicit question header.
    const anchor=explicit.filter(q=>q.start<block.range.start).at(-1),next=explicit.find(q=>q.start>anchor?.start);
    if(anchor&&(!next||block.range.start<next.start)){
      for(const match of text.matchAll(/^[ \t]*(?:\(([1-4])\)|([1-4])[):]|([1-4])\.[ \t]+)[ \t]*/gmu))options.push({index:Number(match[1]||match[2]||match[3])-1,start:block.range.start+match.index,contentStart:block.range.start+match.index+match[0].length,label:match[1]||match[2]||match[3],kind:'numeric'});
      if(num?.resolved&&num.format==='decimal'&&num.value>=1&&num.value<=4&&!/^\s*(?:Question|Câu|Cau|Q)\s*\d/iu.test(text))options.push({index:num.value-1,start:block.range.start,contentStart:block.range.start,label:num.label,kind:'word-numbering'});
    }
    if(num?.resolved&&num.format==='decimal'&&!options.some(o=>o.start===block.range.start))boundaries.push({start:block.range.start,contentStart:block.range.start,number:String(num.value),kind:'word-numbering',inline:false});
  }
  const optionStarts=new Set(options.map(o=>o.start)),detected=detectQuestions(view).blocks.filter(b=>!optionStarts.has(b.start)&&!blocks.some(p=>(p.heading||p.keyMode)&&b.start>=p.range.start&&b.start<p.range.end));
  for(const block of detected)boundaries.push(block);
  // A labelled header can omit punctuation; unlike bare numbers, its line-start
  // word label still provides a question boundary without consuming decimal data.
  for(const match of view.matchAll(/^[ \t]*(?:Câu|Cau|Question)[ \t]+(\d+)[ \t]+(?=\p{L})/gmu)){
    if(!boundaries.some(b=>b.start===match.index))boundaries.push({start:match.index,contentStart:match.index+match[0].length,number:match[1],kind:'explicit',inline:false});
  }
  const unique=[...new Map(boundaries.sort((a,b)=>a.start-b.start).map(b=>[b.start,b])).values()];
  // Recover a missing separator only beside three distinct labelled alternatives.
  // Never invent a label for an unlabelled value or split ordinary prose mid-line.
  for(let i=0;i<unique.length;i++){
    const start=unique[i].contentStart,end=unique[i+1]?.start??view.length;
    const known=options.filter(o=>o.start>=start&&o.start<end);
    if(known.length!==3||new Set(known.map(o=>o.index)).size!==3)continue;
    const missing=[0,1,2,3].find(index=>!known.some(o=>o.index===index));
    const candidates=[...view.slice(start,end).matchAll(/^[ \t]*([A-D])[ \t]+(?=\S)/gmu)].filter(m=>letters.indexOf(m[1])===missing);
    if(candidates.length!==1)continue;
    const match=candidates[0],candidate={index:missing,start:start+match.index,contentStart:start+match.index+match[0].length,label:match[1],kind:'letter-missing-separator'};
    const ordered=[...known,candidate].sort((a,b)=>a.start-b.start);
    if(ordered.every((o,index)=>o.index===index))options.push(candidate);
  }
  const numbering=unique.map(b=>Number(b.number)).filter(Number.isFinite),restarts=numbering.filter((n,i)=>i&&n<=numbering[i-1]).length;
  const latex=[...layout.text.matchAll(/\\[([]|\$\$|(?<!\\)\$(?!\s)/g)].length;
  return {version:1,questions:unique,options:[...new Map(options.map(o=>[o.start,o])).values()].sort((a,b)=>a.start-b.start),summary:{sections:structure.scopes.length,numberingRestarts:restarts,wordNumberedParagraphs:blocks.filter(b=>b.numbering).length,labelKinds:[...new Set(options.map(o=>o.kind))],tableCount:layout.tables.length,hasMath:latex>0||/[∫∑√∞±≤≥]/u.test(layout.text),hasCode:/```|#include|\bdef\s+\w+\(|\bclass\s+\w+[:{]|\bint\s+main\s*\(/m.test(layout.text),hasParentheses:/\([^()]+\)/u.test(layout.text),hasExplanations:/(?:Giải thích|Lời giải|Explanation|Solution)\s*:/iu.test(layout.text),hasReadingContext:/(?:Read[^\n]*(?:passage|text)|Đọc[^\n]*(?:đoạn|văn)|Reading comprehension)/iu.test(layout.text)}};
}
module.exports={profileDocument};
