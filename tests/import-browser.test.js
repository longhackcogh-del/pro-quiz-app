// Native Chrome DevTools + Node built-ins: no browser automation dependency.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const browserPath = [
  process.env.PRO_QUIZ_TEST_BROWSER,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
].find((candidate) => candidate && fs.existsSync(candidate));

test('Browser: proposal stays unconfirmed, edits invalidate it, save starts the imported questions, missing key keeps preview', { skip: !browserPath, timeout: 60000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pro-quiz-browser-'));
  process.env.DATABASE_FILE = path.join(directory, 'test.sqlite');
  process.env.GEMINI_API_KEY = '';
  process.env.OPENAI_API_KEY = 'test-only-not-a-real-key';
  process.env.QUIZ_TEACHER_ENABLED = 'true';
  process.env.GOOGLE_CLIENT_ID = '';
  process.env.GOOGLE_CLIENT_SECRET = '';
  process.env.GOOGLE_REDIRECT_URI = '';
  const provider = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body);
    if (!payload.response_format) {
      if (payload.messages.at(-1).content === 'slow') await new Promise((resolve) => setTimeout(resolve, 150));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: 'MOCK OPENAI CHAT RESPONSE' } }] }));
      return;
    }
    const input = JSON.parse(payload.messages.at(-1).content);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ suggestions: input.map((question) => ({ id: question.id, answerIndex: question.prompt.includes('passage') ? null : 3, needsReview: question.prompt.includes('passage'), reason: question.prompt.includes('passage') ? 'Thiếu đoạn văn để suy luận.' : 'Before nghĩa là trước khi.', prompt: 'DO NOT USE AI TEXT' })).reverse() }) } }] }));
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  process.env.OPENAI_API_URL = `http://127.0.0.1:${provider.address().port}`;
  // Inject Google responses only in this isolated test process; the browser still uses real HTTP cookies and callbacks.
  const actualFetch = global.fetch;
  global.fetch = async (url,options) => {
    if (String(url) === 'https://oauth2.googleapis.com/token') return Response.json({access_token:'test-google-token'});
    if (String(url) === 'https://openidconnect.googleapis.com/v1/userinfo') return Response.json({sub:'browser-google-user',name:'Browser Test User',email:'browser@example.com',email_verified:true});
    return actualFetch(url,options);
  };
  let app;
  try { app = require('../server/app'); } finally { global.fetch = actualFetch; }
  const db = require('../server/database');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));
  let socket;
  let browser;
  t.after(async () => {
    if (socket?.readyState === WebSocket.OPEN) { socket.send(JSON.stringify({ id: 999999, method: 'Browser.close' })); socket.close(); }
    if (browser && browser.exitCode === null) await Promise.race([new Promise((resolve) => browser.once('exit', resolve)), new Promise((resolve) => setTimeout(resolve, 3000))]);
    if (browser && browser.exitCode === null) browser.kill();
    await Promise.all([new Promise((resolve) => server.close(resolve)), new Promise((resolve) => provider.close(resolve))]);
    db.close();
    const target = path.resolve(directory);
    if (path.dirname(target) === path.resolve(os.tmpdir()) && path.basename(target).startsWith('pro-quiz-browser-')) await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 });
  });
  // Only the temporary headless browser in Linux CI needs these runner flags.
  const ciFlags=process.env.CI && process.platform==='linux' ? ['--no-sandbox','--disable-dev-shm-usage'] : [];
  browser = spawn(browserPath, ['--headless=new', ...ciFlags, '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${path.join(directory, 'profile')}`, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const endpoint = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('Browser DevTools did not start: '+buffer.slice(-2000))), 15000);
    browser.once('error', (error) => { clearTimeout(timer); reject(error); });
    browser.once('exit', code => { clearTimeout(timer); reject(new Error('Test browser exited '+code+': '+buffer.slice(-2000))); });
    browser.stderr.on('data', (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let nextId = 0;
  const pending = new Map();
  const exceptions = [];
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
    const callback = pending.get(message.id);
    if (callback) { pending.delete(message.id); callback(message); }
  });
  async function send(method, params = {}, sessionId) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`DevTools timeout: ${method}`)); }, 15000);
      pending.set(id, (message) => { clearTimeout(timer); message.error ? reject(new Error(message.error.message)) : resolve(message.result); });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
    });
  }
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId).catch(error => { throw new Error(error.message+' while evaluating: '+expression.slice(0,200)); });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function until(expression) {
    for (let index = 0; index < 100; index++) {
      if (await evaluate(expression)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Browser condition did not become true: ${expression}`);
  }
  async function dialogAction(expression,{value,accept=true}={}){
    await evaluate(`window.appDialogTask=${expression};undefined`);
    await until("document.querySelector('#app-dialog').open");
    if(value!==undefined)await evaluate(`document.querySelector('#app-dialog-input').value=${JSON.stringify(value)}`);
    if(expression==='createQuestionFolder()')await screenshot('app-folder-name-dialog');
    await evaluate(`document.querySelector('#app-dialog-${accept?'accept':'cancel'}').click();window.appDialogTask`);
  }
  async function screenshot(name) {
    if (!process.env.PRO_QUIZ_CAPTURE_SCREENSHOTS) return;
    await evaluate("document.getAnimations().filter(animation => animation.effect.getTiming().iterations !== Infinity).forEach(animation => animation.finish())");
    const captureDirectory = path.resolve(__dirname, '..', 'artifacts', 'ui-review');
    fs.mkdirSync(captureDirectory, {recursive:true});
    const result = await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},sessionId);
    fs.writeFileSync(path.join(captureDirectory,name+'.png'),Buffer.from(result.data,'base64'));
  }
  const designMetrics = `JSON.stringify({sidebar:getComputedStyle(document.querySelector('.sidebar')).width,background:getComputedStyle(document.body).backgroundColor,hero:getComputedStyle(document.querySelector('.hero-main')).backgroundImage,radius:getComputedStyle(document.querySelector('.hero-main')).borderRadius,font:getComputedStyle(document.body).fontFamily})`;
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false},sessionId);
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]},sessionId);
  if(process.env.PRO_QUIZ_MOTION_DEMO){
    await send('Page.navigate',{url:pathToFileURL(process.env.PRO_QUIZ_MOTION_DEMO).href},sessionId);
    await until("document.readyState==='complete'&&typeof state!=='undefined'&&typeof setView==='function'");
    for(const theme of ['focus','pastel']){
      await evaluate(`setStudyTheme('${theme}');closeLogin()`);
      for(const view of ['v-menu','v-list','v-paste','v-quiz','v-result','v-wrong','v-settings']){
        await evaluate(`setView('${view}')`);await screenshot('demo-'+theme+'-'+view);
      }
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true},sessionId);
      await evaluate("setView('v-paste')");await screenshot('demo-'+theme+'-mobile-import');
      await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false},sessionId);
    }
  }
  await send('Page.navigate',{url:pathToFileURL(path.resolve(__dirname,'..','PRO_QUIZ_APP_kho_cau_hoi.html')).href},sessionId);
  await until("document.readyState === 'complete' && !!document.querySelector('#home')");
  const prototypeMetrics = await evaluate(designMetrics);
  await screenshot('prototype-desktop');
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` }, sessionId);
  await until("typeof handleAIQuestionAnalysis === 'function' && document.readyState === 'complete'");
  await until("document.querySelector('#statTotal').textContent === '0' && authState !== null");
  assert.notEqual(await evaluate(designMetrics),prototypeMetrics);
  assert.equal(await evaluate('document.documentElement.dataset.theme'),'focus');
  await evaluate("document.querySelector('#theme-switch').click()");
  assert.equal(await evaluate('document.documentElement.dataset.theme'),'pastel');
  assert.equal(await evaluate("document.querySelector('#theme-switch').getAttribute('aria-pressed')"),'true');
  await send('Page.reload',{},sessionId);
  await until("typeof setStudyTheme==='function'&&typeof loadAccount==='function'&&document.readyState==='complete'&&authState!==null");
  assert.equal(await evaluate('document.documentElement.dataset.theme'),'pastel');
  await evaluate("setView('v-settings');document.querySelector('[data-theme-pick=focus]').click()");
  assert.equal(await evaluate('document.documentElement.dataset.theme'),'focus');
  assert.equal(await evaluate("document.querySelector('[data-theme-pick=focus]').getAttribute('aria-pressed')"),'true');
  await evaluate("closeLogin();document.querySelector('#theme-switch').focus()");
  assert.equal(await evaluate("document.activeElement.id"),'theme-switch');
  await send('Page.bringToFront',{},sessionId);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'},sessionId);
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13},sessionId);
  assert.equal(await evaluate('document.documentElement.dataset.theme'),'pastel');
  await evaluate("setStudyTheme('focus')");
  await evaluate("setView('v-menu')");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#study-chat')).display"),'none');
  await evaluate('toggleStudyChat(true)');
  assert.equal(await evaluate("Math.round(document.querySelector('#study-chat').getBoundingClientRect().width)"),368);
  assert.equal(await evaluate("Math.round(document.querySelector('#study-chat').getBoundingClientRect().height)"),466);
  assert.equal(await evaluate("document.querySelector('#study-chat-toggle').getAttribute('aria-expanded')"),'true');
  await screenshot('app-desktop-chat');
  await evaluate('toggleStudyChat(false); openLogin()');
  assert.equal(await evaluate("document.querySelector('#google-login-button').disabled"),true);
  assert.equal(await evaluate("document.querySelector('#sideName').textContent"),'Khách học tập');
  await screenshot('app-login');
  async function signBrowserIn() {
    const base='http://127.0.0.1:'+server.address().port;
    const cookie=await require('./auth-client').signIn(base);
    await send('Network.setCookie',{name:'quiz_session',value:cookie.slice('quiz_session='.length),url:base,httpOnly:true,sameSite:'Lax'},sessionId);
    await evaluate('loadAccount()');
  }
  await signBrowserIn();
  await evaluate('closeLogin()');
  await evaluate("window.alert=window.confirm=window.prompt=()=>{throw Error('Native browser dialogs must not be used')};openView('v-paste')");
  await evaluate("document.querySelector('#import-mode').value='none';changeImportMode();continueImportWorkflow()");
  const text = '1. Could you check the departure time .............. we leave for the airport? A. throughout B. during C. until D. before\n\n2. According to the passage, why did he leave? A. Work B. Study C. Travel D. Family';
  await evaluate(`document.querySelector('#paste-input').value=${JSON.stringify(text)}; handleAIQuestionAnalysis()`);
  assert.equal(await evaluate('state.pending.length'), 2);
  assert.equal(await evaluate("document.querySelector('[data-answer]').value"), '3');
  assert.equal(await evaluate("document.querySelector('[data-confirm]').checked"), false);
  assert.ok(await evaluate("document.querySelector('#import-preview').textContent.includes('AI đề xuất — chưa xác nhận')"));
  assert.ok(await evaluate("document.querySelectorAll('[data-suggestion]')[1].textContent.includes('Cần xem lại')"));
  assert.equal(await evaluate('collectPreview()[0].answerIndex'), null);
  await evaluate('saveImportPreview(true).catch(showError)');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get().count, 0);
  await evaluate("document.querySelector('[data-confirm]').click(); const prompt=document.querySelector('[data-prompt]'); prompt.value += ' (reviewed)'; prompt.dispatchEvent(new Event('input', {bubbles:true}))");
  assert.equal(await evaluate("document.querySelector('[data-confirm]').checked"), false);
  assert.equal(await evaluate('state.pending[0].aiSuggestionIndex'), null);
  await evaluate('analyzePreviewAnswers()');
  assert.ok((await evaluate("document.querySelector('[data-prompt]').value")).endsWith('(reviewed)'));
  assert.ok(!(await evaluate("document.querySelector('#import-preview').textContent")).includes('DO NOT USE AI TEXT'));
  await evaluate("document.querySelector('[data-confirm]').click(); saveImportPreview(true)");
  assert.equal(await evaluate('state.view'), 'v-quiz');
  assert.equal(await evaluate('state.attempt.total'), 1);
  const beforeTheme=await evaluate("JSON.stringify({attempt:state.attempt,questions:state.questions,view:state.view})");
  await evaluate("window.themeQuizNode=document.querySelector('#quiz-options-container');setStudyTheme('pastel')");
  assert.equal(await evaluate("JSON.stringify({attempt:state.attempt,questions:state.questions,view:state.view})"),beforeTheme);
  assert.equal(await evaluate("window.themeQuizNode===document.querySelector('#quiz-options-container')"),true);
  await screenshot('app-pastel-practice');
  await evaluate("setStudyTheme('focus')");
  await evaluate("document.querySelector('#ai-chat-input-field').value='Explain'; sendCustomMessageToAI()");
  assert.equal(await evaluate("document.querySelector('#ai-messages-box .chat-bubble.ai').textContent"), 'MOCK OPENAI CHAT RESPONSE');
  const chatBeforeTheme=await evaluate("document.querySelector('#ai-messages-box').innerHTML");
  await evaluate("setStudyTheme('pastel');setStudyTheme('focus')");
  assert.equal(await evaluate("document.querySelector('#ai-messages-box').innerHTML"),chatBeforeTheme);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM chat_messages').get().count, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get().count, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM questions WHERE answer_status='confirmed'").get().count, 1);
  assert.equal(db.prepare('SELECT source_text FROM questions ORDER BY id LIMIT 1').get().source_text, text.split('\n\n')[0]);
  await evaluate('openViewQuestions()');
  await screenshot('app-question-bank');
  const pendingId = db.prepare("SELECT id FROM questions WHERE answer_status='unconfirmed'").get().id;
  await evaluate(`suggestStoredQuestion(${pendingId}, document.querySelector('#scroller-questions-list button'))`);
  assert.equal(db.prepare('SELECT answer_index FROM questions WHERE id=?').get(pendingId).answer_index, null);
  await evaluate(`document.querySelector('#confirm-question-${pendingId}').value='1'; confirmStoredQuestion(${pendingId}, document.querySelector('#scroller-questions-list button'))`);
  assert.equal(db.prepare('SELECT answer_index FROM questions WHERE id=?').get(pendingId).answer_index, 1);
  await evaluate("(async()=>{state.attempt=await api('/api/attempts',post({})); await showQuiz(); document.querySelector('#ai-chat-input-field').value='slow'; const pending=sendCustomMessageToAI(); state.attempt.currentIndex=1; await showQuiz(); await pending;})()");
  assert.equal(await evaluate("document.querySelector('#ai-messages-box .chat-bubble.ai') === null"), true);

  // Same frontend with no API key: actual upload + manual confirmation still work.
  process.env.OPENAI_API_KEY = '';
  await evaluate(`openView('v-paste'); processLocalFileParsing({target:{files:[new File([${JSON.stringify(text.split('\n\n')[0])}], 'exam.txt', {type:'text/plain'})]}})`);
  await evaluate("document.querySelector('#import-mode').value='none';changeImportMode()");
  assert.ok(await evaluate("document.querySelector('#file-upload-status-label').textContent.includes('Đã đọc thành công')"));
  await evaluate('handleAIQuestionAnalysis()');
  assert.equal(await evaluate('state.pending.length'), 1);
  assert.ok(await evaluate("document.querySelector('#import-message').textContent.includes('Chưa kết nối AI')"));
  assert.equal(await evaluate("document.querySelector('[data-prompt]').value"), 'Could you check the departure time .............. we leave for the airport?');
  await evaluate("document.querySelector('[data-answer]').value='3'; document.querySelector('[data-confirm]').click(); saveImportPreview(true)");
  assert.equal(await evaluate('state.attempt.total'), 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get().count, 3);
  await evaluate('openViewQuestions()');
  const beforeCancelledCreate=await evaluate('questionSets.length');
  await dialogAction('createQuestionSet()',{accept:false});
  assert.equal(await evaluate('questionSets.length'),beforeCancelledCreate);
  await dialogAction('createQuestionSet()',{value:'Chapter 1'});
  assert.equal(await evaluate('questionSets.length'),1);
  await dialogAction('renameQuestionSet()',{value:'Cancelled name',accept:false});
  assert.equal(await evaluate('selectedQuestionSet().name'),'Chapter 1');
  const beforeCancelledReset=db.prepare('SELECT COUNT(*) AS count FROM questions').get().count;
  await dialogAction('hardResetDatabase()',{accept:false});
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get().count,beforeCancelledReset);
  await evaluate("toggleQuestionSelection(state.questions[0].id,true); document.querySelector('#question-set-target').value=String(questionSets[0].id)");
  await dialogAction('moveSelectedQuestions()');
  assert.equal(await evaluate('filteredBankQuestions().length'),1);
  await evaluate('(async()=>{window.beforeSetPractice=await api("/api/attempts",post({}));await practiceQuestionSet();})()');
  assert.equal(await evaluate('state.attempt.total'),1);
  assert.equal(await evaluate("document.querySelector('#practiceSubject').textContent"),'Chapter 1');
  assert.equal(await evaluate("document.querySelector('#practice-picker-button').textContent"),'Chapter 1');
  assert.equal(await evaluate("document.querySelector('#v-quiz .practice-focus')"),null);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.practice-layout')).gridTemplateColumns.split(' ').length"),1);
  await evaluate("createNewPractice()");
  assert.equal(await evaluate("document.querySelector('#practice-picker-dialog').open"),true);
  await evaluate('startSelectedPractice()');
  assert.equal(await evaluate('state.attempt.total'),1);
  assert.equal(await evaluate("document.querySelector('#practiceSubject').textContent"),'Chapter 1');
  await evaluate("window.resumeId=state.attempt.id;setView('v-list');window.resumeTask=startQuizSession();undefined");
  await until("document.querySelector('#practice-decision').open");
  if(process.env.PRO_QUIZ_PRACTICE_SCREENSHOT){
    const screenshot=await send('Page.captureScreenshot',{format:'png'},sessionId);
    fs.writeFileSync(process.env.PRO_QUIZ_PRACTICE_SCREENSHOT.replace(/\.png$/,'-resume.png'),Buffer.from(screenshot.data,'base64'));
  }
  await evaluate("document.querySelector('#practice-decision-accept').click();window.resumeTask");
  assert.equal(await evaluate('state.attempt.id'),await evaluate('window.resumeId'));
  assert.equal(await evaluate('state.view'),'v-quiz');
  await evaluate("setView('v-list');window.resumeTask=startQuizSession();undefined");
  await until("document.querySelector('#practice-decision').open");
  await evaluate("document.querySelector('#practice-decision').close('dismiss');window.resumeTask");
  assert.equal(await evaluate('state.view'),'v-list');
  await evaluate("window.resumeTask=startQuizSession();undefined");
  await until("document.querySelector('#practice-decision').open");
  await evaluate("document.querySelector('#practice-decision-alternative').click();window.resumeTask");
  assert.equal(await evaluate("document.querySelector('#practice-picker-dialog').open"),true);
  assert.equal(await evaluate("document.querySelector('#practice-selection-start').disabled"),false);
  await evaluate("document.querySelector('#practice-picker-dialog').close()");
  assert.equal(await evaluate("formatQuizDate('2026-11-23T10:00:00.000Z')===formatQuizDate('2026-11-23 10:00:00')"),true);
  assert.equal(await evaluate("formatQuizDate('invalid')"),'—');
  await evaluate('state.attempt=window.beforeSetPractice; openViewQuestions()');
  await dialogAction('renameQuestionSet()',{value:'Renamed chapter'});
  assert.equal(await evaluate('selectedQuestionSet().name'),'Renamed chapter');
  await dialogAction('deleteQuestionSet()',{accept:false});
  assert.equal(await evaluate('questionSets.length'),1);
  await evaluate("api('/api/question-sets/contents/move',{...post({questionIds:state.questions.map(q=>q.id),setId:null}),method:'PATCH'})");
  await dialogAction('deleteQuestionSet()');
  assert.equal(await evaluate('questionSets.length'),0);
  assert.equal(await evaluate('state.questions.length'),3);
  await evaluate("document.querySelector('#bank-search').value='no-such-question-xyz'; filterQuestionBank()");
  await until("!document.querySelector('#bank-empty').hidden");
  await evaluate("document.querySelector('#bank-search').value=''; filterQuestionBank()");
  await evaluate('showQuiz()');
  const sourceAttemptId = await evaluate('state.attempt.id');
  await evaluate('chooseAnswer((state.questions.find(q=>q.id===currentQuestion().id).answerIndex+1)%4)');
  await evaluate('openWrongLogView()');
  assert.equal(await evaluate("document.querySelectorAll('#scroller-wrong-list .question-card').length"),1);
  assert.ok(await evaluate("document.querySelector('#scroller-wrong-list').textContent.includes('ĐANG LÀM')"));
  await evaluate('practiceAllWrong()');
  const earlyReviewId = await evaluate('state.attempt.id');
  assert.notEqual(earlyReviewId,sourceAttemptId);
  assert.equal(await evaluate('state.attempt.total'),1);
  assert.equal(await evaluate('state.busy'),false);
  // The original answer's delayed navigation must not submit or modify the new review.
  await new Promise(resolve=>setTimeout(resolve,2800));
  assert.equal(await evaluate('state.attempt.id'),earlyReviewId);
  assert.equal(await evaluate('state.attempt.status'),'in_progress');
  assert.equal(await evaluate('currentQuestion().selectedIndex'),null);
  assert.equal((await evaluate(`api('/api/attempts/${sourceAttemptId}')`)).currentIndex,1);
  await evaluate(`(async()=>{await api('/api/attempts/${sourceAttemptId}/cursor',{...post({currentIndex:0}),method:'PATCH'});state.attempt=await api('/api/attempts/${sourceAttemptId}');await showQuiz()})()`);
  for (let index=0; index<3; index++) {
    await evaluate("(()=>{const wrong=[...document.querySelectorAll('.option-item')].find(button => Number(button.dataset.optionIndex)!==state.questions.find(q=>q.id===currentQuestion().id).answerIndex);wrong.click()})()");
    await until('!state.answerPending && !state.busy');
    await evaluate('advancePractice()');
    await until(index===2 ? "state.view === 'v-result'" : `state.attempt.currentIndex === ${index+1} && !state.busy`);
  }
  assert.equal(await evaluate('state.attempt.score'),0);
  assert.ok(await evaluate("document.querySelector('#result-score-summary').textContent.includes('0/3')"));
  await screenshot('app-results');
  await evaluate('retestIncorrectOnly()');
  assert.equal(await evaluate('state.attempt.total'),3);
  await evaluate('openWrongLogView()');
  assert.equal(await evaluate("document.querySelectorAll('#scroller-wrong-list .question-card').length"),3);
  assert.ok(!(await evaluate("document.querySelector('#scroller-wrong-list').textContent")).includes('undefined'));
  await screenshot('app-wrong-history');
  await evaluate('(async()=>{await refreshHeader(); clearTimeout(toastTimer); document.querySelector("#app-toast").classList.remove("show")})()');
  for (const width of [1440,768,390,320]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<760},sessionId);
    for (const view of ['v-menu','v-list','v-paste','v-quiz','v-wrong','v-pdf','v-settings','v-help','v-edit','v-result']) {
      await evaluate(`setView('${view}')`);
      const overflow = await evaluate('document.documentElement.scrollWidth > window.innerWidth');
      assert.equal(overflow,false,`${view} must fit viewport ${width}px`);
    }
    await evaluate("setView('v-menu'); toggleStudyChat(true)");
    const bounds = await evaluate("(()=>{const r=document.querySelector('#study-chat').getBoundingClientRect();return {left:r.left,right:r.right,bottom:r.bottom,width:r.width}})()");
    assert.ok(bounds.left >= 0 && bounds.right <= width && bounds.bottom <= 900);
    assert.ok(bounds.width <= Math.min(368,width-24));
    if (width===390) await screenshot('app-mobile-chat');
    await evaluate('toggleStudyChat(false)');
    if (width===1440) await screenshot('app-desktop');
    if (width===390) await screenshot('app-mobile');
    if (width===390) {
      await evaluate('openLogin()');
      assert.equal(await evaluate('document.documentElement.scrollWidth > window.innerWidth'),false);
      await screenshot('app-mobile-login');
      await evaluate('closeLogin()');
    }
  }
  // The corrected reference uses a paginated table and real bulk/editor mutations.
  await evaluate(`(async()=>{await api('/api/questions/import',post({questions:Array.from({length:42},(_,index)=>({prompt:'Bank pagination fixture '+index,options:['Alpha','Beta','Gamma','Delta'],sourceText:'Test only',confirmed:index%2===0,answerIndex:index%2===0?0:null}))}));await openViewQuestions()})()`);
  assert.equal(await evaluate("document.querySelectorAll('#bankTableBody tr').length"),20);
  assert.equal(await evaluate("document.querySelector('#bankTotal').textContent"),'45');
  const newestId = await evaluate('Math.max(...state.questions.map(question=>question.id))');
  assert.equal(await evaluate("document.querySelector('#bankTableBody .qid').textContent"),'#'+newestId);
  await evaluate('toggleSelectPage(true); setBankPage(2)');
  assert.equal(await evaluate('bankSelected.size'),20);
  assert.equal(await evaluate("document.querySelector('#selectPage').checked"),false);
  await evaluate("document.querySelector('#pageSize').value='50'; changePageSize()");
  assert.equal(await evaluate("document.querySelectorAll('#bankTableBody tr').length"),45);
  assert.equal(await evaluate("document.querySelector('#selectPage').indeterminate"),true);
  await evaluate("bankSelected.clear(); document.querySelector('#bank-filter').value='unconfirmed'; bankFilterChanged()");
  assert.equal(await evaluate("document.querySelectorAll('#bankTableBody tr').length"),21);
  await evaluate("document.querySelector('#bank-filter').value='all'; document.querySelector('#bankSort').value='oldest'; document.querySelector('#pageSize').value='20'; bankFilterChanged()");
  assert.equal(await evaluate("document.querySelector('#bankTableBody .qid').textContent"),'#1');
  await evaluate("document.querySelector('#jumpPage').value='3'; jumpToPage()");
  assert.equal(await evaluate("document.querySelectorAll('#bankTableBody tr').length"),5);
  await evaluate('clearBankSearch(); editQuestion(1)');
  assert.equal(await evaluate("document.querySelector('#editModal').classList.contains('open')"),true);
  await evaluate("document.querySelector('#editQuestion').value+=' updated'; saveEdit()");
  assert.equal(db.prepare('SELECT answer_status FROM questions WHERE id=1').get().answer_status,'unconfirmed');
  assert.equal(db.prepare('SELECT answer_index FROM questions WHERE id=1').get().answer_index,null);
  await evaluate("editQuestion(1); document.querySelector('#editCorrect').value='2'; document.querySelector('#editConfirmed').checked=true; saveEdit()");
  assert.equal(db.prepare('SELECT answer_index FROM questions WHERE id=1').get().answer_index,2);
  const pendingIds = await evaluate("state.questions.filter(question=>question.answerStatus!=='confirmed').slice(0,2).map(question=>question.id)");
  await evaluate(`bankSelected.clear(); bankSelected.add(${pendingIds[0]}); bankSelected.add(${pendingIds[1]}); bankAnswerDrafts.set(${pendingIds[0]},1)`);
  await dialogAction('bulkConfirm()',{accept:false});
  assert.equal(db.prepare('SELECT answer_status FROM questions WHERE id=?').get(pendingIds[0]).answer_status,'unconfirmed');
  await dialogAction('bulkConfirm()');
  assert.equal(db.prepare('SELECT answer_index FROM questions WHERE id=?').get(pendingIds[0]).answer_index,1);
  assert.equal(db.prepare('SELECT answer_status FROM questions WHERE id=?').get(pendingIds[1]).answer_status,'unconfirmed');
  assert.equal(await evaluate('bankSelected.size'),1);
  await dialogAction('bulkDelete()');
  assert.equal(db.prepare('SELECT id FROM questions WHERE id=?').get(pendingIds[1]),undefined);
  assert.equal(await evaluate('bankSelected.size'),0);
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false},sessionId);
  await evaluate("setView('v-list'); clearTimeout(toastTimer); document.querySelector('#app-toast').classList.remove('show')");
  await screenshot('app-question-bank');
  await evaluate('editQuestion(1)');
  await screenshot('app-bank-editor');
  await evaluate('closeEdit()');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true},sessionId);
  assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'),false);
  await screenshot('app-mobile-bank');
  process.env.QUIZ_TEACHER_ENABLED = 'false';
  await evaluate('refreshHeader()');
  await evaluate("setView('v-quiz'); toggleStudyChat(true)");
  assert.equal(await evaluate("document.querySelector('#ai-chat-input-field').disabled"),true);
  assert.equal(await evaluate("document.querySelector('#chat-send').disabled"),true);
  assert.ok(await evaluate("document.querySelector('#chat-context').textContent.includes('tạm khóa')"));
  const appBase = `http://127.0.0.1:${server.address().port}`;
  process.env.GOOGLE_CLIENT_ID = 'browser-test-client';
  process.env.GOOGLE_CLIENT_SECRET = 'browser-test-secret';
  process.env.GOOGLE_REDIRECT_URI = appBase+'/auth/google/callback';
  await evaluate("(async()=>{await api('/api/auth/logout',{method:'POST'}); await loadAccount(); toggleStudyChat(false)})()");
  await evaluate("window.savedStartGoogleLogin=startGoogleLogin; window.directGoogleClicks=0; startGoogleLogin=async()=>{window.directGoogleClicks++}; openLogin()");
  assert.equal(await evaluate('window.directGoogleClicks'),1);
  assert.equal(await evaluate("document.querySelector('#loginScreen').classList.contains('open')"),false);
  await evaluate('startGoogleLogin=window.savedStartGoogleLogin');
  const loginStart = await actualFetch(appBase+'/auth/google',{redirect:'manual'});
  const googleState = new URL(loginStart.headers.get('location')).searchParams.get('state');
  await send('Network.setCookie',{name:'quiz_oauth',value:googleState,url:appBase,httpOnly:true,sameSite:'Lax'},sessionId);
  await send('Page.navigate',{url:appBase+'/auth/google/callback?code=browser-test-code&state='+googleState},sessionId);
  await until("document.readyState === 'complete' && typeof authState !== 'undefined' && authState?.user?.id === 'browser-google-user'");
  assert.equal(await evaluate("document.querySelector('#sideName').textContent"),'Browser Test User');
  await evaluate('openLogin()');
  assert.equal(await evaluate("document.querySelector('#account-profile').hidden"),false);
  assert.equal(await evaluate("document.querySelector('#profile-email').textContent"),'browser@example.com');
  assert.equal(await evaluate("document.querySelector('#login-title').textContent"),'Tài khoản của bạn');
  await screenshot('app-account-signed-in');
  await evaluate('window.beforeAccountReload = true');
  await send('Page.reload',{},sessionId);
  await until("document.readyState === 'complete' && !window.beforeAccountReload && typeof authState !== 'undefined' && authState?.user?.id === 'browser-google-user'");
  const questionCountBeforeLogout = db.prepare('SELECT COUNT(*) AS count FROM questions').get().count;
  await evaluate('(async()=>{await openLogin(); await startGoogleLogin()})()');
  assert.equal(await evaluate('authState.user'),null);
  assert.equal(await evaluate("document.querySelector('#sideName').textContent"),'Khách học tập');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get().count,questionCountBeforeLogout);
  await send('Page.navigate',{url:appBase+'/?auth=cancelled'},sessionId);
  await until("document.readyState === 'complete' && !!document.querySelector('#loginScreen.open') && document.querySelector('#login-feedback').textContent.includes('hủy')");
  assert.equal(await evaluate('authState.user'),null);
  await screenshot('app-login-cancelled');
  await signBrowserIn();
  // External ChatGPT -> real DOCX upload -> automatic preview -> explicit save.
  await evaluate("closeLogin();setView('v-paste');openImportGuide()");
  assert.equal(await evaluate("document.querySelector('#import-guide').open"),true);
  assert.ok(await evaluate("document.querySelector('#word-preparation-prompt').value.includes('Đáp án: C')"));
  await evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copiedQuizPrompt=text}}}); copyWordPrompt()");
  assert.equal(await evaluate('window.copiedQuizPrompt'),await evaluate('wordPreparationPrompt'));
  await evaluate("navigator.clipboard.writeText=async()=>{throw new Error('clipboard unavailable')}; copyWordPrompt()");
  assert.equal(await evaluate("document.querySelector('#word-preparation-prompt').selectionEnd"),(await evaluate('wordPreparationPrompt')).length);
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false},sessionId);
  await screenshot('app-word-import-guide');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true},sessionId);
  assert.equal(await evaluate("document.querySelector('#import-guide').scrollWidth > document.querySelector('#import-guide').clientWidth"),false);
  await screenshot('app-mobile-word-import-guide');
  const fixture = require('./document-fixtures');
  const preparedText = 'Câu 1: Thủ đô của Việt Nam là thành phố nào?\nA. Thành phố Hồ Chí Minh\nB. Đà Nẵng\nC. Hà Nội\nD. Hải Phòng\nĐáp án: C';
  const preparedWord = await fixture.docx(preparedText);
  const bankBeforeWord = db.prepare('SELECT COUNT(*) AS count FROM questions').get().count;
  await evaluate("document.querySelector('#import-mode').value='none';changeImportMode()");
  await evaluate(`uploadPreparedWord({target:{files:[new File([new Uint8Array(${JSON.stringify([...preparedWord])})],'chatgpt-prepared.docx',{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'})],value:''}})`);
  assert.equal(await evaluate("document.querySelector('#import-guide').open"),false);
  assert.equal(await evaluate('state.pending.length'),1);
  assert.equal(await evaluate('state.pending[0].answerIndex'),2);
  assert.equal(await evaluate("document.querySelector('[data-answer]').value"),'2');
  assert.equal(await evaluate("document.querySelector('#import-preview').hidden"),false);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get().count,bankBeforeWord);
  await screenshot('app-prepared-word-preview');
  await evaluate('saveImportPreview()');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get().count,bankBeforeWord+1);
  const lastWord = db.prepare('SELECT prompt,answer_index FROM questions ORDER BY id DESC LIMIT 1').get();
  assert.equal(lastWord.prompt,'Thủ đô của Việt Nam là thành phố nào?');
  assert.equal(lastWord.answer_index,2);
  const invalidWord = await fixture.docx('Tài liệu chưa được chuẩn hóa.');
  await evaluate(`processLocalFileParsing({target:{files:[new File([new Uint8Array(${JSON.stringify([...invalidWord])})],'unprocessed.docx')]}})`);
  assert.equal(await evaluate('state.pending.length'),0);
  assert.ok(await evaluate("document.querySelector('#import-message').textContent.includes('chưa tìm thấy câu hỏi')"));
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get().count,bankBeforeWord+1);
  const originalPreparationPrompt = await evaluate('wordPreparationPrompt');
  await evaluate('openTextbookGuide()');
  assert.equal(await evaluate("document.querySelector('#textbook-guide').open"),true);
  assert.ok(await evaluate("document.querySelector('#textbook-preparation-prompt').value.includes('20 câu mỗi chương')"));
  assert.ok(await evaluate("document.querySelector('#textbook-preparation-prompt').value.includes('Chuong_01_Ten_chuong.docx')"));
  await evaluate('navigator.clipboard.writeText=async text=>{window.copiedTextbookPrompt=text}; copyTextbookPrompt()');
  assert.equal(await evaluate('window.copiedTextbookPrompt'),await evaluate('textbookPreparationPrompt'));
  assert.notEqual(await evaluate('window.copiedTextbookPrompt'),originalPreparationPrompt);
  await screenshot('app-textbook-guide-mobile');
  assert.equal(await evaluate("document.querySelector('#textbook-guide').scrollWidth > document.querySelector('#textbook-guide').clientWidth"),false);
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false},sessionId);
  await screenshot('app-textbook-guide-desktop');
  await evaluate("document.querySelector('#textbook-guide').close(); openImportGuide()");
  assert.equal(await evaluate("document.querySelector('#word-preparation-prompt').value"),originalPreparationPrompt);
  await evaluate('copyWordPrompt()');
  assert.equal(await evaluate('window.copiedTextbookPrompt'),originalPreparationPrompt);
  await evaluate("document.querySelector('#import-guide').close(); openTextbookGuide()");
  const chapterBefore = db.prepare('SELECT COUNT(*) AS count FROM questions').get().count;
  await evaluate(`uploadChapterWord({target:{files:[new File([new Uint8Array(${JSON.stringify([...preparedWord])})],'Chuong_01_Ten_chuong.docx')],value:''}})`);
  assert.equal(await evaluate("document.querySelector('#textbook-guide').open"),false);
  assert.equal(await evaluate('state.pending.length'),1);
  assert.equal(await evaluate('state.pending[0].answerIndex'),2);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get().count,chapterBefore);
  await dialogAction('saveImportPreview()');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM questions').get().count,chapterBefore+1);
  // A slow save must show selection immediately, never an invented grade.
  await evaluate("(async()=>{const saved=await api('/api/questions/import',post({questions:['Fast one','Fast two'].map(prompt=>({prompt,options:['a','b','c','d'],answerIndex:1,confirmed:true}))}));state.attempt=await api('/api/attempts',post({questionIds:saved.imported.map(q=>q.id)}));state.teacherEnabled=false;await showQuiz();window.quizFetch=window.fetch;window.answerSends=0;window.chatReads=0;window.submitSends=0;window.fetch=(url,options)=>{if(String(url).endsWith('/chat'))window.chatReads++;if(String(url).endsWith('/submit'))window.submitSends++;if(String(url).endsWith('/answer')){window.answerSends++;return new Promise(resolve=>setTimeout(resolve,180)).then(()=>window.quizFetch(url,options));}return window.quizFetch(url,options);};window.soundEvents=[];window.soundPlay=quizSound.play;quizSound.play=name=>{window.soundEvents.push(name);return window.soundPlay(name)};window.pickTask=chooseAnswer(1).then(()=>{window.feedbackShown=!!document.querySelector('.option-item.correct')});window.immediatePick={pending:!!document.querySelector('.option-item.pending'),graded:!!document.querySelector('.option-item.correct,.option-item.wrong'),disabled:[...document.querySelectorAll('.option-item')].every(button=>button.disabled)};})()");
  assert.deepEqual(await evaluate('window.immediatePick'),{pending:true,graded:false,disabled:true});
  assert.deepEqual(await evaluate('window.soundEvents'),[]);
  await evaluate('window.pickTask');
  assert.equal(await evaluate('window.feedbackShown'),true);
  assert.deepEqual(await evaluate('window.soundEvents'),['correct']);
  assert.equal(await evaluate('state.attempt.currentIndex'),0,'Graded question stays until Next');
  await evaluate("document.querySelector('#ai-chat-input-field').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));document.querySelector('#quiz-prev-btn').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,repeat:true}))");
  assert.equal(await evaluate('state.attempt.currentIndex'),0,'Chat, other controls and held Enter must not advance');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'},sessionId);
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13},sessionId);
  await until('state.attempt.currentIndex===1 && !state.busy');
  assert.equal(await evaluate('window.answerSends'),1);
  assert.equal(await evaluate('window.chatReads'),0);
  const fastAttempt=await evaluate('state.attempt.id');
  assert.equal(db.prepare('SELECT current_index FROM attempts WHERE id=?').get(fastAttempt).current_index,1);
  await evaluate("window.fetch=(url,options)=>String(url).endsWith('/answer')?Promise.reject(new Error('Test offline')):window.quizFetch(url,options);chooseAnswer(0)");
  assert.equal(await evaluate('currentQuestion().selectedIndex'),null);
  assert.equal(await evaluate('Boolean(state.answerPending)||state.busy'),false);
  assert.deepEqual(await evaluate('window.soundEvents'),['correct']);
  assert.equal(await evaluate("!!document.querySelector('.option-item.correct,.option-item.wrong,.option-item.pending')"),false);
  const selectedOption=await evaluate("(()=>{const item=document.querySelector('.option-item');const range=document.createRange();range.selectNodeContents(item.lastElementChild);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);item.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));const result={text:selection.toString(),answer:currentQuestion().selectedIndex,pending:Boolean(state.answerPending),selectable:getComputedStyle(item).userSelect};selection.removeAllRanges();return result;})()");
  assert.ok(selectedOption.text);assert.equal(selectedOption.answer,null);assert.equal(selectedOption.pending,false);assert.equal(selectedOption.selectable,'text');
  await evaluate("window.fetch=(url,options)=>{if(String(url).endsWith('/submit'))window.submitSends++;return window.quizFetch(url,options)};chooseAnswer(1)");
  await evaluate('Promise.all([finishQuiz(),finishQuiz()])');
  assert.equal(await evaluate('window.submitSends'),1);
  assert.equal(await evaluate('state.attempt.score'),2);
  assert.equal(await evaluate('state.view'),'v-result');
  await evaluate('window.fetch=window.quizFetch');
  await evaluate("(async()=>{state.attempt=await api('/api/attempts',post({}));await showQuiz();window.manualChatFetch=window.fetch;window.manualChatPosts=0;window.fetch=(url,options)=>{if(String(url).endsWith('/chat')&&options?.method==='POST')window.manualChatPosts++;return window.manualChatFetch(url,options)};state.teacherEnabled=true;const questions=await api('/api/questions');const question=currentQuestion();const correct=questions.find(q=>q.id===question.id).answerIndex;await chooseAnswer((correct+1)%4);clearTimeout(state.transitionTimer);const position=state.attempt.currentIndex;await navigatePractice(position===0?1:0);await navigatePractice(position);})()");
  assert.equal(await evaluate('window.manualChatPosts'),0,'Wrong answer and revisiting must not request AI');
  assert.equal(await evaluate('window.soundEvents.at(-1)'), 'wrong');
  await evaluate('quizSound.play=window.soundPlay');
  await evaluate("quickChat('Explain this question')");
  assert.equal(await evaluate('window.manualChatPosts'),1,'Only an explicit question requests AI');
  await evaluate('window.fetch=window.manualChatFetch');
  const formulaText=String.raw`Câu 1: Đạo hàm \(y=\ln(x^2+1)\):
A. \(\frac{1}{x^2+1}\)
B. \(\frac{2x}{x^2+1}\)
C. \(\sqrt{x}\)
D. \(\int_0^1 x\,dx\)
Đáp án đúng: B`;
  await evaluate(`(async()=>{const data=await api('/api/imports/preview',post({text:${JSON.stringify(formulaText)}}));renderImportPreview(data);})()`);
  assert.equal(await evaluate("document.querySelectorAll('.formula-preview .katex').length"),5);
  await evaluate(`(async()=>{const saved=await api('/api/questions/import',post({text:${JSON.stringify(formulaText)}}));state.attempt=await api('/api/attempts',post({questionIds:saved.imported.map(q=>q.id)}));await showQuiz();})()`);
  assert.equal(await evaluate("document.querySelectorAll('#quiz-options-container .katex').length"),4);
  assert.equal(await evaluate("document.querySelectorAll('#quiz-question-container .katex').length"),1);
  await evaluate("appendMessageToChatWindow('ai',String.raw`\\(\\ce{3Fe + 2O2 -> Fe3O4}\\) và \\[\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}\\]`)");
  assert.equal(await evaluate("document.querySelectorAll('#ai-messages-box .chat-bubble:last-child .katex').length"),2);
  assert.equal(await evaluate("document.querySelectorAll('.katex-error').length"),0);
  if(process.env.PRO_QUIZ_FORMULA_SCREENSHOT){
    await evaluate("toggleStudyChat(false);document.fonts.ready");
    const screenshot=await send('Page.captureScreenshot',{format:'png'},sessionId);
    fs.writeFileSync(process.env.PRO_QUIZ_FORMULA_SCREENSHOT,Buffer.from(screenshot.data,'base64'));
  }
  await evaluate("appendMessageToChatWindow('ai',String.raw`\\(\\href{javascript:alert(1)}{unsafe}\\)`)");
  assert.equal(await evaluate("document.querySelector('#ai-messages-box a[href^=\"javascript:\"]')"),null);
  await evaluate("renderImportPreview({questions:Array.from({length:5000},(_,i)=>({id:'large-'+i,prompt:'Preview '+i,options:['A','B','C','D'],answerIndex:2,answerStatus:'confirmed'}))})");
  assert.equal(await evaluate("document.querySelectorAll('#import-preview .preview-question').length"),25);
  await evaluate("document.querySelector('[data-prompt]').value='Edited first';document.querySelector('[data-prompt]').dispatchEvent(new Event('input'));changeImportPreviewPage(2)");
  assert.equal(await evaluate('state.pending[0].prompt'),'Edited first');
  assert.equal(await evaluate('state.pending[0].confirmed'),false);
  await evaluate("document.querySelector('[data-answer]').value='1';document.querySelector('[data-answer]').dispatchEvent(new Event('change'));changeImportPreviewPage(3);changeImportPreviewPage(2)");
  assert.equal(await evaluate("document.querySelector('[data-answer]').value"),'1');
  assert.equal(await evaluate('collectPreview().length'),5000);
  await evaluate("openViewQuestions()");
  await dialogAction('createQuestionFolder()',{value:'Tiếng Anh'});
  assert.equal(await evaluate("document.querySelector('#folder-current').textContent"),'Tiếng Anh');
  await dialogAction('createQuestionSet()',{value:'Unit 8 - phần 1'});
  await evaluate("window.folderUnitId=Number(document.querySelector('#question-set-filter').value);window.folderId=bankFolder;toggleQuestionSelection(state.questions[0].id,true);document.querySelector('#question-set-target').value=String(window.folderUnitId)");
  await dialogAction('moveSelectedQuestions()');
  assert.equal(await evaluate('filteredBankQuestions().length'),1);
  await dialogAction('createQuestionSet()',{value:'Unit 8 - phần 2'});
  await evaluate("window.emptyPracticeId=Number(document.querySelector('#question-set-filter').value);openPracticePicker()");
  await evaluate("clearPracticeSelection();togglePracticeSet(String(window.emptyPracticeId),true);startSelectedPractice()");
  assert.equal(await evaluate("document.querySelector('#practice-picker-dialog').open"),true);
  assert.ok(await evaluate("document.querySelector('#practice-picker-status').textContent.includes('chưa có câu hỏi')"));
  await evaluate("document.querySelector('#practice-picker-dialog').close()");
  await evaluate("window.folderUnitTwo=Number(document.querySelector('#question-set-filter').value);const question=state.questions.find(q=>q.answerStatus==='confirmed'&&q.setId!==window.folderUnitId);toggleQuestionSelection(question.id,true);document.querySelector('#question-set-target').value=String(window.folderUnitTwo)");
  await dialogAction('moveSelectedQuestions()');
  await evaluate('openQuestionFolder(null)');
  assert.equal(await evaluate("document.querySelectorAll('.library-folder').length"),1);
  if(process.env.PRO_QUIZ_FOLDER_SCREENSHOT){
    await evaluate('document.fonts.ready');
    const screenshot=await send('Page.captureScreenshot',{format:'png'},sessionId);
    fs.writeFileSync(process.env.PRO_QUIZ_FOLDER_SCREENSHOT.replace(/\.png$/,'-root.png'),Buffer.from(screenshot.data,'base64'));
  }
  await evaluate('openQuestionFolder(window.folderId)');
  assert.equal(await evaluate("document.querySelectorAll('.library-set').length"),2);
  await evaluate("openPracticePicker()");
  await evaluate("clearPracticeSelection();document.querySelector('#practice-set-search').value='tieng anh';renderPracticeChoices();for(const id of [window.folderUnitId,window.folderUnitTwo]){const checkbox=document.querySelector('#practice-set-tree input[value=\"'+id+'\"]');checkbox.checked=true;checkbox.dispatchEvent(new Event('change',{bubbles:true}));}");
  assert.equal(await evaluate("document.querySelectorAll('#practice-set-tree input:checked').length"),2);
  assert.equal(await evaluate("document.querySelector('#practice-selection-count').textContent"),'Đã chọn 2 bộ');
  await evaluate("document.querySelector('#practice-set-search').value='no matching set';renderPracticeChoices()");
  assert.equal(await evaluate('practiceDraft.size'),2);
  await evaluate("document.querySelector('#practice-set-search').value='tieng anh';renderPracticeChoices()");
  if(process.env.PRO_QUIZ_PRACTICE_SCREENSHOT){
    const screenshot=await send('Page.captureScreenshot',{format:'png'},sessionId);
    fs.writeFileSync(process.env.PRO_QUIZ_PRACTICE_SCREENSHOT,Buffer.from(screenshot.data,'base64'));
  }
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true},sessionId);
  assert.ok(await evaluate("document.querySelector('#practice-picker-dialog').getBoundingClientRect().right<=window.innerWidth"));
  assert.ok(await evaluate("document.querySelector('#practice-selection-start').getBoundingClientRect().right<=window.innerWidth"));
  await evaluate('startSelectedPractice()');
  assert.equal(await evaluate('state.attempt.total'),2);
  assert.equal(await evaluate("document.querySelector('#practice-picker-button').textContent"),'2 bộ câu hỏi');
  await evaluate('openViewQuestions();');
  assert.ok(await evaluate("document.querySelector('.top-actions').getBoundingClientRect().right<=window.innerWidth"));
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.library-grid')).gridTemplateColumns.split(' ').length"),1);
  assert.ok(await evaluate("[...document.querySelectorAll('.library-card')].every(card=>card.getBoundingClientRect().right<=window.innerWidth)"));
  await send('Emulation.clearDeviceMetricsOverride',{},sessionId);
  if(process.env.PRO_QUIZ_FOLDER_SCREENSHOT){
    await evaluate('document.fonts.ready');
    const screenshot=await send('Page.captureScreenshot',{format:'png'},sessionId);
    fs.writeFileSync(process.env.PRO_QUIZ_FOLDER_SCREENSHOT,Buffer.from(screenshot.data,'base64'));
  }
  await evaluate('openSetFolderDialog(window.folderUnitId)');
  await evaluate("document.querySelector('#set-folder-target').value='none';moveSetToFolder({preventDefault(){}})");
  assert.equal(await evaluate('questionSets.find(set=>set.id===window.folderUnitId).folderId'),null);
  await evaluate('openQuestionFolder(window.folderId)');
  await dialogAction('renameQuestionFolder()',{value:'English renamed'});
  assert.equal(await evaluate("document.querySelector('#folder-current').textContent"),'English renamed');
  await dialogAction('deleteQuestionFolder()');
  assert.equal(await evaluate('questionFolders.length'),0);
  assert.ok(await evaluate('questionSets.some(set=>set.id===window.folderUnitId && set.questionCount===1)'));
  await evaluate("(async()=>{window.bulkFolder=await api('/api/question-folders',post({name:'Bulk folder'}));window.bulkSets=await Promise.all(['Bulk one','Bulk two'].map(name=>api('/api/question-sets',post({name}))));await loadQuestionSets();openQuestionFolder(null)})()");
  await evaluate("for(const set of window.bulkSets){const checkbox=document.querySelector('[data-set-id=\"'+set.id+'\"] .library-set-check');checkbox.click();}");
  assert.equal(await evaluate('librarySelected.size'),2);
  assert.equal(await evaluate("document.querySelector('#library-selection').hidden"),false);
  const beforeBulkDelete=await evaluate('state.questions.length');
  await evaluate("api('/api/questions/import',post({setId:window.bulkSets[0].id,questions:[{prompt:'Delete with set',options:['a','b','c','d'],answerIndex:0,confirmed:true}]}))");
  await evaluate('openViewQuestions()');
  assert.equal(await evaluate('state.questions.length'),beforeBulkDelete+1);
  await evaluate("openSelectedSetsDialog();document.querySelector('#move-set-dialog').close()");
  assert.equal(await evaluate('librarySelected.size'),2);
  await evaluate("openSelectedSetsDialog();document.querySelector('#set-folder-target').value=String(window.bulkFolder.id);moveSetToFolder({preventDefault(){}})");
  assert.equal(await evaluate('questionSets.filter(set=>set.folderId===window.bulkFolder.id).length'),2);
  await evaluate('window.bulkSets.forEach(set=>toggleLibrarySet(set.id,true))');
  await dialogAction('deleteSelectedSets()',{accept:false});
  assert.equal(await evaluate('librarySelected.size'),2);
  await dialogAction('deleteSelectedSets()');
  assert.ok(await evaluate('window.bulkSets.every(item=>!questionSets.some(set=>set.id===item.id))'));
  assert.equal(await evaluate("document.querySelector('#library-selection').hidden"),true);
  assert.equal(await evaluate('state.questions.length'),beforeBulkDelete);
  assert.equal(await evaluate("document.querySelector('#bankTotal').textContent"),String(beforeBulkDelete));
  assert.equal(await evaluate("document.querySelector('#badge-question-count').textContent"),`${beforeBulkDelete} câu hỏi`);
  await evaluate("(async()=>{await api('/api/question-folders/'+window.bulkFolder.id,{method:'DELETE'});await loadQuestionSets();openQuestionFolder(null)})()");
  const preservedSets=await evaluate('questionSets.map(set=>({id:set.id,count:set.questionCount}))');
  await evaluate("navigateTo('v-paste')");
  await dialogAction('createImportQuestionSet()',{value:'Direct import 66'});
  const importSet=await evaluate('state.importSetId');
  const import66=Array.from({length:66},(_,index)=>`Câu ${index+1}: New import ${index}\nA. One\nB. Two\nC. Three\nD. Four\nĐáp án: A`).join('\n\n');
  await evaluate(`document.querySelector('#paste-input').value=${JSON.stringify(import66)};handleImportQuestionsManual()`);
  assert.equal(await evaluate('state.pending.length'),66);
  await evaluate('changeImportPreviewPage(2)');
  assert.equal(await evaluate("document.querySelector('#import-set-target').value"),String(importSet));
  await evaluate('saveImportPreview()');
  assert.equal(await evaluate('state.view'),'v-list');
  assert.equal(await evaluate('filteredBankQuestions().length'),66);
  assert.equal(await evaluate('questionSets.find(set=>set.id==='+importSet+').questionCount'),66);
  assert.deepEqual(await evaluate('questionSets.filter(set=>set.id!=='+importSet+').map(set=>({id:set.id,count:set.questionCount}))'),preservedSets);
  await dialogAction('createQuestionSet()',{value:'Move all 66'});
  const moveSet=await evaluate('selectedQuestionSet().id');
  await evaluate(`document.querySelector('#question-set-filter').value='${importSet}';bankFilterChanged();toggleSelectPage(true);setBankPage(2);toggleSelectPage(true)`);
  assert.equal(await evaluate('bankSelected.size'),40);
  await evaluate('selectAllBankResults()');assert.equal(await evaluate('bankSelected.size'),66);
  await evaluate(`document.querySelector('#question-set-target').value='${importSet}';renderBankMoveState();moveSelectedQuestions()`);
  assert.equal(await evaluate("document.querySelector('#bank-move-selected').disabled"),true);
  assert.equal(await evaluate("document.querySelector('#app-dialog').open"),false);
  await evaluate(`document.querySelector('#question-set-target').value='${moveSet}';renderBankMoveState()`);
  await dialogAction('moveSelectedQuestions()',{accept:false});
  assert.equal(await evaluate('questionSets.find(set=>set.id==='+importSet+').questionCount'),66);
  await dialogAction('moveSelectedQuestions()');
  assert.equal(await evaluate('selectedQuestionSet().id'),moveSet);assert.equal(await evaluate('filteredBankQuestions().length'),66);
  assert.equal(await evaluate('questionSets.find(set=>set.id==='+importSet+').questionCount'),0);
  await evaluate('toggleSelectPage(true);document.querySelector("#bank-search").value="New import";filterQuestionBank()');
  assert.equal(await evaluate('bankSelected.size'),0);
  // Guided workflow: destination first, atomic new set, explicit invalid/duplicate decisions.
  await evaluate("document.querySelector('#bank-search').value='';openQuestionFolder(null);beginNewImport()");
  assert.equal(await evaluate('importStep'),1);
  assert.equal(await evaluate("document.querySelector('#import-mode').value"),'new');
  await evaluate('continueImportWorkflow()');
  assert.equal(await evaluate('importStep'),1);
  await dialogAction('createImportFolder()',{value:'Wizard subject'});
  const wizardFolder=await evaluate('state.importFolderId');
  const beforeWizardSets=await evaluate('questionSets.length');
  await evaluate("document.querySelector('#import-new-name').value='Wizard chapter';document.querySelector('#app-toast').classList.remove('show')");
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false},sessionId);
  await screenshot('app-import-destination');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true},sessionId);
  assert.ok(await evaluate("document.querySelector('#import-folder-target').getBoundingClientRect().right<=innerWidth"));
  await screenshot('app-import-destination-mobile');
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false},sessionId);
  await evaluate('continueImportWorkflow()');
  assert.equal(await evaluate('importStep'),2);
  assert.equal(await evaluate('questionSets.length'),beforeWizardSets);
  await screenshot('app-import-source');
  const wizardText='Câu 1: Wizard first\nA. One\nB. Two\nC. Three\nD. Four\nĐáp án: A\n\nCâu 2: Wizard second\nA. One\nB. Two\nC. Three\nD. Four\n\nCâu 3: Broken block\nA. Alone';
  await evaluate(`processLocalFileParsing({target:{files:[new File([${JSON.stringify(wizardText)}],'wizard.txt',{type:'text/plain'})]}})`);
  assert.equal(await evaluate('importStep'),3);
  assert.equal(await evaluate('state.pending.length'),2);
  assert.equal(await evaluate('state.importInvalid.length'),1);
  await evaluate("filterImportReview('review')");
  assert.equal(await evaluate("document.querySelectorAll('#import-preview .preview-question').length"),1);
  assert.equal(await evaluate('collectPreview().length'),2);
  await evaluate("filterImportReview('all');saveImportPreview().catch(error=>window.wizardError=error.message)");
  assert.ok(await evaluate('window.wizardError'));
  assert.equal(await evaluate('questionSets.length'),beforeWizardSets);
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true},sessionId);
  assert.ok(await evaluate("document.querySelector('.import-steps').getBoundingClientRect().right<=innerWidth"));
  await screenshot('app-import-review-mobile');
  await send('Emulation.clearDeviceMetricsOverride',{},sessionId);
  await evaluate("document.querySelector('#import-skip-invalid').checked=true;saveImportPreview()");
  const wizardSet=await evaluate('selectedQuestionSet().id');
  assert.equal(await evaluate('selectedQuestionSet().questionCount'),2);
  assert.equal(await evaluate('selectedQuestionSet().folderId'),wizardFolder);
  assert.equal(await evaluate('questionSets.length'),beforeWizardSets+1);
  await evaluate(`beginImportIntoSet(${wizardSet})`);
  assert.equal(await evaluate('importStep'),2);
  assert.equal(await evaluate("document.querySelector('#import-mode').value"),'existing');
  const appendText='Câu 1: Wizard first\nA. One\nB. Two\nC. Three\nD. Four\nĐáp án: A\n\nCâu 2: Wizard third\nA. One\nB. Two\nC. Three\nD. Four\nĐáp án: B';
  await evaluate(`document.querySelector('#paste-input').value=${JSON.stringify(appendText)};handleImportQuestionsManual()`);
  assert.ok(await evaluate("document.querySelector('#import-save-summary').textContent.includes('2 câu hiện có + 2 câu hợp lệ = 4')"));
  await evaluate("document.querySelector('#import-duplicates').value='skip'");
  await dialogAction('saveImportPreview()');
  assert.equal(await evaluate('selectedQuestionSet().questionCount'),3);
  assert.equal(await evaluate('selectedQuestionSet().id'),wizardSet);
  await evaluate(`beginImportIntoSet(${wizardSet});document.querySelector('#paste-input').value=${JSON.stringify(appendText)};handleImportQuestionsManual()`);
  await dialogAction('saveImportPreview()',{accept:false});
  assert.equal(await evaluate('state.pending.length'),2);
  assert.equal(await evaluate('questionSets.find(set=>set.id==='+wizardSet+').questionCount'),3);
  await evaluate('cancelImportPreview();openQuestionFolder(null)');
  assert.equal(await evaluate("document.querySelector('#scroller-questions-list').hidden"),true);
  await evaluate(`openQuestionFolder(${wizardFolder});toggleLibrarySet(${wizardSet},true);practiceSelectedLibrarySets()`);
  assert.deepEqual(await evaluate('[...practiceDraft]'),[String(wizardSet)]);
  await evaluate("document.querySelector('#practice-picker-dialog').close()");
  for(const theme of ['focus','pastel']){
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false},sessionId);
    await evaluate(`setStudyTheme('${theme}');setView('v-menu');refreshHeader()`);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.home-heading [data-theme-copy="${theme}"]')).visibility`),'visible');
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.hero-copy [data-theme-copy="${theme}"]')).visibility`),'visible');
    await evaluate("Promise.all([...document.querySelectorAll('.hero-art img')].map(img=>img.decode()))");
    assert.ok(await evaluate("document.querySelector('#home-folders').textContent.includes('Wizard subject')"));
    assert.ok(await evaluate("document.querySelector('#home-sets').textContent.includes('Wizard chapter')"));
    await screenshot('app-'+theme+'-home');
    await evaluate(`openHomeSet(${wizardSet})`);
    assert.equal(await evaluate('selectedQuestionSet().id'),wizardSet);
    await screenshot('app-'+theme+'-library');
    await evaluate("setView('v-settings')");await screenshot('app-'+theme+'-settings');
    const contrast=await evaluate(`(()=>{const lum=color=>{const channels=color.match(/[0-9.]+/g).slice(0,3).map(Number).map(value=>value/255).map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4);return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722;};return ['body','.btn.primary','.option-item','.chat-context','.theme-picker'].map(selector=>{const node=document.querySelector(selector),style=getComputedStyle(node),background=selector==='.theme-picker'?getComputedStyle(document.body).backgroundColor:selector.startsWith('.theme-switch-option')?(document.documentElement.dataset.theme==='pastel'?getComputedStyle(document.querySelector('.theme-switch-thumb')).backgroundColor:getComputedStyle(document.querySelector('.theme-switch')).backgroundColor):style.backgroundColor;const a=lum(style.color),b=lum(background);return {selector,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};});})()`);
    assert.ok(contrast.every(item=>item.ratio>=4.5),JSON.stringify({theme,contrast}));
    await evaluate("window.themeDialog=appConfirm('Chuyển giao diện vẫn giữ nguyên dữ liệu học tập.',{title:'Kiểm tra hộp thoại'});undefined");
    await screenshot('app-'+theme+'-dialog');
    await evaluate("document.querySelector('#app-dialog').close('cancel');window.themeDialog");
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true},sessionId);
    await evaluate("setView('v-menu')");
    assert.ok(await evaluate("document.querySelector('#theme-switch').getBoundingClientRect().right<=innerWidth"));
    assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"));
    assert.equal(await evaluate('innerWidth'),390,'Effects must not enlarge the mobile layout viewport');
    await screenshot('app-'+theme+'-mobile');
  }
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]},sessionId);
  await evaluate("setStudyTheme('focus')");
  assert.equal(await evaluate("document.querySelector('#theme-switch').shadowRoot.querySelector('button').getAttribute('role')==='switch'"),true);
  await until("!document.documentElement.classList.contains('theme-changing')");
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]},sessionId);
  await evaluate("setStudyTheme('pastel')");
  assert.equal(await evaluate("document.documentElement.classList.contains('theme-changing')"),false);
  await evaluate(`beginImportIntoSet(${wizardSet});document.querySelector('#paste-input').value=${JSON.stringify(appendText)};handleImportQuestionsManual()`);
  const pendingBeforeTheme=await evaluate('JSON.stringify(collectPreview())');
  await evaluate("setStudyTheme('focus')");
  assert.equal(await evaluate('JSON.stringify(collectPreview())'),pendingBeforeTheme);
  await evaluate('cancelImportPreview()');
  // Sakuga controls drive real preferences; grading effects follow real API responses.
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false},sessionId);
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]},sessionId);
  await evaluate("for(let i=0;i<12;i++)document.querySelector('#theme-switch').shadowRoot.querySelector('button').click()");
  assert.equal(await evaluate("document.querySelector('#theme-switch').checked"),true);
  assert.equal(await evaluate('document.documentElement.dataset.theme'),'focus');
  await evaluate("document.querySelector('#sound-toggle').click();const slider=document.querySelector('#volume-slider').shadowRoot.querySelector('input');slider.value='24';slider.dispatchEvent(new Event('input',{bubbles:true,composed:true}));slider.dispatchEvent(new Event('change',{bubbles:true}));");
  assert.equal(await evaluate('quizSound.volume'),24);
  assert.equal(await evaluate("localStorage.getItem('pro-quiz-volume')"),'24');
  await evaluate("document.querySelector('#volume-slider').shadowRoot.querySelector('input').focus()");
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39},sessionId);
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39},sessionId);
  assert.equal(await evaluate('quizSound.volume'),25);
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  assert.equal(await evaluate("document.querySelector('#sound-panel').hidden"),true);
  await evaluate("setView('v-settings');document.querySelector('.ink-rating sakuga-rating').shadowRoot.querySelectorAll('button')[4].click()");
  assert.equal(await evaluate("localStorage.getItem('pro-quiz-experience-rating')"),'5');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('sakuga-rating')].map(r=>r.value)"),[5,5]);
  await evaluate("beginNewImport();state.pending=[];showImportStep(2);document.querySelector('#sakuga-import-tabs').shadowRoot.querySelectorAll('button')[1].click()");
  await until('smartMode===true');
  assert.equal(await evaluate("document.querySelector('#smart-import-panel').hidden"),false);
  await evaluate("document.querySelector('#sakuga-import-tabs').shadowRoot.querySelectorAll('button')[0].click()");
  await until('smartMode===false');
  await evaluate("window.checkboxEffects=0;window.originalSlash=SakugaFX.slash;SakugaFX.slash=(...args)=>{window.checkboxEffects++;return window.originalSlash(...args)};document.querySelector('#editConfirmed').click();document.querySelector('#editConfirmed').click();SakugaFX.slash=window.originalSlash");
  assert.equal(await evaluate('window.checkboxEffects'),2);
  await evaluate("api('/api/questions/import',post({questions:[]})).catch(showError)");
  assert.equal(await evaluate("document.querySelector('#app-toast').dataset.kind"),'error');
  assert.equal(await evaluate("document.querySelector('#ink-wait-title').textContent"),'Chưa hoàn tất');
  await evaluate("(async()=>{const data=await api('/api/questions/import',post({questions:[1,2,3].map(n=>({prompt:'Motion question '+n,options:['One','Two','Three','Four'],answerIndex:1,confirmed:true}))}));state.attempt=await api('/api/attempts',post({questionIds:data.imported.map(q=>q.id)}));await showQuiz();toggleStudyChat(false);await chooseAnswer(1);})()");
  assert.equal(await evaluate("document.querySelector('#study-chat-toggle').dataset.mood"),'happy');
  assert.equal(await evaluate('state.attempt.currentIndex'),0);
  const firstReaction=await evaluate("document.querySelector('#mochi-corner-reply').textContent");
  await screenshot('motion-correct-chat-closed');
  await evaluate('advancePractice();');await until('state.attempt.currentIndex===1&&!state.busy');
  await evaluate('chooseAnswer(1)');
  assert.equal(await evaluate("document.querySelector('#study-chat-toggle').dataset.mood"),'happy');
  assert.notEqual(await evaluate("document.querySelector('#mochi-corner-reply').textContent"),firstReaction);
  await evaluate('advancePractice()');await evaluate('chooseAnswer(0)');
  assert.equal(await evaluate("document.querySelector('#study-chat-toggle').dataset.mood"),'tease');
  assert.equal(await evaluate("document.querySelector('.option-item.wrong .mochi-result-mark').textContent"),'×');
  assert.equal(await evaluate("document.querySelector('.option-item.correct-answer .mochi-result-mark').textContent"),'✓');
  assert.equal(await evaluate("document.querySelector('#study-chat').classList.contains('open')"),false);
  await screenshot('motion-wrong-chat-closed');
  await evaluate("document.querySelector('.option-item.wrong').focus()");
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'},sessionId);
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13},sessionId);
  await until("state.view==='v-result'");
  await screenshot('motion-results-rating');
  await evaluate("document.querySelector('#study-chat-toggle').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
  await new Promise(resolve=>setTimeout(resolve,9100));
  await until("document.querySelector('#study-chat-toggle').dataset.mood==='yarn'");
  await new Promise(resolve=>setTimeout(resolve,7300));
  await until("document.querySelector('#study-chat-toggle').dataset.mood==='butterfly'");
  // Allow the complete idle sequence to reach sleep, then wake by touch.
  await new Promise(resolve=>setTimeout(resolve,5700));
  assert.equal(await evaluate("document.querySelector('#study-chat-toggle').dataset.mood"),'sleep');
  await evaluate("document.querySelector('#study-chat-toggle').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch'}))");
  assert.equal(await evaluate("document.querySelector('#study-chat-toggle').dataset.mood"),'wake');
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:500,y:300},sessionId);
  await until("document.querySelector('#study-chat-toggle svg').style.getPropertyValue('--gaze-x')!==''");
  await evaluate("showError(new Error('Không thể lưu. Nội dung vẫn được giữ để bạn thử lại.'))");
  assert.equal(await evaluate("document.querySelector('#app-toast').dataset.kind"),'error');
  for(const width of [390,1440]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width===390},sessionId);
    // Inspect rendered frames after the emulated viewport resize, not stale pre-layout transforms.
    for(let frame=0;frame<5;frame++){
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      const bounds=await evaluate("(()=>{const r=document.querySelector('#app-toast').shadowRoot.querySelector('.toast').getBoundingClientRect();return {left:r.left,right:r.right,width:innerWidth}})()");
      assert.ok(bounds.left>=0&&bounds.right<=bounds.width,JSON.stringify(bounds));
    }
    await screenshot('motion-error-toast-'+width);
  }
  await evaluate('openFeedback()');
  await evaluate("document.querySelector('#feedback-content').value='<img src=x onerror=alert(1)> Góp ý giao diện';submitFeedback({preventDefault(){}})");
  assert.equal(await evaluate("document.querySelector('#feedback-content').value"),'');
  assert.equal(await evaluate("document.querySelector('.feedback-card p').textContent"),'<img src=x onerror=alert(1)> Góp ý giao diện');
  assert.equal(await evaluate("document.querySelector('#feedback-list img')"),null);
  await evaluate('state.accountId=null;openFeedback()');
  assert.equal(await evaluate("document.querySelectorAll('.feedback-card').length"),1);
  assert.deepEqual(exceptions, []);
  if(process.env.PRO_QUIZ_LOCAL_PREVIEW_URL){
    await send('Page.navigate',{url:process.env.PRO_QUIZ_LOCAL_PREVIEW_URL},sessionId);
    await until("document.readyState==='complete'&&typeof authState!=='undefined'&&authState!==null");
    await evaluate('closeLogin()');
    for(const theme of ['focus','pastel']){
      await evaluate(`setStudyTheme('${theme}');setView('v-menu')`);
      await screenshot('localhost-normal-start-'+theme);
    }
  }
});
