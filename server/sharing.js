const {randomBytes,createHash}=require('node:crypto');
const path=require('node:path');
const {ownerId}=require('./ownership');
module.exports=function registerSharing(app,db){
  const validToken=token=>typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token);
  const fail=(message,status=404)=>Object.assign(Error(message),{status});
  function target(req){
    const kind=req.query.kind??req.body?.kind,id=Number(req.query.id??req.body?.id);
    if(!['set','folder'].includes(kind)||!Number.isSafeInteger(id)||id<1)throw fail('Bộ hoặc thư mục không hợp lệ.',400);
    return {kind,id};
  }
  async function owned(kind,id){
    const row=await db.prepare(`SELECT id,name FROM ${kind==='set'?'question_sets':'question_folders'} WHERE id=? AND owner_id=?`).get(id,ownerId());
    if(!row)throw fail('Không tìm thấy bộ hoặc thư mục của bạn.');return row;
  }
  async function source(token){
    if(!validToken(token))throw fail('Link chia sẻ không hợp lệ hoặc đã bị tắt.');
    const share=await db.prepare('SELECT * FROM library_shares WHERE token=?').get(token);
    if(!share)throw fail('Link chia sẻ không còn hoạt động.');
    const root=await db.prepare(`SELECT name FROM ${share.kind==='set'?'question_sets':'question_folders'} WHERE id=? AND owner_id=?`).get(share.target_id,share.owner_id);
    if(!root)throw fail('Link chia sẻ không còn hoạt động.');
    const ids=JSON.parse(share.set_ids);
    const sets=await db.prepare('SELECT id,name FROM question_sets WHERE owner_id=?'+(share.kind==='folder'?' AND folder_id=?':'')+' ORDER BY id').all(share.owner_id,...(share.kind==='folder'?[share.folder_id]:[]));
    return {...share,name:root.name,sets:sets.filter(set=>ids.includes(set.id))};
  }
  async function questions(share,setId,{offset=0,limit=10001}={}){
    // Source text, provenance, AI chat and personal history are never public.
    const rows=await db.prepare("SELECT q.id,q.prompt,q.answer_index,o.option_index,o.text FROM questions q JOIN options o ON o.question_id=q.id WHERE q.id IN (SELECT id FROM questions WHERE owner_id=? AND set_id=? AND answer_status='confirmed' AND answer_index BETWEEN 0 AND 3 AND (SELECT COUNT(*) FROM options WHERE question_id=questions.id AND option_index BETWEEN 0 AND 3 AND TRIM(text)<>'')=4 ORDER BY id LIMIT ? OFFSET ?) AND q.owner_id=? ORDER BY q.id,o.option_index").all(share.owner_id,setId,limit,offset,share.owner_id);
    const items=new Map();for(const row of rows){if(!items.has(row.id))items.set(row.id,{id:row.id,prompt:row.prompt,answerIndex:row.answer_index,options:[]});items.get(row.id).options[row.option_index]=row.text;}return [...items.values()];
  }
  async function destination(owner,body,currentFolder=null){
    const folderId=body?.folderId??null,name=body?.newFolderName;
    if(name!==undefined){
      if(folderId!==null||typeof name!=='string'||!name.trim()||name.trim().length>100)throw fail('Nhập tên thư mục mới từ 1 đến 100 ký tự.',400);
      if(currentFolder!==null){const current=await db.prepare('SELECT id,name FROM question_folders WHERE id=? AND owner_id=?').get(currentFolder,owner);if(current?.name===name.trim())return current.id;}
      return Number((await db.prepare('INSERT INTO question_folders(owner_id,name) VALUES (?,?) RETURNING id').get(owner,name.trim())).id);
    }
    if(!Number.isSafeInteger(folderId)||folderId<1)throw fail('Chọn thư mục hoặc tạo thư mục mới để lưu bộ.',400);
    if(!await db.prepare('SELECT id FROM question_folders WHERE id=? AND owner_id=?').get(folderId,owner))throw fail('Thư mục lưu không thuộc tài khoản của bạn.');
    return folderId;
  }
  app.get('/share/:token',(req,res)=>{if(!validToken(req.params.token))return res.status(404).end();res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}).sendFile(path.join(__dirname,'../public/reference.html'));});
  app.get('/api/shares',async(req,res)=>{
    const {kind,id}=target(req);await owned(kind,id);
    const share=await db.prepare('SELECT token FROM library_shares WHERE owner_id=? AND kind=? AND target_id=?').get(ownerId(),kind,id);
    res.json({token:share?.token??null});
  });
  app.post('/api/shares',async(req,res)=>{
    const {kind,id}=target(req);
    const result=await db.transaction(async()=>{
      await owned(kind,id);
      const sets=kind==='set'?[{id}]:await db.prepare('SELECT id FROM question_sets WHERE owner_id=? AND folder_id=? ORDER BY id').all(ownerId(),id);
      if(!sets.length)throw fail('Thư mục chưa có bộ để chia sẻ.',400);
      if(sets.length>100)throw fail('Mỗi link thư mục tối đa 100 bộ.',413);
      const token=randomBytes(32).toString('base64url');
      await db.prepare('INSERT INTO library_shares(token,owner_id,kind,target_id,set_id,folder_id,set_ids) VALUES (?,?,?,?,?,?,?) ON CONFLICT(owner_id,kind,target_id) DO UPDATE SET token=excluded.token,set_ids=excluded.set_ids').run(token,ownerId(),kind,id,kind==='set'?id:null,kind==='folder'?id:null,JSON.stringify(sets.map(set=>set.id)));
      return {token};
    });res.status(201).json(result);
  });
  app.delete('/api/shares',async(req,res)=>{
    const {kind,id}=target(req);await owned(kind,id);
    await db.prepare('DELETE FROM library_shares WHERE owner_id=? AND kind=? AND target_id=?').run(ownerId(),kind,id);res.json({ok:true});
  });
  app.get('/api/shared/:token',async(req,res)=>{
    res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
    const share=await source(req.params.token);
    if(req.query.summary==='1'){
      const ids=share.sets.map(set=>set.id);
      const rows=ids.length?await db.prepare("SELECT set_id,COUNT(*) AS total FROM questions WHERE owner_id=? AND set_id IN ("+ids.map(()=>'?').join(',')+") AND answer_status='confirmed' AND answer_index BETWEEN 0 AND 3 AND (SELECT COUNT(*) FROM options WHERE question_id=questions.id AND option_index BETWEEN 0 AND 3 AND TRIM(text)<>'')=4 GROUP BY set_id").all(share.owner_id,...ids):[];
      const counts=new Map(rows.map(row=>[row.set_id,Number(row.total)]));
      return res.json({name:share.name,kind:share.kind,sets:share.sets.map(set=>({...set,questionCount:counts.get(set.id)||0})),questionCount:rows.reduce((sum,row)=>sum+Number(row.total),0)});
    }
    const setId=Number(req.query.setId??share.sets[0]?.id),page=Number(req.query.page??1);
    if(!Number.isSafeInteger(page)||page<1)throw fail('Trang không hợp lệ.',400);
    if(share.sets.length&&!share.sets.some(set=>set.id===setId))throw fail('Bộ không thuộc link chia sẻ.');
    const items=share.sets.length?await questions(share,setId,{offset:(page-1)*25,limit:26}):[];
    res.json({name:share.name,kind:share.kind,sets:share.sets,questions:items.slice(0,25).map(({answerIndex,id,...q})=>q),hasNext:items.length>25,page});
  });
  app.post('/api/shared/:token/copy',async(req,res)=>{
    const token=req.params.token;
    if(!validToken(token))throw fail('Link không hợp lệ.');
    const result=await db.transaction(async()=>{
      const share=await source(token),owner=ownerId(),key='share:'+createHash('sha256').update(token).digest('hex');
      const claim=await db.prepare('INSERT INTO import_receipts(owner_id,request_id,payload_hash) VALUES (?,?,?) ON CONFLICT(owner_id,request_id) DO NOTHING').run(owner,key,key);
      if(!claim.changes){
        const previous=JSON.parse((await db.prepare('SELECT result FROM import_receipts WHERE owner_id=? AND request_id=?').get(owner,key)).result);
        const alive=await db.prepare('SELECT id,folder_id FROM question_sets WHERE owner_id=? AND id IN ('+previous.setIds.map(()=>'?').join(',')+')').all(owner,...previous.setIds);
        if(alive.length!==previous.setIds.length)throw fail('Bạn đã lưu rồi xóa một phần bản sao này. Hãy xin link mới nếu muốn lưu lại.',409);
        if(share.kind==='set'){
          const folderId=await destination(owner,req.body,alive[0].folder_id);
          await db.prepare('UPDATE question_sets SET folder_id=? WHERE id=? AND owner_id=?').run(folderId,alive[0].id,owner);
          previous.folderId=folderId;
          await db.prepare('UPDATE import_receipts SET result=? WHERE owner_id=? AND request_id=?').run(JSON.stringify(previous),owner,key);
        }
        return {...previous,alreadyCopied:true};
      }
      const destinationId=share.kind==='set'?await destination(owner,req.body):null;
      const batches=[];let total=0;
      for(const set of share.sets){const items=await questions(share,set.id);total+=items.length;if(total>10000)throw fail('Link vượt 10.000 câu. Hãy chia sẻ từng bộ nhỏ hơn.',413);if(items.length||share.kind==='folder')batches.push({set,items});}
      if(!total)throw fail('Chưa có câu đầy đủ và đã xác nhận để lưu.',422);
      let folderId=destinationId;
      if(share.kind==='folder')folderId=Number((await db.prepare('INSERT INTO question_folders(owner_id,name) VALUES (?,?) RETURNING id').get(owner,share.name)).id);
      const setIds=[],questionIdsBySet={};
      for(const {set,items} of batches){
        const setId=Number((await db.prepare('INSERT INTO question_sets(owner_id,name,folder_id) VALUES (?,?,?) RETURNING id').get(owner,set.name,folderId)).id);setIds.push(setId);questionIdsBySet[set.id]=[];
        for(const item of items){
          const questionId=Number((await db.prepare("INSERT INTO questions(owner_id,set_id,prompt,source_text,answer_index,answer_status,answer_source) VALUES (?,?,?,?,?,'confirmed','shared_copy') RETURNING id").get(owner,setId,item.prompt,item.prompt,item.answerIndex)).id);
          questionIdsBySet[set.id].push(questionId);
          for(let i=0;i<4;i++)await db.prepare('INSERT INTO options(question_id,option_index,text) VALUES (?,?,?)').run(questionId,i,item.options[i]);
        }
      }
      const saved={setIds,folderId,count:total,questionIdsBySet};await db.prepare('UPDATE import_receipts SET result=? WHERE owner_id=? AND request_id=?').run(JSON.stringify(saved),owner,key);return saved;
    });res.json(result);
  });
  app.use(['/api/shares','/api/shared'],(error,_req,res,next)=>{if(error.status)return res.status(error.status).json({error:error.message});next(error);});
};
