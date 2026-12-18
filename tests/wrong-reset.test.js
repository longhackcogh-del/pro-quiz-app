const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('Reset only own wrong history, preserve grading, suppress old active answers and record fresh mistakes',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'quiz-wrong-reset-'));process.env.DATABASE_FILE=path.join(directory,'test.sqlite');
  const {loadAuthenticatedApp,authenticatedFetch}=require('./auth-client'),app=loadAuthenticatedApp(),db=require('../server/database');const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.on('listening',r));const base='http://127.0.0.1:'+server.address().port;
  t.after(async()=>{app.locals.quizAIImports.dispose();await new Promise(r=>server.close(r));db.close();await fs.promises.rm(directory,{recursive:true,force:true});});
  const user=await authenticatedFetch(base,'reset-user','reset@example.com'),other=await authenticatedFetch(base,'other-reset','other@example.com');
  const post=body=>({method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body)}),del={...post({confirm:true}),method:'DELETE'};
  async function fixture(client){const result=await(await client(base+'/api/questions/import',post({questions:[{prompt:'Reset fixture',options:['A','B','C','D'],answerIndex:0,confirmed:true}]}))).json();return result.imported[0].id;}
  const id=await fixture(user),otherId=await fixture(other);
  async function wrong(client,q,complete){const a=await(await client(base+'/api/attempts',post({questionIds:[q]}))).json();await client(base+'/api/attempts/'+a.id+'/answer',{...post({feedbackOnly:true,questionId:q,selectedIndex:1,currentIndex:0}),method:'PATCH'});if(complete)await client(base+'/api/attempts/'+a.id+'/submit',{method:'POST'});return a.id;}
  const completed=await wrong(user,id,true),active=await wrong(user,id,false),otherActive=await wrong(other,otherId,false);await wrong(other,otherId,true);
  const before=db.prepare('SELECT * FROM attempts WHERE id=?').get(completed),activeBefore=db.prepare('SELECT answers FROM attempts WHERE id=?').get(active);
  assert.equal((await fetch(base+'/api/wrong-answers',del)).status,401);assert.equal((await user(base+'/api/wrong-answers',{...post({}),method:'DELETE'})).status,400);
  assert.equal((await user(base+'/api/wrong-answers',{...del,headers:{'Content-Type':'application/json',Origin:'https://evil.example'}})).status,403);
  db.exec("CREATE TRIGGER fail_reset BEFORE DELETE ON wrong_answers BEGIN SELECT RAISE(ABORT,'rollback'); END");
  assert.equal((await user(base+'/api/wrong-answers',del)).status,500);assert.equal((await(await user(base+'/api/wrong-answers')).json()).length,2);assert.equal(db.prepare('SELECT COUNT(*) AS total FROM wrong_history_resets').get().total,0);db.exec('DROP TRIGGER fail_reset');
  assert.equal((await user(base+'/api/wrong-answers',del)).status,200);assert.equal((await(await user(base+'/api/wrong-answers')).json()).length,0);assert.equal((await(await user(base+'/api/stats')).json()).wrong,0);
  assert.deepEqual(db.prepare('SELECT * FROM attempts WHERE id=?').get(completed),before);assert.deepEqual(db.prepare('SELECT answers FROM attempts WHERE id=?').get(active),activeBefore);assert.ok(db.prepare('SELECT id FROM questions WHERE id=?').get(id));
  assert.equal((await(await other(base+'/api/wrong-answers')).json()).length,2);assert.ok((await(await other(base+'/api/wrong-answers')).json()).some(q=>q.attemptId===otherActive));
  await user(base+'/api/attempts/'+active+'/submit',{method:'POST'});assert.equal((await(await user(base+'/api/wrong-answers')).json()).length,0);assert.equal(db.prepare('SELECT COUNT(*) AS total FROM wrong_history_resets').get().total,0);
  const fresh=await wrong(user,id,false);assert.equal((await(await user(base+'/api/wrong-answers')).json()).length,1);await user(base+'/api/wrong-answers',del);
  // Explicitly answering again in the same active attempt is a new mistake.
  await user(base+'/api/attempts/'+fresh+'/answer',{...post({feedbackOnly:true,questionId:id,selectedIndex:1,currentIndex:0}),method:'PATCH'});assert.equal((await(await user(base+'/api/wrong-answers')).json()).length,1);
  await user(base+'/api/attempts/'+fresh+'/submit',{method:'POST'});assert.equal((await(await user(base+'/api/wrong-answers')).json()).length,1);assert.equal((await user(base+'/api/wrong-answers',del)).status,200);assert.equal((await user(base+'/api/wrong-answers',del)).status,200);
});
