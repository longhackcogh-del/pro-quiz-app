const fixtures=require('./quiz-ai-answer-fixtures');
function renderText(spec){
  let text=(spec.passage||'')+'\n';
  spec.questions.forEach((q,i)=>{text+=`Question ${i+1}: ${q.prompt}\n`;q.options.forEach((o,index)=>{const label=spec.labels==='numeric'?String(index+1):spec.labels==='lower'?'abcd'[index]:'ABCD'[index];text+=(spec.labels==='paren'?'('+label+')':label+'.')+' '+o+'\n';});if(q.source!==undefined&&!spec.table)text+='Answer: '+(spec.labels==='numeric'?String(q.source+1):'ABCD'[q.source])+'\n';});
  if(spec.table)text+='Answer key\n'+spec.questions.map((q,i)=>q.source===undefined?'':String(i+1)+'ABCD'[q.source]).join(' ');
  return text;
}
async function renderDocx(spec){
  let body=spec.passage?spec.passage.split('\n').map(line=>fixtures.paragraph(line)).join(''):'';
  spec.questions.forEach((q,i)=>{
    body+=fixtures.paragraph(`Question ${i+1}: ${q.prompt}`);
    q.options.forEach((option,index)=>{
      const label=spec.labels==='numeric'?String(index+1):spec.labels==='lower'?'abcd'[index]:'ABCD'[index],marker=spec.labels==='auto'?'':spec.labels==='paren'?'('+label+') ':label+'. ';
      let props='';if(q.marked?.includes(index)){const property=spec.property||'highlight';props=property==='bold'?'<w:b/>':property==='underline'?'<w:u w:val="single"/>':`<w:${property} w:val="${spec.value||'green'}"/>`;}
      const split=option.indexOf(' '),first=split<0?'':option.slice(0,split+1),last=split<0?option:option.slice(split+1);
      const pPr=spec.labels==='auto'?`<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${i+1}"/></w:numPr></w:pPr>`:'';
      body+='<w:p>'+pPr+fixtures.run(marker+first)+fixtures.run(last,props)+'</w:p>';
    });
    if(q.source!==undefined&&!spec.table)body+=fixtures.paragraph('Answer: '+(spec.labels==='numeric'?String(q.source+1):'ABCD'[q.source]));
  });
  if(spec.table)body+=fixtures.paragraph('Answer key')+fixtures.table([['Question','Answer'],...spec.questions.flatMap((q,i)=>q.source===undefined?[]:[[String(i+1),'ABCD'[q.source]]])]);
  const zip=await require('jszip').loadAsync(await fixtures.docxBody(body));
  if(spec.labels==='auto'){
    zip.file('word/numbering.xml','<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>'+spec.questions.map((q,i)=>`<w:num w:numId="${i+1}"><w:abstractNumId w:val="1"/></w:num>`).join('')+'</w:numbering>');
    let rel=await zip.file('word/_rels/document.xml.rels').async('string');zip.file('word/_rels/document.xml.rels',rel.replace('</Relationships>','<Relationship Id="numbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>'));
  }
  return zip.generateAsync({type:'nodebuffer'});
}
module.exports={renderText,renderDocx};
