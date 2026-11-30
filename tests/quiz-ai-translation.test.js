const {test}=require('node:test'),assert=require('node:assert/strict');
const fixture=require('./fixtures/quiz-ai/translation-live.json');
const {processSmartText,createSmartDocumentProcessor}=require('../server/quiz-ai');
const {createMockProvider}=require('../server/quiz-ai/providers');
const {reviewQuestion}=require('../server/quiz-ai/import-tasks');
test('Recorded real Gemini answer B and mixed accented/unaccented gloss removal survive validation and result mapping',async()=>{
  const input=processSmartText(fixture.sourceText),original=structuredClone(input);
  const result=await createSmartDocumentProcessor({provider:createMockProvider(fixture.response),maxRetries:0}).process(input),q=result.questions[0],view=reviewQuestion(q);
  assert.equal(q.ai.status,'proposed');assert.equal(view.prompt,'The government is offering attractive ............... to encourage foreign investment.');assert.deepEqual(view.options,['value added tax','tax incentives','labour force','income tax']);assert.equal(view.aiSuggestionIndex,1);assert.ok(view.aiSuggestionReason);assert.equal(view.confirmed,false);assert.equal(view.draftAnswerIndex,null);assert.equal(view.answerIndex,null);assert.equal(view.sourceText,fixture.sourceText);assert.deepEqual(input,original);
});
test('ASCII gloss support does not allow deleting English facts, qualifiers, numbers, formulas or code',async()=>{
  for(const quote of ['(not taxable)','(tax incentives)','(khong khuyen kich)','(khuyen kich neu can)','(khuyen kich 2026)','(khuyen kich x=2)','(khuyen kich not compulsory)']){
    const input=processSmartText('Question 1: Pick '+quote+' a term.\nA. One B. Two C. Three D. Four'),q=input.questions[0];
    const response={questions:[{id:q.id,prompt:'Pick a term.',options:q.options,edits:[{field:'prompt',kind:'translation_removal',reason:'Remove ancillary translation',evidenceQuotes:[quote]}],warnings:[],answer:{index:0,reason:'Mock only.'}}]};
    const out=await createSmartDocumentProcessor({provider:createMockProvider(response)}).process(input);assert.equal(out.questions[0].ai.status,'rejected',quote);assert.equal(out.questions[0].sourceText,q.sourceText);
  }
});

test('Existing accented gloss removal is not broken by folded qualifier checks',async()=>{
  const input=processSmartText('Question 1: Use (sử dụng) a term.\nA. One B. Two C. Three D. Four'),q=input.questions[0];
  const response={questions:[{id:q.id,prompt:'Use a term.',options:q.options,edits:[{field:'prompt',kind:'translation_removal',reason:'Remove translation',evidenceQuotes:['(sử dụng)']}],warnings:[],answer:{index:0,reason:'Mock only.'}}]};
  assert.equal((await createSmartDocumentProcessor({provider:createMockProvider(response)}).process(input)).questions[0].ai.status,'proposed');
});

const {browserPath,openBrowser}=require('./smart-browser-driver');
test('Browser replays the single recorded real response through upload, validation, merger and live review without another API call',{skip:!browserPath,timeout:30000},async t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createImportTasks}=require('../server/quiz-ai/import-tasks');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pro-quiz-translation-'));process.env.DATABASE_FILE=path.join(directory,'test.sqlite');process.env.GEMINI_API_KEY='';process.env.OPENAI_API_KEY='';
  const app=require('./auth-client').loadAuthenticatedApp(),db=require('../server/database');app.locals.quizAIImports.dispose();let replayCalls=0;
  app.locals.quizAIImports=createImportTasks({provider:createMockProvider(async()=>{replayCalls++;return {text:JSON.stringify(fixture.response)};})});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port,browser=await openBrowser(directory),{command,evaluate:e,until,screenshot,file}=browser;
  t.after(async()=>{await browser.close();app.locals.quizAIImports.dispose();await new Promise(r=>server.close(r));db.close();const target=path.resolve(directory);if(path.dirname(target)===path.resolve(os.tmpdir())&&path.basename(target).startsWith('pro-quiz-translation-'))await fs.promises.rm(target,{recursive:true,force:true,maxRetries:30,retryDelay:100});});
  await command('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});await command('Page.navigate',{url:base});await until("typeof startSmartImport==='function'&&authState!==null");
  const cookie=await require('./auth-client').signIn(base,'translation-debug','translation@example.com');await command('Network.setCookie',{name:'quiz_session',value:cookie.slice('quiz_session='.length),url:base,httpOnly:true,sameSite:'Lax'});await e('loadAccount()');
  const samplePath=path.join(directory,'government.txt');fs.writeFileSync(samplePath,fixture.sourceText);await e("closeLogin();setView('v-paste');document.querySelector('#import-mode').value='none';changeImportMode();continueImportWorkflow();chooseImportMethod(true)");await file('#smart-file',samplePath);await e('startSmartImport();undefined');await until('state.smartReview&&state.pending.length===1');
  assert.equal(await e('state.pending[0].aiSuggestionIndex'),1);assert.equal(await e('state.pending[0].confirmed'),false);assert.equal(await e("document.querySelector('#import-preview [data-answer]').value"),'1');assert.equal(await e("document.querySelector('#import-preview [data-confirm]').checked"),true);assert.equal(await e("document.querySelector('#import-preview [data-prompt]').value"),fixture.response.questions[0].prompt);
  assert.deepEqual(await e("[...document.querySelectorAll('#import-preview [data-option]')].map(input=>input.value)"),fixture.response.questions[0].options);assert.equal(await e('state.pending[0].sourceText'),fixture.sourceText);assert.ok(await e("document.querySelector('#import-preview .ai-suggestion').textContent.includes('AI đề xuất B')"));
  await e("document.querySelector('#import-preview .preview-question details:last-child').open=true;document.querySelector('#import-preview').scrollIntoView({block:'start'});document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).forEach(a=>a.finish())");await screenshot('translation-after-fix-desktop');
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:1100,deviceScaleFactor:1,mobile:true});await e("document.querySelector('#import-preview .preview-question').scrollIntoView({block:'start'})");await screenshot('translation-after-fix-mobile');assert.ok(await e('document.documentElement.scrollWidth<=innerWidth+1'));assert.deepEqual(browser.exceptions,[]);assert.equal(replayCalls,1);
});
