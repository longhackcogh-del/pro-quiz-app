const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const children=(n,name)=>Array.from(n?.childNodes||[]).filter(c=>c.nodeType===1&&c.namespaceURI===W&&c.localName===name);
const first=(n,name)=>children(n,name)[0],val=n=>n?.getAttributeNS(W,'val')||null;
function createNumbering(document){
  const abstracts=new Map(children(document?.documentElement,'abstractNum').map(n=>[n.getAttributeNS(W,'abstractNumId'),n]));
  const nums=new Map(children(document?.documentElement,'num').map(n=>[n.getAttributeNS(W,'numId'),n])),counters=new Map();
  function next(numId,level){
    const num=nums.get(numId),abstract=abstracts.get(val(first(num,'abstractNumId'))),override=children(num,'lvlOverride').find(n=>Number(n.getAttributeNS(W,'ilvl'))===level);
    const rule=first(override,'lvl')||children(abstract,'lvl').find(n=>Number(n.getAttributeNS(W,'ilvl'))===level),format=val(first(rule,'numFmt')),template=val(first(rule,'lvlText'));
    const start=Number(val(first(override,'startOverride'))??val(first(rule,'start'))??1);
    if(!rule||!Number.isSafeInteger(start)||!['decimal','upperLetter','lowerLetter','upperRoman','lowerRoman','bullet'].includes(format))return {numId,level,resolved:false};
    const values=counters.get(numId)||[];values[level]=(values[level]??start-1)+1;values.length=level+1;counters.set(numId,values);
    const value=values[level];let label=String(value);
    if(format==='upperLetter'||format==='lowerLetter'){label='';let n=value;while(n>0&&label.length<8){n--;label=String.fromCharCode(65+n%26)+label;n=Math.floor(n/26);}if(format==='lowerLetter')label=label.toLowerCase();}
    if(format==='bullet')label=template||'•';
    return {numId,level,format,value,label,template,resolved:!format.endsWith('Roman')&&(template?.match(/%[1-9]/g)?.length??0)<=1,rawStart:start};
  }
  return {next};
}
module.exports={createNumbering};
