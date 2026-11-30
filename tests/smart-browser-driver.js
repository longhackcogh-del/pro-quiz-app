const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const browserPath=[process.env.PRO_QUIZ_TEST_BROWSER,'/usr/bin/google-chrome','/usr/bin/chromium','C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>p&&fs.existsSync(p));
async function openBrowser(directory){
  const ciFlags=process.env.CI&&process.platform==='linux'?['--no-sandbox','--disable-dev-shm-usage']:[];
  const child=spawn(browserPath,['--headless=new',...ciFlags,'--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+path.join(directory,'profile'),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});
  const endpoint=await new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(Error('Browser startup timeout')),15000);child.once('error',reject);child.stderr.on('data',chunk=>{text+=chunk;const match=text.match(/DevTools listening on (ws:\/\/[^\s]+)/);if(match){clearTimeout(timer);resolve(match[1]);}});});
  const socket=new WebSocket(endpoint);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});let id=0;const pending=new Map(),exceptions=[];
  socket.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.method==='Runtime.exceptionThrown')exceptions.push(data.params.exceptionDetails.exception?.description||data.params.exceptionDetails.text);const item=pending.get(data.id);if(item){pending.delete(data.id);item(data);}});
  function send(method,params={},sessionId){return new Promise((resolve,reject)=>{const index=++id,timer=setTimeout(()=>{pending.delete(index);reject(Error('DevTools timeout '+method));},15000);pending.set(index,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result);});socket.send(JSON.stringify({id:index,method,params,...(sessionId&&{sessionId})}));});}
  const target=await send('Target.createTarget',{url:'about:blank'}),{sessionId}=await send('Target.attachToTarget',{targetId:target.targetId,flatten:true});
  await send('Runtime.enable',{},sessionId);const command=(method,params)=>send(method,params,sessionId);
  async function evaluate(expression){const data=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(data.exceptionDetails)throw Error(data.exceptionDetails.exception?.description||data.exceptionDetails.text);return data.result.value;}
  async function until(expression){for(let i=0;i<300;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,30));}throw Error('Condition timed out: '+expression);}
  async function screenshot(name){const directory=path.resolve(__dirname,'../artifacts/quiz-ai-phase4');fs.mkdirSync(directory,{recursive:true});const result=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(directory,name+'.png'),Buffer.from(result.data,'base64'));}
  async function file(selector,filePath){const {root}=await command('DOM.getDocument'),{nodeId}=await command('DOM.querySelector',{nodeId:root.nodeId,selector});await command('DOM.setFileInputFiles',{nodeId,files:[filePath]});}
  async function dialog(action){await evaluate('window.smartDialogTask='+action+';undefined');await until("document.querySelector('#app-dialog').open");await evaluate("document.querySelector('#app-dialog-accept').click();window.smartDialogTask");}
  async function close(){try{await send('Browser.close');}catch{}socket.close();if(child.exitCode===null)await Promise.race([new Promise(r=>child.once('exit',r)),new Promise(r=>setTimeout(r,2000))]);if(child.exitCode===null)child.kill();}
  return {command,evaluate,until,screenshot,file,dialog,exceptions,close};
}
module.exports={openBrowser,browserPath};
