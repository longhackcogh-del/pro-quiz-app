const {maskProtected}=require('./normalize');

function detectQuestions(originalText) {
  const view=maskProtected(originalText)
    .replace(/\*\*|__/g,'  ')
    .replace(/^[ \t]*(?:[-*•▪◦]|#{1,6})[ \t]+/gm,value=>value.replace(/[^\r\n]/g,' '))
    .replace(/[\u00a0\ufeff\u200b]/g,' ');
  const candidates=[];
  for(const [kind,pattern] of [
    ['explicit',/(?<![\p{L}\p{N}_])(?:Câu|Ca\u0302u|Cau|Question|Q)\s*(\d{1,6})[ \t]*(?:[.):\-–—][ \t]*|(?=\r?$))/gimu],
    ['numbered',/^[ \t]*(\d{1,6})[ \t]*[.):](?=[ \t]|\r?$)[ \t]*/gm]
  ])for(const match of view.matchAll(pattern)) {
    const lineStart=Math.max(view.lastIndexOf('\n',match.index-1),view.lastIndexOf('\r',match.index-1))+1;
    const inline=view.slice(lineStart,match.index).trim()!=='';
    candidates.push({start:inline?match.index:lineStart,contentStart:match.index+match[0].length,number:match[1],kind,inline});
  }
  candidates.sort((a,b)=>a.start-b.start||b.contentStart-a.contentStart);
  const headers=[];
  for(const candidate of candidates)if(!headers.length||candidate.start>=headers.at(-1).contentStart)headers.push(candidate);
  if(!headers.length)return originalText.trim()?{preamble:'',blocks:[{start:0,end:originalText.length,contentStart:0,number:null,kind:'unnumbered',inline:false}]}:{preamble:originalText,blocks:[]};
  return {preamble:originalText.slice(0,headers[0].start),blocks:headers.map((header,index)=>({...header,end:headers[index+1]?.start??originalText.length}))};
}

module.exports={detectQuestions};
