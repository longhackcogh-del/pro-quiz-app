const path=require('node:path');
const {createImportTasks}=require('./import-tasks');
const messages={TASK_NOT_FOUND:'Tác vụ không còn tồn tại hoặc đã hết hạn. Máy chủ có thể đã khởi động lại; hãy tải tài liệu lên lại.',TASK_COUNT_LIMIT:'Bạn còn bản kiểm tra chưa xóa hoặc hệ thống đang bận. Hãy hoàn tất/xóa bản cũ rồi thử lại.',TASK_MEMORY_LIMIT:'Tài liệu quá lớn để giữ trong phiên xử lý. Hãy chia nhỏ tài liệu.',TASK_ALREADY_RUNNING:'Tác vụ trước đang chạy. Hãy chờ hoặc hủy tác vụ đó.',TASK_CANNOT_RETRY:'Không có phần lỗi có thể xử lý lại. Bạn vẫn có thể kiểm tra kết quả hiện có.',TASK_RESULT_NOT_READY:'Kết quả chưa sẵn sàng. Hãy chờ tác vụ hoàn tất.'};
module.exports=function registerSmartImports(app,{upload,protectUpload,protectAI}){
  app.locals.quizAIImports=createImportTasks();
  const service=()=>app.locals.quizAIImports;
  const respond=(res,e)=>{if(!res.headersSent)res.status(e.status||500).json({error:messages[e.code]||'Không thể xử lý tài liệu lúc này. Hãy thử lại hoặc nhập đề thông thường.'});};
  const route=handler=>async(req,res)=>{try{await handler(req,res);}catch(e){respond(res,e);}};
  function receive(req,res){return new Promise((resolve,reject)=>{
    let done=false;const finish=e=>{if(done)return;done=true;clearTimeout(timer);req.off('aborted',aborted);e?reject(e):resolve();},aborted=()=>finish(Object.assign(Error(),{status:400}));
    const timer=setTimeout(()=>{finish(Object.assign(Error(),{status:408}));req.destroy();},60000);req.once('aborted',aborted);if(req.aborted)return aborted();upload.single('file')(req,res,finish);
  });}
  app.get('/api/imports/smart',route(async(req,res)=>res.json(service().list(req.user.id))));
  app.post('/api/imports/smart',protectAI(route(async(req,res)=>{
    let task;
    await protectUpload(async(req,res)=>{
      try{await receive(req,res);}catch(e){if(e.code==='LIMIT_FILE_SIZE')return res.status(413).json({error:'Tệp vượt giới hạn 10 MB.'});return res.status(e.status||400).json({error:'Tải tệp chưa thành công. Hãy chọn một tệp tối đa 10 MB.'});}
      if(!req.file)return res.status(400).json({error:'Hãy chọn file Word, PDF hoặc TXT.'});
      if(!['.txt','.docx','.pdf'].includes(path.extname(req.file.originalname).toLowerCase()))return res.status(415).json({error:'Chỉ hỗ trợ Word (.docx), PDF và TXT.'});
      task=service().start(req.user.id,req.file);req.file=undefined;res.status(202).json(service().describe(task));
      // Keep the existing upload/parser slot until the reader process has actually stopped.
      await task.readDone;
    })(req,res);
    // The response is already sent; the existing work guard counts the actual background work.
    if(task)await task.done;
  })));
  app.get('/api/imports/smart/:id',route(async(req,res)=>res.json(service().describe(service().get(req.user.id,req.params.id)))));
  app.get('/api/imports/smart/:id/result',route(async(req,res)=>res.json(service().result(req.user.id,req.params.id))));
  app.post('/api/imports/smart/:id/cancel',route(async(req,res)=>res.json(service().cancel(req.user.id,req.params.id))));
  app.post('/api/imports/smart/:id/retry',protectAI(route(async(req,res)=>{const task=service().retry(req.user.id,req.params.id,{questionIds:req.body?.questionIds});res.status(202).json(service().describe(task));await task.done;})));
  app.delete('/api/imports/smart/:id',route(async(req,res)=>{service().discard(req.user.id,req.params.id);res.status(204).end();}));
};
