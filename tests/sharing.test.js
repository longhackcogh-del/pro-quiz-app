const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('Private library sharing: preview, independent copies, revocation, folders and grading',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'quiz-sharing-'));process.env.DATABASE_FILE=path.join(directory,'test.sqlite');
  const {loadAuthenticatedApp,authenticatedFetch}=require('./auth-client');const app=loadAuthenticatedApp(),db=require('../server/database');const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.on('listening',r));const base='http://127.0.0.1:'+server.address().port;
  t.after(async()=>{app.locals.quizAIImports.dispose();await new Promise(r=>server.close(r));db.close();await fs.promises.rm(directory,{recursive:true,force:true,maxRetries:20,retryDelay:100});});
  const alice=await authenticatedFetch(base,'alice','alice@example.com'),bob=await authenticatedFetch(base,'bob','bob@example.com');
  const post=data=>({method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(data)});
  await alice(base+'/api/stats');await bob(base+'/api/stats');
  const folder=(await(await alice(base+'/api/question-folders',post({name:'Shared folder'}))).json()).id;
  async function set(name,folderId){return(await(await alice(base+'/api/question-sets',post({name,folderId}))).json()).id;}
  const one=await set('One',folder),two=await set('Two',folder),privateSet=await set('Private',null);
  function add(setId,n,status='confirmed'){
    const id=Number(db.prepare('INSERT INTO questions(owner_id,set_id,prompt,source_text,answer_index,answer_status) VALUES (?,?,?,?,?,?)').run('alice',setId,'Question '+n,'PRIVATE SOURCE '+n,1,status).lastInsertRowid);
    for(let i=0;i<4;i++)db.prepare('INSERT INTO options(question_id,option_index,text) VALUES (?,?,?)').run(id,i,'Option '+i);return id;
  }
  const sourceId=add(one,1);add(two,2);add(privateSet,3);add(one,4,'unconfirmed');
  assert.equal((await fetch(base+'/api/shares?kind=set&id='+one)).status,401);
  assert.equal((await bob(base+'/api/shares?kind=set&id='+one)).status,404);
  assert.equal((await bob(base+'/api/shares?kind=set&id='+one,post({}))).status,404);
  assert.equal((await(await alice(base+'/api/shares?kind=set&id='+one)).json()).token,null);
  const share=await(await alice(base+'/api/shares?kind=set&id='+one,post({}))).json();assert.equal(share.token.length,43);
  const preview=await(await fetch(base+'/api/shared/'+share.token)).json();assert.equal(preview.questions.length,1);
  assert.equal(JSON.stringify(preview).includes('PRIVATE SOURCE'),false);assert.equal(JSON.stringify(preview).includes('alice@example.com'),false);assert.equal('answerIndex' in preview.questions[0],false);
  assert.equal((await fetch(base+'/api/shared/'+share.token+'?setId='+privateSet)).status,404);
  assert.equal((await fetch(base+'/api/shared/'+share.token+'/copy',post({newFolderName:'Shared lessons'}))).status,401);
  assert.equal((await bob(base+'/api/shared/'+share.token+'/copy',post({}))).status,400);
  assert.equal((await bob(base+'/api/shared/'+share.token+'/copy',post({folderId:folder}))).status,404);
  const copies=await Promise.all([bob(base+'/api/shared/'+share.token+'/copy',post({newFolderName:'Shared lessons'})),bob(base+'/api/shared/'+share.token+'/copy',post({newFolderName:'Shared lessons'}))]);assert.ok(copies.every(r=>r.status===200));
  const copy=await copies[0].json();assert.equal(copy.count,1);assert.equal(db.prepare('SELECT COUNT(*) AS total FROM questions WHERE owner_id=?').get('bob').total,1);
  const copiedId=copy.questionIdsBySet[one][0];assert.notEqual(copiedId,sourceId);
  assert.equal((await bob(base+'/api/questions/'+sourceId,{method:'DELETE'})).status,404);
  const attempt=await(await bob(base+'/api/attempts',post({questionIds:[copiedId]}))).json();assert.equal(attempt.total,1);
  assert.equal((await alice(base+'/api/attempts/'+attempt.id)).status,404);
  const graded=await bob(base+'/api/attempts/'+attempt.id+'/answer',{...post({feedbackOnly:true,questionId:copiedId,selectedIndex:1,currentIndex:0}),method:'PATCH'});assert.equal((await graded.json()).feedback.correct,true);
  const renewed=await(await alice(base+'/api/shares?kind=set&id='+one,post({}))).json();assert.notEqual(renewed.token,share.token);
  assert.equal((await fetch(base+'/api/shared/'+share.token)).status,404);
  assert.equal((await bob(base+'/api/shared/'+share.token+'/copy',post({newFolderName:'Shared lessons'}))).status,404);
  assert.equal((await alice(base+'/api/shares?kind=set&id='+one,{method:'DELETE',headers:{Origin:base}})).status,200);
  assert.equal((await fetch(base+'/api/shared/'+renewed.token)).status,404);assert.ok(db.prepare('SELECT id FROM questions WHERE id=?').get(copiedId));
  const group=await(await alice(base+'/api/shares?kind=folder&id='+folder,post({}))).json();
  const later=await set('Later',folder);add(later,5);
  const groupPreview=await(await fetch(base+'/api/shared/'+group.token)).json();assert.equal(groupPreview.sets.length,2);
  const groupCopy=await(await bob(base+'/api/shared/'+group.token+'/copy',post({newFolderName:'Shared lessons'}))).json();assert.equal(groupCopy.count,2);assert.ok(groupCopy.folderId);assert.equal(groupCopy.setIds.length,2);
  assert.equal((await bob(base+'/api/shares?kind=folder&id='+folder,{method:'DELETE'})).status,404);
  const csrf=await alice(base+'/api/shares?kind=set&id='+one,{...post({}),headers:{'Content-Type':'application/json',Origin:'https://evil.example'}});assert.equal(csrf.status,403);
  // A database failure cannot leave a partial folder, question or idempotency receipt.
  db.exec("CREATE TRIGGER copy_failure BEFORE INSERT ON options WHEN NEW.text='Option 0' BEGIN SELECT RAISE(ABORT,'test'); END");
  const failure=await(await alice(base+'/api/shares?kind=set&id='+two,post({}))).json();const before=db.prepare('SELECT COUNT(*) AS total FROM question_sets WHERE owner_id=?').get('bob').total;
  assert.equal((await bob(base+'/api/shared/'+failure.token+'/copy',post({newFolderName:'Shared lessons'}))).status,500);assert.equal(db.prepare('SELECT COUNT(*) AS total FROM question_sets WHERE owner_id=?').get('bob').total,before);db.exec('DROP TRIGGER copy_failure');
  assert.equal((await bob(base+'/api/shared/'+failure.token+'/copy',post({newFolderName:'Shared lessons'}))).status,200);
  const existingDestination=await(await alice(base+'/api/shares?kind=set&id='+two,post({}))).json();
  const inExisting=await(await bob(base+'/api/shared/'+existingDestination.token+'/copy',post({folderId:groupCopy.folderId}))).json();assert.equal(inExisting.folderId,groupCopy.folderId);
  // Reproduce receipts created by the original sharing flow without a folder.
  const receiptKey='share:'+require('node:crypto').createHash('sha256').update(existingDestination.token).digest('hex');
  db.prepare('UPDATE question_sets SET folder_id=NULL WHERE id=?').run(inExisting.setIds[0]);
  db.prepare('UPDATE import_receipts SET result=? WHERE owner_id=? AND request_id=?').run(JSON.stringify({...inExisting,folderId:null}),'bob',receiptKey);
  const beforeRepair=db.prepare('SELECT COUNT(*) AS total FROM questions WHERE owner_id=?').get('bob').total;
  const repaired=await(await bob(base+'/api/shared/'+existingDestination.token+'/copy',post({newFolderName:'Recovered shared set'}))).json();
  assert.ok(repaired.folderId,'An old receipt must not ignore the requested folder');
  assert.deepEqual(repaired.setIds,inExisting.setIds);
  assert.equal(db.prepare('SELECT folder_id FROM question_sets WHERE id=?').get(repaired.setIds[0]).folder_id,repaired.folderId);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM questions WHERE owner_id=?').get('bob').total,beforeRepair);
  const beforeRetryFolders=db.prepare('SELECT COUNT(*) AS total FROM question_folders WHERE owner_id=?').get('bob').total;
  const repairedAgain=await(await bob(base+'/api/shared/'+existingDestination.token+'/copy',post({newFolderName:'Recovered shared set'}))).json();assert.equal(repairedAgain.folderId,repaired.folderId);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM question_folders WHERE owner_id=?').get('bob').total,beforeRetryFolders);
  for(let i=0;i<26;i++)add(one,100+i);
  const pages=await(await alice(base+'/api/shares?kind=set&id='+one,post({}))).json();const first=await(await fetch(base+'/api/shared/'+pages.token)).json(),second=await(await fetch(base+'/api/shared/'+pages.token+'?page=2')).json();assert.equal(first.questions.length,25);assert.equal(first.hasNext,true);assert.equal(second.questions.length,2);
  // Browser exercises the actual share controls, public view, copying and learning.
  const {openBrowser,browserPath}=require('./smart-browser-driver');
  if(browserPath){
    const browser=await openBrowser(directory);try{
      const cookie=await require('./auth-client').signIn(base,'bob','bob@example.com');await browser.command('Network.setCookie',{name:'quiz_session',value:cookie.slice('quiz_session='.length),url:base,httpOnly:true,sameSite:'Lax'});
      const beforeReceive=db.prepare('SELECT COUNT(*) AS total FROM questions WHERE owner_id=?').get('bob').total;
      await browser.command('Page.navigate',{url:base+'/share/'+pages.token});await browser.until("document.querySelector('#receive-share-dialog')?.open&&!document.querySelector('#receive-confirm').disabled");
      assert.ok(await browser.evaluate("Boolean(document.querySelector('.sidebar'))"));assert.equal(await browser.evaluate("document.querySelector('#receive-destination').hidden"),false);
      assert.equal(db.prepare('SELECT COUNT(*) AS total FROM questions WHERE owner_id=?').get('bob').total,beforeReceive);
      await browser.evaluate("document.querySelector('#receive-cancel').click()");assert.equal(db.prepare('SELECT COUNT(*) AS total FROM questions WHERE owner_id=?').get('bob').total,beforeReceive);
      await browser.command('Page.navigate',{url:base+'/share/'+pages.token});await browser.until("document.querySelector('#receive-share-dialog')?.open&&!document.querySelector('#receive-confirm').disabled");
      await browser.evaluate("document.querySelector('#receive-folder-name').value='Received English'");await browser.screenshot('sharing-receive-set');
      await browser.evaluate("document.querySelector('#receive-confirm').click()");await browser.until("location.pathname==='/'&&state.view==='v-list'&&!document.querySelector('#receive-share-dialog').open");
      assert.equal(db.prepare('SELECT COUNT(*) AS total FROM questions WHERE owner_id=?').get('bob').total,beforeReceive+27);
      await browser.command('Page.navigate',{url:base+'/share/'+group.token});await browser.until("document.querySelector('#receive-share-dialog')?.open&&!document.querySelector('#receive-confirm').disabled");
      assert.equal(await browser.evaluate("document.querySelector('#receive-destination').hidden"),true);await browser.screenshot('sharing-receive-folder');
      await browser.evaluate("document.querySelector('#receive-confirm').click()");await browser.until("state.view==='v-list'&&!document.querySelector('#receive-share-dialog').open");
      await browser.until("document.querySelector('#folder-library .library-set .library-card-actions button:last-child')?.textContent==='Chia sẻ'");
      await browser.evaluate("document.querySelector('#folder-library .library-set .library-card-actions button:last-child').click()");await browser.until("document.querySelector('#share-dialog').open&&document.querySelector('#share-url').value.includes('/share/')");await browser.screenshot('sharing-dialog');
      const stableLink=await browser.evaluate("document.querySelector('#share-url').value");
      await browser.evaluate("document.querySelector('#share-close').click()");await browser.until("!document.querySelector('#share-dialog').open");
      await browser.evaluate("document.querySelector('#folder-library .library-set .library-card-actions button:last-child').click()");await browser.until("!document.querySelector('#share-enable').disabled");assert.equal(await browser.evaluate("document.querySelector('#share-url').value"),stableLink);
      assert.equal(await browser.evaluate("getComputedStyle(document.querySelector('#share-dialog')).animationName"),'share-enter');
      await browser.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copiedShareLink=text;}}});document.querySelector('#share-copy').click()");await browser.until("document.querySelector('#share-dialog').dataset.state==='copied'");assert.equal(await browser.evaluate('window.copiedShareLink'),stableLink);
      await browser.evaluate("document.documentElement.dataset.theme='pastel';new Promise(resolve=>setTimeout(resolve,650))");await browser.screenshot('sharing-pastel');
      await browser.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      assert.equal(await browser.evaluate("getComputedStyle(document.querySelector('#share-dialog')).animationName"),'none');
      await browser.evaluate("document.documentElement.dataset.theme='focus'");
      await browser.command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
      assert.ok(await browser.evaluate("document.querySelector('#share-dialog').getBoundingClientRect().right<=innerWidth"));await browser.screenshot('sharing-dialog-mobile');
      await browser.evaluate("document.querySelector('#share-disable').click()");await browser.until("document.querySelector('#share-url').value===''");
      await browser.evaluate("document.querySelector('#share-close').click()");await browser.until("!document.querySelector('#share-dialog').open");
      await browser.evaluate("openQuestionFolder(null);document.querySelector('#folder-library [data-folder-id] .library-card-actions button:last-child').click()");
      await browser.until("document.querySelector('#share-dialog').open&&document.querySelector('#share-url').value.includes('/share/')");assert.equal(await browser.evaluate('bankFolder'),null);
      await browser.command('Network.deleteCookies',{name:'quiz_session',url:base});await browser.command('Page.navigate',{url:base+'/share/'+pages.token});
      await browser.until("document.querySelector('#receive-share-dialog')?.open&&!document.querySelector('#receive-login').hidden");
      assert.equal(await browser.evaluate("document.querySelector('#receive-confirm').hidden"),true);assert.equal(await browser.evaluate("Boolean(document.querySelector('#questions'))"),false);
      await browser.evaluate('sessionStorage.setItem("quiz-share-return",'+JSON.stringify(pages.token)+')');
      await browser.command('Network.setCookie',{name:'quiz_session',value:cookie.slice('quiz_session='.length),url:base,httpOnly:true,sameSite:'Lax'});
      await browser.command('Page.navigate',{url:base+'/?auth=success'});await browser.until("document.querySelector('#receive-share-dialog')?.open&&!document.querySelector('#receive-confirm').disabled");
      assert.equal(await browser.evaluate('location.pathname'),'/');
      assert.deepEqual(browser.exceptions,[]);
    }finally{await browser.close();}
  }
  await alice(base+'/api/question-folders/'+folder,{method:'DELETE'});assert.equal((await fetch(base+'/api/shared/'+group.token)).status,404);assert.ok(db.prepare('SELECT id FROM question_sets WHERE id=?').get(groupCopy.setIds[0]));
});
