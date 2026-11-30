const {DOMParser}=require('@xmldom/xmldom');
const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const elements=node=>Array.from(node?.childNodes||[]).filter(n=>n.nodeType===1);
const child=(node,name)=>elements(node).find(n=>n.namespaceURI===W&&n.localName===name);
const attr=(node,name)=>node?.getAttributeNS(W,name)||null;
const descendants=(node,name)=>Array.from(node?.getElementsByTagNameNS(W,name)||[]);
function xml(text){
  if(/<!DOCTYPE|<!ENTITY/i.test(text))throw new Error('XML_DTD_NOT_ALLOWED');
  let bad=false;const doc=new DOMParser({errorHandler:()=>{bad=true;}}).parseFromString(text,'text/xml');
  if(bad||!doc.documentElement)throw new Error('XML_INVALID');return doc;
}
function properties(node){
  const p={};
  for(const [tag,key] of [['b','bold'],['i','italic']]){const n=child(node,tag);if(n)p[key]=!['0','false','off'].includes(attr(n,'val'));}
  const u=child(node,'u');if(u)p.underline=!['none','0','false','off'].includes(attr(u,'val'));
  for(const [tag,key] of [['color','color'],['highlight','highlight']]){const n=child(node,tag);if(n)p[key]=attr(n,'val');if(n&&tag==='color')for(const theme of ['themeColor','themeTint','themeShade'])p[theme]=attr(n,theme);}
  const shade=child(node,'shd');if(shade){p.background=attr(shade,'fill');p.themeFill=attr(shade,'themeFill');}
  return p;
}
function readDocxLayout(documentXML,stylesXML,numberingXML){
  const doc=xml(documentXML),styles=stylesXML?xml(stylesXML):null,issues=[];
  if(doc.documentElement.namespaceURI!==W)throw new Error('DOCX_NAMESPACE_UNSUPPORTED');
  const definitions=new Map(descendants(styles,'style').map(n=>[attr(n,'styleId'),n]));
  const defaults=properties(child(child(child(styles?.documentElement,'docDefaults'),'rPrDefault'),'rPr'));
  const normal=descendants(styles,'style').find(n=>attr(n,'type')==='paragraph'&&attr(n,'default')==='1');
  const cache=new Map();
  const numbering=require('./docx-numbering').createNumbering(numberingXML?xml(numberingXML):null);
  function applyStyles(format,chain){
    for(const id of chain){const props=properties(child(definitions.get(id),'rPr'));for(const [key,value] of Object.entries(props))if(['bold','italic'].includes(key)){if(value)format[key]=!Boolean(format[key]);}else format[key]=value;}
    return format;
  }
  function style(id,stack=[]){
    if(!id)return {format:{},chain:[],outline:null};if(cache.has(id))return cache.get(id);
    if(stack.includes(id)||stack.length>32){issues.push({code:'STYLE_CYCLE_OR_DEPTH',styleId:id});return {format:{},chain:[],outline:null};}
    const node=definitions.get(id);if(!node){issues.push({code:'STYLE_NOT_FOUND',styleId:id});return {format:{},chain:[],outline:null};}
    const parent=style(attr(child(node,'basedOn'),'val'),[...stack,id]),direct=properties(child(node,'rPr')),format={...parent.format};
    // Bold/italic are toggle properties in styles; direct run properties are absolute.
    for(const [key,value] of Object.entries(direct))if(['bold','italic'].includes(key)){if(value)format[key]=!Boolean(format[key]);}else format[key]=value;
    const value={format,chain:[...parent.chain,id],outline:attr(child(child(node,'pPr'),'outlineLvl'),'val')??parent.outline};cache.set(id,value);return value;
  }
  let text='',paragraphIndex=0,tableIndex=0;
  const paragraphs=[],tables=[];
  function paragraph(node,location={},tableStyle=null,uncertain=false){
    const pPr=child(node,'pPr'),styleId=attr(child(pPr,'pStyle'),'val')||attr(normal,'styleId'),pStyle=style(styleId);
    const runs=[],start=text.length;
    let numId=null,numLevel=null;
    for(const props of [...pStyle.chain.map(id=>child(definitions.get(id),'pPr')),pPr]){const num=child(props,'numPr');if(num){numId=attr(child(num,'numId'),'val')??numId;numLevel=attr(child(num,'ilvl'),'val')??numLevel;}}
    const list=numId&&numId!=='0'?numbering.next(numId,Number(numLevel||0)):null;
    for(const run of descendants(node,'r')){
      if(run.parentNode?.localName==='del')continue;
      const rPr=child(run,'rPr'),characterStyle=attr(child(rPr,'rStyle'),'val'),cStyle=style(characterStyle),direct=properties(rPr);
      const format=applyStyles(applyStyles(applyStyles({...defaults},tableStyle?.chain||[]),pStyle.chain),cStyle.chain);
      Object.assign(format,direct);
      const runStart=text.length;
      for(const n of elements(run))if(n.namespaceURI===W){if(n.localName==='t')text+=n.textContent;else if(n.localName==='tab')text+='\t';else if(['br','cr'].includes(n.localName))text+='\n';else if(n.localName==='sym'){text+='\uFFFC';issues.push({code:'SYMBOL_FONT_UNRESOLVED',location:{paragraph:paragraphIndex}});}}
      if(text.length>runStart)runs.push({text:text.slice(runStart),range:{start:runStart,end:text.length},format,formatReliable:!uncertain&&!format.themeColor&&!format.themeFill,styleChain:[...(tableStyle?.chain||[]),...pStyle.chain,...cStyle.chain],direct,location:{...location,paragraph:paragraphIndex,run:runs.length}});
    }
    const value={id:'paragraph-'+paragraphIndex,kind:'paragraph',text:text.slice(start),range:{start,end:text.length},location:{...location,paragraph:paragraphIndex++},styleId,numbering:list,outlineLevel:attr(child(pPr,'outlineLvl'),'val')??pStyle.outline,paragraphFormat:properties(pPr),runs};value.unsupportedContent=[];if(descendants(node,'drawing').length||descendants(node,'pict').length)value.unsupportedContent.push('IMAGE_NOT_EXTRACTED');if(node.getElementsByTagNameNS('http://schemas.openxmlformats.org/officeDocument/2006/math','oMath').length)value.unsupportedContent.push('WORD_EQUATION_NOT_EXTRACTED');if(descendants(node,'sym').length)value.unsupportedContent.push('SYMBOL_FONT_UNRESOLVED');paragraphs.push(value);text+='\n';return value;
  }
  function walk(node,location={},tableStyle=null,uncertain=false){
    for(const n of elements(node)){
      if(n.namespaceURI!==W)continue;
      if(n.localName==='p')paragraph(n,location,tableStyle,uncertain);
      else if(n.localName==='tbl'){
        const id='table-'+tableIndex++,tStyle=style(attr(child(child(n,'tblPr'),'tblStyle'),'val'));
        const conditional=tStyle.chain.some(id=>descendants(definitions.get(id),'tblStylePr').length>0);
        if(conditional)issues.push({code:'CONDITIONAL_TABLE_STYLE_UNRESOLVED',table:id});
        const table={id,range:{start:text.length,end:null},rows:[],styleChain:tStyle.chain};tables.push(table);
        for(const [rowIndex,row] of elements(n).filter(r=>r.localName==='tr').entries()){
          const cells=[];table.rows.push(cells);
          for(const [cellIndex,cell] of elements(row).filter(c=>c.localName==='tc').entries()){
            const begin=text.length,tcPr=child(cell,'tcPr');walk(cell,{table:id,row:rowIndex,cell:cellIndex},tStyle,conditional);
            cells.push({text:text.slice(begin).trim(),range:{start:begin,end:text.length},location:{table:id,row:rowIndex,cell:cellIndex},gridSpan:attr(child(tcPr,'gridSpan'),'val'),verticalMerge:child(tcPr,'vMerge')?attr(child(tcPr,'vMerge'),'val')||'continue':null,format:properties(tcPr)});
          }
        }
        table.range.end=text.length;
      }else if(!['del','pPr','rPr','sectPr'].includes(n.localName))walk(n,location,tableStyle,uncertain);
    }
  }
  walk(child(doc.documentElement,'body'));
  if(descendants(doc,'oMath').length||documentXML.includes('<m:oMath'))issues.push({code:'WORD_EQUATION_NOT_EXTRACTED'});
  if(paragraphs.some(p=>p.numbering&&!p.numbering.resolved))issues.push({code:'AUTOMATIC_NUMBERING_UNRESOLVED'});
  if(descendants(doc,'drawing').length||descendants(doc,'pict').length)issues.push({code:'DRAWING_OR_IMAGE_NOT_EXTRACTED'});
  if(descendants(doc,'ins').length||descendants(doc,'del').length)issues.push({code:'TRACKED_CHANGES_ACCEPTED_TEXT_VIEW'});
  if(paragraphs.some(p=>p.runs.some(r=>r.format.themeColor||r.format.themeFill)))issues.push({code:'THEME_COLOR_UNRESOLVED'});
  return {format:'docx',text,paragraphs,tables,stylesXML:stylesXML||null,issues,capabilities:{formatting:true,tables:true,positions:'text-offset-and-xml-structure',pageCoordinates:false}};
}
module.exports={readDocxLayout};
