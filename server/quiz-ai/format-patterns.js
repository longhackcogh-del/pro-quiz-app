// Style is evidence, not truth. Learn recurrence and compare independent explicit keys.
function analyzePatterns(questions){
  const patterns=new Map(),scopeCounts=new Map();
  for(const q of questions)scopeCounts.set(q.scopeId||'root',(scopeCounts.get(q.scopeId||'root')||0)+1);
  for(const q of questions){
    const explicit=[...new Set(q.answerEvidence.items.filter(e=>e.strength==='explicit').map(e=>e.index))];
    const groups=new Map();for(const e of q.answerEvidence.items.filter(e=>e.strength==='formatting')){const key=(q.scopeId||'root')+'|'+e.type+'|'+JSON.stringify(e.format??null);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(e);}
    for(const [key,items] of groups){const p=patterns.get(key)||{scopeId:q.scopeId||'root',type:items[0].type,value:items[0].format??null,questions:0,unique:0,anchors:0,agreements:0,positions:[],coverage:0,marks:0};p.questions++;const indices=[...new Set(items.map(e=>e.index))];p.positions=[...new Set([...p.positions,...indices])];p.coverage+=items.reduce((sum,e)=>sum+(e.coverage??1),0);p.marks+=items.length;if(indices.length===1){p.unique++;if(explicit.length===1){p.anchors++;if(explicit[0]===indices[0])p.agreements++;}}patterns.set(key,p);}
  }
  const documentPatterns=new Map();
  for(const p of patterns.values()){
    const key=p.type+'|'+JSON.stringify(p.value),d=documentPatterns.get(key)||{questions:0,unique:0,anchors:0,agreements:0};
    for(const field of ['questions','unique','anchors','agreements'])d[field]+=p[field];documentPatterns.set(key,d);
  }
  for(const q of questions){
    for(const e of q.answerEvidence.items.filter(e=>e.strength==='formatting')){
      const p=patterns.get((q.scopeId||'root')+'|'+e.type+'|'+JSON.stringify(e.format??null));
      const d=documentPatterns.get(e.type+'|'+JSON.stringify(e.format??null));
      e.confidence=p.anchors>=2&&p.agreements===p.anchors||p.questions>=3&&p.unique/p.questions>=.8?'repeated_pattern':'local_signal';
      if(p.anchors>=2&&p.agreements/p.anchors<.5){e.answerCandidate=false;e.confidence='inconsistent_with_explicit_keys';}
      const spread=p.positions.length,coverage=p.coverage/Math.max(1,p.marks);
      const anchored=p.anchors>=2&&p.agreements===p.anchors;
      const repeated=p.questions>=5&&p.unique/p.questions>=.95&&p.questions/Math.max(1,scopeCounts.get(q.scopeId||'root'))>=.6;
      const global=d.questions>=8&&d.unique/d.questions>=.95&&spread>=2;
      const selective=['format_highlight','format_background','option_mark'].includes(e.type);
      e.reliable=e.answerCandidate!==false&&(anchored||(repeated||global)&&spread>=2&&(selective?coverage>=.25:coverage>=.8));
      const parentheses=[...q.sourceText.matchAll(/(?<!\\)\([^()]*\)/g)].map(m=>({start:(q.sourceRange?.start||0)+m.index,end:(q.sourceRange?.start||0)+m.index+m[0].length}));
      const glossOnly=e.markedRanges?.length&&e.markedRanges.every(r=>parentheses.some(p=>r.start>=p.start&&r.end<=p.end))&&/\p{L}/u.test((q.options[e.index]||'').replace(/\([^()]*\)/g,''));
      if(glossOnly&&!anchored){e.reliable=false;e.confidence='parenthetical_emphasis';}
      if(e.reliable)e.confidence='consistent_source_pattern';
    }
    const evidence=q.answerEvidence,explicit=[...new Set(evidence.items.filter(e=>e.strength==='explicit').map(e=>e.index))],inferred=[...new Set(evidence.items.filter(e=>e.strength==='formatting'&&e.answerCandidate!==false).map(e=>e.index))];
    const reliable=[...new Set(evidence.items.filter(e=>e.strength==='formatting'&&e.reliable).map(e=>e.index))];
    evidence.conflict=explicit.length>1||explicit.length===1&&(reliable.length?reliable:inferred).some(i=>i!==explicit[0]);
    evidence.ambiguous=!evidence.conflict&&(reliable.length>1||!explicit.length&&!reliable.length&&inferred.length>1||evidence.ambiguous&&q.answerSource==='unresolved_source');
    evidence.resolvedIndex=explicit.length===1&&!evidence.conflict?explicit[0]:null;evidence.inferredIndices=inferred;
    evidence.suggestedSourceIndex=!evidence.conflict&&!evidence.ambiguous&&reliable.length===1?reliable[0]:null;
  }
  return [...patterns.values()];
}
module.exports={analyzePatterns};
