const {fork}=require('node:child_process'),path=require('node:path');
function textLayout(text){
  let offset=0;return {format:'txt',text,paragraphs:text.split('\n').map((value,index)=>{const start=offset;offset+=value.length+1;return {id:'line-'+index,kind:'paragraph',text:value,range:{start,end:start+value.length},location:{line:index+1},runs:[]};}),tables:[],issues:[],capabilities:{formatting:false,tables:false,positions:'text-offset',pageCoordinates:false}};
}
async function readAdvancedDocument({buffer,fileName,signal}){
  if(!Buffer.isBuffer(buffer)||typeof fileName!=='string')throw new TypeError('Cần buffer và fileName.');
  if(signal!==undefined&&!(signal instanceof AbortSignal))throw new TypeError('signal cần là AbortSignal.');
  const extension=path.extname(fileName).toLowerCase();if(!['.txt','.docx','.pdf'].includes(extension))throw new TypeError('Chỉ hỗ trợ TXT, DOCX và PDF.');
  if(buffer.length>10*1024*1024)throw Object.assign(new Error('DOCUMENT_LIMIT'),{code:'DOCUMENT_LIMIT'});
  if(signal?.aborted)throw Object.assign(new Error('DOCUMENT_CANCELLED'),{code:'DOCUMENT_CANCELLED'});
  if(extension==='.txt')return textLayout(new TextDecoder('utf-8',{fatal:true}).decode(buffer));
  return new Promise((resolve,reject)=>{
    const worker=fork(path.join(__dirname,'advanced-worker.js'),[],{env:process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{},execArgv:['--max-old-space-size=192'],serialization:'advanced',stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});let settled=false,exited=false;
    const finish=(code,layout)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);const done=()=>code?reject(Object.assign(new Error(code),{code})):resolve(layout);if(exited||!worker.pid)return done();worker.once('exit',done);worker.kill('SIGKILL');};
    const abort=()=>finish('DOCUMENT_CANCELLED'),timer=setTimeout(()=>finish('DOCUMENT_TIMEOUT'),15000);
    signal?.addEventListener('abort',abort,{once:true});worker.once('message',m=>finish(m.error,m.layout));worker.once('error',()=>finish('DOCUMENT_INVALID'));worker.once('exit',()=>{exited=true;if(!settled)finish('DOCUMENT_INVALID');});worker.send({buffer,extension},e=>{if(e)finish('DOCUMENT_INVALID');});
  });
}
module.exports={readAdvancedDocument,textLayout};
