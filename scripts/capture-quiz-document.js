// Isolated local app, mock Google/AI, temporary SQLite. Never reads .env or calls real AI.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
async function capture(filePath){
  const {openBrowser}=require('../tests/smart-browser-driver'),{createImportTasks}=require('../server/quiz-ai/import-tasks'),{createMockProvider}=require('../server/quiz-ai/providers');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pro-quiz-document-capture-'));process.env.DATABASE_FILE=path.join(directory,'test.sqlite');process.env.DATABASE_DRIVER='sqlite';process.env.GEMINI_API_KEY='';process.env.OPENAI_API_KEY='';
  const app=require('../tests/auth-client').loadAuthenticatedApp(),db=require('../server/database');app.locals.quizAIImports.dispose();let mockCalls=0;
  app.locals.quizAIImports=createImportTasks({provider:createMockProvider(async()=>{mockCalls++;throw Object.assign(Error('Offline inspection'),{code:'AI_NOT_CONFIGURED'});}),processorOptions:{maxRetries:0}});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;let browser;
  try{
    browser=await openBrowser(directory);const {command,evaluate:e,until,file,screenshot}=browser;
    await command('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});await command('Page.navigate',{url:base});await until("typeof startSmartImport==='function'&&authState!==null");
    const cookie=await require('../tests/auth-client').signIn(base,'document-review','review@example.com');await command('Network.setCookie',{name:'quiz_session',value:cookie.slice('quiz_session='.length),url:base,httpOnly:true,sameSite:'Lax'});await e('loadAccount()');
    await e("closeLogin();setView('v-paste');document.querySelector('#import-mode').value='none';changeImportMode();continueImportWorkflow();chooseImportMethod(true)");await file('#smart-file',path.resolve(filePath));await e('startSmartImport();undefined');await until('state.smartReview&&state.pending.length>0');
    const state=await e('({count:state.pending.length,marked:state.pending.filter(q=>q.formatSuggestionIndices.length).length,confirmed:state.pending.filter(q=>q.confirmed).length,firstMarks:state.pending[0].formatSuggestionIndices,resolved:state.pending.filter(q=>q.resolvedSuggestionIndex!=null).length,firstResolved:state.pending[0].resolvedSuggestionIndex,selected:document.querySelector("#import-preview [data-answer]").value})');
    if(!state.marked||state.confirmed||state.selected!==(state.firstResolved==null?'':String(state.firstResolved)))throw Error('Expected preserved source evidence and a selected proposal, never automatic confirmation');
    await e("document.querySelector('#import-preview .preview-question').scrollIntoView({block:'start'});document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).forEach(a=>a.finish())");await screenshot('reliability-source-desktop');
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:1100,deviceScaleFactor:1,mobile:true});await screenshot('reliability-source-mobile');
    const dir=path.join(__dirname,'../artifacts/quiz-ai-reliability');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'browser.json'),JSON.stringify({realApiRequests:0,mockCalls,...state,exceptions:browser.exceptions},null,2));console.log(JSON.stringify({realApiRequests:0,mockCalls,...state}));
  }finally{await browser?.close();app.locals.quizAIImports.dispose();await new Promise(r=>server.close(r));db.close();const target=path.resolve(directory);if(path.dirname(target)===path.resolve(os.tmpdir())&&path.basename(target).startsWith('pro-quiz-document-capture-'))await fs.promises.rm(target,{recursive:true,force:true,maxRetries:30,retryDelay:100});}
}
if(require.main===module){if(!process.argv[2])throw Error('Pass a local document path');capture(process.argv[2]).catch(e=>{console.error(e.code||e.message);process.exitCode=1;});}
module.exports={capture};
