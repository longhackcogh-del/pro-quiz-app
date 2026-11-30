const escape=text=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const run=(text,properties='')=>'<w:r>'+(properties?'<w:rPr>'+properties+'</w:rPr>':'')+'<w:t xml:space="preserve">'+escape(text)+'</w:t></w:r>';
const paragraph=(text,properties='',pPr='')=>'<w:p>'+(pPr?'<w:pPr>'+pPr+'</w:pPr>':'')+run(text,properties)+'</w:p>';
const table=rows=>'<w:tbl><w:tblPr/><w:tblGrid>'+Array.from({length:Math.max(...rows.map(row=>row.length))},()=>'<w:gridCol w:w="2400"/>').join('')+'</w:tblGrid>'+rows.map(row=>'<w:tr>'+row.map(value=>'<w:tc>'+paragraph(value)+'</w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>';
function question(number,{formats={},all='',promptFormat='',prompt='Pick a value.',missing=false,marked=null}={}){
  return paragraph(`Question ${number}: ${prompt}`,promptFormat)+['One','Two','Three','Four'].slice(0,missing?3:4).map((value,index)=>paragraph(`${marked===index?'✓ ':''}${'ABCD'[index]}. ${value}`,formats[index]||all)).join('');
}
const styles=`<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:color w:val="000000"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>
<w:style w:type="character" w:styleId="AnswerBase"><w:rPr><w:b/><w:u w:val="single"/><w:highlight w:val="yellow"/><w:shd w:fill="FFEEDD"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="AnswerChild"><w:basedOn w:val="AnswerBase"/><w:rPr><w:i/></w:rPr></w:style>
<w:style w:type="character" w:styleId="ToggleOff"><w:basedOn w:val="AnswerBase"/><w:rPr><w:b/></w:rPr></w:style>
</w:styles>`;
async function docxBody(body,styleXML=styles){
  const zip=await require('jszip').loadAsync(await require('./document-fixtures').docx(''));
  zip.file('word/document.xml','<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'<w:sectPr/></w:body></w:document>');
  zip.file('word/styles.xml','<?xml version="1.0" encoding="UTF-8"?>'+styleXML);
  zip.file('word/_rels/document.xml.rels','<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  let types=await zip.file('[Content_Types].xml').async('string');types=types.replace('</Types>','<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');zip.file('[Content_Types].xml',types);
  return zip.generateAsync({type:'nodebuffer'});
}
async function mixedDocx(){return docxBody(
  paragraph('Chapter 1','','<w:pStyle w:val="Heading1"/>')+
  question(1,{formats:{0:'<w:b/>'}})+question(2,{all:'<w:b/>'})+question(3,{promptFormat:'<w:b/>'})+
  question(4,{formats:{0:'<w:color w:val="FF0000"/>',2:'<w:color w:val="0000FF"/>'}})+
  question(5,{formats:{1:'<w:rStyle w:val="AnswerChild"/>'}})+question(6,{formats:{1:'<w:b/>'}})+question(7,{marked:2})+paragraph('Answer: C')+
  question(8,{formats:{3:'<w:u w:val="single"/>'}})+question(9,{formats:{0:'<w:rStyle w:val="ToggleOff"/>'}})+
  paragraph('Answer key')+table([['Question','6','7','999'],['Answer','A','C','D']])+
  paragraph('Chapter 2','','<w:pStyle w:val="Heading1"/>')+question(1)+question(2)+paragraph('Answer key')+table([['Question','Answer','Question','Answer'],['1','B','2','D']])+
  paragraph('Chapter 3')+paragraph('Part A')+question(1)+paragraph('Answer key')+table([['Question','Answer'],['1','C']])+
  paragraph('Part B')+question(1)+paragraph('Answer key')+paragraph('1A')
);}
module.exports={run,paragraph,table,question,docxBody,mixedDocx,styles};
