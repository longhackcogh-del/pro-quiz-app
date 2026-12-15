const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('Admin permissions, preview, permanent deletion and isolation',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'quiz-admin-'));process.env.DATABASE_FILE=path.join(directory,'test.sqlite');process.env.ADMIN_GOOGLE_EMAILS='admin@example.com';
  const {loadAuthenticatedApp,authenticatedFetch}=require('./auth-client');const app=loadAuthenticatedApp(),db=require('../server/database');const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.on('listening',resolve));const base='http://127.0.0.1:'+server.address().port;
  t.after(async()=>{app.locals.quizAIImports.dispose();await new Promise(resolve=>server.close(resolve));db.close();await fs.promises.rm(directory,{recursive:true,force:true,maxRetries:30,retryDelay:100});});
  const admin=await authenticatedFetch(base,'admin','admin@example.com'),victim=await authenticatedFetch(base,'victim','victim@example.com'),other=await authenticatedFetch(base,'other','other@example.com');
  for(const client of [admin,victim,other])await client(base+'/api/stats');
  const post=value=>({method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(value)});
  assert.equal((await fetch(base+'/api/admin/users')).status,401);
  assert.equal((await other(base+'/api/admin/users')).status,403);
  assert.equal((await other(base+'/admin')).status,403);
  assert.equal((await admin(base+'/admin')).status,200);
  assert.equal((await(await admin(base+'/api/admin/status')).json()).isAdmin,true);
  assert.equal((await admin(base+'/api/admin/users/preview-delete',post({ids:['admin']}))).status,403);
  const insert=id=>{
    const folder=db.prepare('INSERT INTO question_folders(owner_id,name) VALUES (?,?)').run(id,'Folder').lastInsertRowid;
    const set=db.prepare('INSERT INTO question_sets(owner_id,name,folder_id) VALUES (?,?,?)').run(id,'Set',folder).lastInsertRowid;
    const q=db.prepare('INSERT INTO questions(owner_id,set_id,prompt,source_text) VALUES (?,?,?,?)').run(id,set,'Question','Original').lastInsertRowid;
    db.prepare('INSERT INTO options(question_id,option_index,text) VALUES (?,?,?)').run(q,0,'A');
    const a=db.prepare('INSERT INTO attempts(owner_id,question_order,option_orders) VALUES (?,?,?)').run(id,JSON.stringify([Number(q)]),'{}').lastInsertRowid;
    db.prepare('INSERT INTO wrong_answers(attempt_id,question_id,selected_index) VALUES (?,?,?)').run(a,q,0);
    db.prepare('INSERT INTO chat_messages(attempt_id,question_id,role,content) VALUES (?,?,?,?)').run(a,q,'user','Hello');
    db.prepare('INSERT INTO feedback(owner_id,author_name,content) VALUES (?,?,?)').run(id,id,'Feedback');
    db.prepare('INSERT INTO import_receipts(owner_id,request_id,payload_hash) VALUES (?,?,?)').run(id,'request','hash');
  };
  insert('victim');insert('other');
  const preview=await(await admin(base+'/api/admin/users/preview-delete',post({ids:['victim']}))).json();
  assert.equal(preview.users[0].counts.questions,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM questions').get().total,2);
  assert.equal((await other(base+'/api/admin/users/delete',post({token:preview.token,confirmation:'XÓA'}))).status,403);
  assert.equal((await admin(base+'/api/admin/users/delete',post({token:preview.token,confirmation:'wrong'}))).status,400);
  assert.equal((await admin(base+'/api/admin/users/delete',post({token:preview.token+'x',confirmation:'XÓA'}))).status,400);
  assert.equal((await admin(base+'/api/admin/users/delete',{...post({token:preview.token,confirmation:'XÓA'}),headers:{'Content-Type':'application/json',Origin:'https://evil.example'}})).status,403);
  db.prepare('INSERT INTO feedback(owner_id,author_name,content) VALUES (?,?,?)').run('victim','victim','Changed');
  assert.equal((await admin(base+'/api/admin/users/delete',post({token:preview.token,confirmation:'XÓA'}))).status,409);
  assert.ok(db.prepare('SELECT id FROM users WHERE id=?').get('victim'));
  const fresh=await(await admin(base+'/api/admin/users/preview-delete',post({ids:['victim']}))).json();
  db.exec("CREATE TRIGGER reject_admin_test_delete BEFORE DELETE ON users WHEN OLD.id='victim' BEGIN SELECT RAISE(ABORT,'test rollback'); END");
  assert.equal((await admin(base+'/api/admin/users/delete',post({token:fresh.token,confirmation:'XÓA'}))).status,500);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM questions WHERE owner_id=?').get('victim').total,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM chat_messages').get().total,2);
  assert.equal((await victim(base+'/api/stats')).status,200);
  db.exec('DROP TRIGGER reject_admin_test_delete');
  const {openBrowser,browserPath}=require('./smart-browser-driver');
  if (browserPath) {
    const browser=await openBrowser(directory);
    try {
      const cookie=await require('./auth-client').signIn(base,'admin','admin@example.com');
      await browser.command('Network.setCookie',{name:'quiz_session',value:cookie.slice('quiz_session='.length),url:base,httpOnly:true,sameSite:'Lax'});
      await browser.command('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
      await browser.command('Page.navigate',{url:base+'/admin'});
      await browser.until("document.querySelectorAll('#users tr').length===3");
      assert.equal(await browser.evaluate("document.querySelectorAll('#users input:disabled').length"),1);
      await browser.evaluate("document.querySelector('[aria-label=\"Chọn victim@example.com\"]').click();document.querySelector('#preview').click()");
      await browser.until("document.querySelector('#confirm').open");
      await browser.screenshot('admin-delete-desktop');
      await browser.evaluate("document.querySelector('#cancel').click()");
      assert.ok(db.prepare('SELECT id FROM users WHERE id=?').get('victim'));
      await browser.command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await browser.evaluate("document.querySelector('#preview').click()");
      await browser.until("document.querySelector('#confirm').open");
      assert.ok(await browser.evaluate("document.querySelector('#confirm').getBoundingClientRect().right<=innerWidth"));
      await browser.screenshot('admin-delete-mobile');
      await browser.evaluate("document.querySelector('#confirmation').value='XÓA';document.querySelector('#confirmation').dispatchEvent(new Event('input'));document.querySelector('#delete').click()");
      await browser.until("document.querySelector('#status').textContent.includes('Đã xóa 1 tài khoản')");
      assert.deepEqual(browser.exceptions,[]);
    } finally { await browser.close(); }
  } else {
    assert.equal((await admin(base+'/api/admin/users/delete',post({token:fresh.token,confirmation:'XÓA'}))).status,200);
    t.diagnostic('Browser unavailable: deletion verified through HTTP only.');
  }
  assert.equal((await victim(base+'/api/stats')).status,401);
  assert.equal((await other(base+'/api/stats')).status,200);
  for(const table of ['questions','question_sets','question_folders','attempts','feedback','import_receipts']){
    assert.equal(db.prepare(`SELECT COUNT(*) AS total FROM ${table} WHERE owner_id=?`).get('victim').total,0);
    assert.equal(db.prepare(`SELECT COUNT(*) AS total FROM ${table} WHERE owner_id=?`).get('other').total,1);
  }
  for(const table of ['options','wrong_answers','chat_messages'])assert.equal(db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total,1);
  assert.equal((await admin(base+'/api/admin/users/delete',post({token:fresh.token,confirmation:'XÓA'}))).status,409);
  delete process.env.ADMIN_GOOGLE_EMAILS;
  assert.equal((await admin(base+'/api/admin/users')).status,403);
});
