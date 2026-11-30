const limit=()=>Object.assign(new Error('DOCUMENT_LIMIT'),{code:'DOCUMENT_LIMIT'});
function parts(buffer){return new Promise((resolve,reject)=>{
  require('yauzl').fromBuffer(buffer,{lazyEntries:true,validateEntrySizes:true},(error,zip)=>{
    if(error)return reject(error);let total=0,actual=0,count=0,done=false,current;const files={};
    const fail=e=>{if(done)return;done=true;current?.destroy();zip.close();reject(e);};zip.on('error',fail);
    zip.on('entry',entry=>{
      total+=entry.uncompressedSize;if(++count>2000||total>32*1024*1024)return fail(limit());
      if(entry.generalPurposeBitFlag&1)return fail(new Error('ENCRYPTED_DOCX'));
      if(entry.fileName.endsWith('/'))return zip.readEntry();
      zip.openReadStream(entry,(e,stream)=>{if(e)return fail(e);if(done){stream.destroy();return;}current=stream;const chunks=[];
        const wanted=['word/document.xml','word/styles.xml','word/numbering.xml'].includes(entry.fileName);
        stream.on('error',fail);stream.on('data',chunk=>{actual+=chunk.length;if(actual>32*1024*1024)return fail(limit());if(wanted)chunks.push(chunk);});
        stream.on('end',()=>{if(done)return;if(wanted){if(files[entry.fileName])return fail(new Error('DUPLICATE_PART'));files[entry.fileName]=Buffer.concat(chunks).toString('utf8');}zip.readEntry();});
      });
    });zip.on('end',()=>{if(!done){done=true;resolve(files);}});zip.readEntry();
  });
});}
process.once('message',async({buffer,extension})=>{
  try{
    let layout;
    if(extension==='.docx'){const files=await parts(Buffer.from(buffer));if(!files['word/document.xml'])throw new Error('MISSING_DOCUMENT');layout=require('./docx-layout').readDocxLayout(files['word/document.xml'],files['word/styles.xml'],files['word/numbering.xml']);}
    else{
      const {PDFParse}=require('pdf-parse'),parser=new PDFParse({data:Buffer.from(buffer)});
      try{const info=await parser.getInfo({parsePageInfo:false});if(info.total>300)throw limit();const result=await parser.getText();let text='';const paragraphs=[];
        for(const page of result.pages)for(const [line,value] of page.text.split('\n').entries()){const start=text.length;text+=value+'\n';paragraphs.push({id:'page-'+page.num+'-line-'+line,kind:'paragraph',text:value,range:{start,end:text.length-1},location:{page:page.num,line:line+1},runs:[]});}
        layout={format:'pdf',text,paragraphs,tables:[],issues:[{code:'PDF_FORMATTING_UNAVAILABLE'},{code:'PDF_TABLE_STRUCTURE_UNAVAILABLE'}],capabilities:{formatting:false,tables:false,positions:'page-and-text-offset',pageCoordinates:false}};
        if(!text.trim())layout.issues.push({code:'PDF_NO_EXTRACTABLE_TEXT_REQUIRES_OCR'});
      }finally{await parser.destroy();}
    }
    if(Buffer.byteLength(JSON.stringify(layout))>24*1024*1024||Buffer.byteLength(layout.text)>12*1024*1024)throw limit();process.send({layout});
  }catch(e){process.send({error:e.code==='DOCUMENT_LIMIT'?'DOCUMENT_LIMIT':'DOCUMENT_INVALID'});}
});
