let smartMode=false,smartTask=null,smartPollTimer=null,smartGeneration=0,smartReviewFilter='all',smartSavedIds=new Set(),smartRetryDraft=null,smartSaveRequest=null,smartPracticeIds=[];
const smartTerminal=task=>!['reading','processing','cancelling'].includes(task.status);
function smartMarkingMarkup(q){return (q.contextText?'<details><summary>Ngữ cảnh dùng chung</summary><pre>'+escapeHtml(q.contextText)+'</pre></details>':'')+(q.formatSuggestionIndices?.length?'<p class="preview-status">Đánh dấu trong tài liệu gợi ý: '+q.formatSuggestionIndices.map(letter).join(', ')+' — cần kiểm tra, chưa phải đáp án xác nhận.</p>':'');}
function retainedSmartMarkup(){return state.smartRetainedContent?.length?'<details><summary>Nội dung ngoài các câu hỏi được giữ lại ('+state.smartRetainedContent.length+' phần)</summary><pre>'+escapeHtml(state.smartRetainedContent.map(b=>b.text).join('\n'))+'</pre></details>':'';}
function smartResolutionMarkup(q){return smartValidIndex(q.sourcePatternIndex)?'<p class="preview-status">Đề xuất từ quy luật định dạng của tài liệu: '+letter(q.sourcePatternIndex)+' — chưa xác nhận.</p>':'';}
function syncSmartImportStep(){
  const step=importStep;
  $('#import-methods').hidden=step!==2;
  $('#smart-import-panel').hidden=step!==2||!smartMode;
  document.querySelectorAll('#v-paste > .import-workflow-choices,#v-paste > .grid').forEach(node=>node.hidden=step!==2||smartMode);
  document.querySelectorAll('[data-import-method]').forEach(button=>button.setAttribute('aria-pressed',String((button.dataset.importMethod==='smart')===smartMode)));
}
async function chooseImportMethod(smart){
  if(state.importBusy)return;
  const epoch=accountEpoch;
  if(smart!==smartMode&&state.pending.length&&!await appConfirm('Bản kiểm tra chưa lưu sẽ được đóng. Bạn muốn đổi cách nhập?',{title:'Đổi cách nhập tài liệu?',accept:'Đổi cách nhập'}))return;
  if(epoch!==accountEpoch)return;
  if(smart!==smartMode){state.pending=[];state.smartReview=false;$('#import-preview').hidden=true;}
  smartMode=smart;syncSmartImportStep();
  if(smart&&state.accountId&&!smartTask)await restoreSmartTask();
}
function rememberSmartTask(){try{if(smartTask)sessionStorage.setItem('quiz-smart-'+state.accountId,JSON.stringify({id:smartTask.id,instanceId:smartTask.instanceId,savedIds:[...smartSavedIds],saveRequest:smartSaveRequest,practiceIds:smartPracticeIds}));else sessionStorage.removeItem('quiz-smart-'+state.accountId);}catch{}}
function paintSmartTask(task){
  smartTask=task;rememberSmartTask();const progress=task.progress;
  $('#smart-file-name').textContent=task.fileName;
  const progressBar=$('#smart-progress');
  progressBar.set((progress?.percent??0)/100);
  $('#smart-count').textContent=progress?`${progress.processedQuestions}/${progress.totalQuestions} câu đã xử lý`:'Đang đọc tài liệu và nhận diện câu hỏi…';
  const labels={reading:'Đang đọc tài liệu',processing:'Đang xử lý câu hỏi',cancelling:'Đang hủy…',cancelled:'Đã hủy xử lý',completed:'Đã xử lý xong — hãy kiểm tra đáp án',partial:'Đã có kết quả, một phần cần xử lý lại',failed:'Chưa xử lý được tài liệu'};
  $('#smart-status').textContent=(task.status==='failed'&&task.hasResult?'\u0110\u00e3 \u0111\u1ecdc t\u00e0i li\u1ec7u, ph\u1ea7n AI ch\u01b0a ho\u00e0n t\u1ea5t':labels[task.status])||'Đang chuẩn bị';
  $('#smart-process-status').hidden=false;$('#smart-start').disabled=!smartTerminal(task);$('#smart-file').disabled=!smartTerminal(task);
  $('#smart-cancel').hidden=smartTerminal(task);$('#smart-cancel').disabled=task.status==='cancelling';
  $('#smart-open-review').hidden=!task.hasResult;$('#smart-retry').hidden=!task.canRetry;$('#smart-discard').hidden=!smartTerminal(task);
  if(task.error==='DOCUMENT_READING_FAILED'){$('#smart-status').textContent='Không đọc được nội dung tài liệu. Hãy kiểm tra định dạng hoặc thử file khác.';return;}
  if(task.error)$('#smart-status').textContent+=' · '+(task.error==='TASK_TIMEOUT'?'Đã hết thời gian xử lý.':task.error==='TASK_CANCELLED'?'Các kết quả đã có vẫn được giữ.':'Hãy thử lại bằng tài liệu nhỏ hơn hoặc dùng Nhập đề thông thường.');
}
async function pollSmartTask(generation=smartGeneration){
  if(!smartTask||generation!==smartGeneration)return;
  try{const task=await api('/api/imports/smart/'+smartTask.id);if(generation!==smartGeneration)return;paintSmartTask(task);
    if(!smartTerminal(task))smartPollTimer=setTimeout(()=>pollSmartTask(generation),1200);
    else if(task.hasResult&&!state.smartReview&&smartMode&&state.view==='v-paste')await openSmartReview();
  }catch(error){if(generation!==smartGeneration)return;if(error.status===404){smartTask=null;rememberSmartTask();$('#smart-status').textContent=error.message;$('#smart-start').disabled=false;$('#smart-file').disabled=false;$('#smart-cancel').hidden=true;$('#smart-open-review').hidden=true;$('#smart-retry').hidden=true;$('#smart-discard').hidden=true;}else{$('#smart-status').textContent='Chưa cập nhật được tiến độ. Đang thử kết nối lại…';smartPollTimer=setTimeout(()=>pollSmartTask(generation),3000);}}
}
async function restoreSmartTask(){
  const generation=smartGeneration;
  try{const data=await api('/api/imports/smart');if(generation!==smartGeneration)return;
    let saved;try{saved=JSON.parse(sessionStorage.getItem('quiz-smart-'+state.accountId));}catch{}
    const task=data.tasks.find(t=>t.id===saved?.id)||data.tasks.find(t=>!smartTerminal(t));
    if(task){smartSavedIds=new Set(task.id===saved?.id&&Array.isArray(saved.savedIds)?saved.savedIds:[]);smartSaveRequest=task.id===saved?.id?saved?.saveRequest??null:null;smartPracticeIds=task.id===saved?.id?saved?.practiceIds??[]:[];paintSmartTask(task);pollSmartTask(generation);}else if(saved){$('#smart-process-status').hidden=false;$('#smart-status').textContent='Phiên xử lý đã hết hạn hoặc máy chủ đã khởi động lại. Hãy tải tài liệu lên lại.';smartTask=null;rememberSmartTask();}
  }catch(error){showError(error);}
}
async function startSmartImport(){
  if(state.importBusy||smartTask&&!smartTerminal(smartTask))return;
  const epoch=accountEpoch;
  const file=$('#smart-file').files[0];if(!file)return showError(Error('Hãy chọn tài liệu Word, PDF hoặc TXT.'));
  try{importDestination();}catch(error){showImportStep(1);return showError(error);}
  if(file.size>10*1024*1024)return showError(Error('Tệp vượt giới hạn 10 MB.'));
  if(state.pending.length&&!await appConfirm('Bắt đầu tài liệu mới và đóng bản kiểm tra chưa lưu?',{title:'Xử lý tài liệu mới?',accept:'Bắt đầu'}))return;
  if(epoch!==accountEpoch)return;
  const generation=++smartGeneration;clearTimeout(smartPollTimer);$('#smart-start').disabled=true;
  try{const form=new FormData();form.append('file',file);const task=await api('/api/imports/smart',{method:'POST',body:form});if(generation!==smartGeneration)return;
    state.pending=[];state.smartReview=false;smartSavedIds.clear();smartSaveRequest=null;smartPracticeIds=[];smartRetryDraft=null;paintSmartTask(task);await pollSmartTask(generation);
  }catch(error){if(generation===smartGeneration){$('#smart-start').disabled=false;showError(error);}}
}
async function cancelSmartImport(){if(!smartTask)return;try{paintSmartTask(await api('/api/imports/smart/'+smartTask.id+'/cancel',post({})));}catch(error){showError(error);}}
async function retrySmartImport(){
  if(!smartTask||!smartTask.canRetry||state.importBusy)return;
  const epoch=accountEpoch;
  if(state.smartReview)state.pending=collectPreview();
  const questionIds=state.pending.filter(q=>!q.edited&&!q.manualAnswer&&!smartValidIndex(q.draftAnswerIndex)&&['api','response_structure','validator','undetermined','missing_context'].includes(q.failureReason)).map(q=>q.id);
  if(state.smartReview&&!questionIds.length)return toast('Các câu còn lại cần bạn bổ sung hoặc đối chiếu dữ kiện; không gọi lại AI cho câu đã có đáp án.');
  if(epoch!==accountEpoch)return;
  const generation=++smartGeneration;clearTimeout(smartPollTimer);
  try{const task=await api('/api/imports/smart/'+smartTask.id+'/retry',post(questionIds.length?{questionIds}:{}));if(generation!==smartGeneration)return;smartRetryDraft=state.pending;state.smartReview=false;showImportStep(2);paintSmartTask(task);await pollSmartTask(generation);}catch(error){showError(error);}
}
async function discardSmartImport(){
  if(!smartTask)return;
  const epoch=accountEpoch,id=smartTask.id;
  if(!await appConfirm('Xóa phiên tài liệu và bản kiểm tra chưa lưu? Câu đã lưu trong thư viện không bị ảnh hưởng.',{title:'Đóng phiên tài liệu?',accept:'Xóa phiên'}))return;
  if(epoch!==accountEpoch)return;
  try{await api('/api/imports/smart/'+id,{method:'DELETE'});if(epoch!==accountEpoch)return;resetSmartImport();rememberSmartTask();state.pending=[];$('#import-preview').hidden=true;showImportStep(2);}catch(error){showError(error);}
}
async function openSmartReview(){
  if(!smartTask?.hasResult)return;
  try{if(state.smartReview&&state.pending.length){showImportStep(3);return;}const generation=smartGeneration,data=await api('/api/imports/smart/'+smartTask.id+'/result');if(generation!==smartGeneration)return;
    const previous=new Map((smartRetryDraft||[]).map(q=>[q.id,q]));
    state.smartRetainedContent=data.retainedContent||[];state.smartReview=true;state.pending=data.questions.filter(q=>!smartSavedIds.has(q.id)).map(q=>{const old=previous.get(q.id);if(old&&(old.edited||old.manualAnswer||smartValidIndex(old.draftAnswerIndex)||old.confirmed))return old;const next=fillSmartAnswer(q);if(old?.selectionTouched){next.selectedForConfirmation=old.selectedForConfirmation;next.selectionTouched=true;}return next;});smartRetryDraft=null;state.importInvalid=[];smartReviewFilter='all';state.smartDocumentNotice=data.unmatchedCount?`${data.unmatchedCount} đáp án chưa ghép được với số câu. Hãy đối chiếu tài liệu gốc.`:data.documentWarnings?.length?'Một số định dạng hoặc nội dung có thể chưa trích xuất đầy đủ. Hãy đối chiếu tài liệu gốc.':'';
    renderImportPreview({questions:state.pending,invalid:[]});
  }catch(error){showError(error);}
}
function smartComplete(q){return Boolean(q.prompt?.trim()&&q.options?.length===4&&q.options.every(o=>typeof o==='string'&&o.trim()));}
const smartValidIndex=index=>Number.isInteger(index)&&index>=0&&index<4;
function smartCanConfirm(q){return smartComplete(q)&&smartValidIndex(q.draftAnswerIndex??q.answerIndex)&&!q.missingData&&(!['missing_context','missing_data'].includes(q.failureReason)||q.edited)&&q.contentKind!=='open_or_unsupported'&&(!q.conflict||q.conflictResolved);}
function smartReady(q){return q.confirmed===true&&smartCanConfirm(q)&&smartValidIndex(q.answerIndex);}
function fillSmartAnswer(q){
  const result={...q,confirmed:false,answerIndex:null,selectedForConfirmation:false};
  if(!q.edited&&!q.manualAnswer&&!q.conflict&&smartComplete(q)&&!q.missingData){
    const index=smartValidIndex(q.resolvedSuggestionIndex)?q.resolvedSuggestionIndex:smartValidIndex(q.sourceAnswerIndex)?q.sourceAnswerIndex:q.aiSuggestionIndex;
    if(smartValidIndex(index)){result.draftAnswerIndex=index;result.selectedForConfirmation=true;}
  }
  return result;
}
function collectSmartPreview(){
  const updates=new Map();
  document.querySelectorAll('#import-preview [data-preview-index]').forEach(row=>{
    const index=Number(row.dataset.previewIndex),old=state.pending[index],answer=row.querySelector('[data-answer]').value;
    const q={...old,prompt:row.querySelector('[data-prompt]').value.trim(),options:[...row.querySelectorAll('[data-option]')].map(input=>input.value.trim()),draftAnswerIndex:answer===''?null:Number(answer),selectedForConfirmation:row.querySelector('[data-confirm]').checked};
    q.missingData=Boolean(q.blockedData||!smartComplete(q));
    q.confirmed=old.confirmed===true&&smartCanConfirm(q)&&old.answerIndex===q.draftAnswerIndex;
    q.answerIndex=q.confirmed?q.draftAnswerIndex:null;q.answerStatus=q.confirmed?'confirmed':'unconfirmed';
    updates.set(index,q);
  });
  return state.pending.map((q,index)=>updates.get(index)||q);
}
function smartFailureMarkup(q){
  const labels={missing_context:'Thiếu ngữ cảnh đọc hiểu hoặc dữ liệu liên quan',missing_data:'Thiếu dữ kiện hoặc phương án',api:'Lỗi kết nối/API — có thể xử lý lại phần lỗi',validator:'Đề xuất chưa qua kiểm tra an toàn nội dung/đáp án',response_structure:'Phản hồi AI sai JSON hoặc cấu trúc',undetermined:'AI chưa xác định được đáp án',conflict:'Bằng chứng đáp án mâu thuẫn — cần đối chiếu'};
  return q.failureReason?'<p class="preview-status">'+escapeHtml(labels[q.failureReason]||'Cần kiểm tra thêm')+'</p>':'';
}
function smartAISuggestionMarkup(q){return q.aiSuggestionReason||smartValidIndex(q.aiSuggestionIndex)?`<div class="ai-suggestion"><strong>${smartValidIndex(q.aiSuggestionIndex)?'AI đề xuất '+letter(q.aiSuggestionIndex)+' — chưa xác nhận':'AI chưa xác định được đáp án'}</strong><p>${escapeHtml(q.aiSuggestionReason)}</p></div>`:'';}
function smartReviewActions(){return '<div class="preview-actions"><button class="btn" onclick="discardSmartImport()">Đóng phiên tài liệu</button><button class="btn" onclick="analyzePreviewAnswers().catch(showError)">AI đề xuất đáp án</button><button class="btn primary" id="smart-confirm-all" onclick="confirmAllSmartAnswers()">Xác nhận tất cả</button><button class="btn primary" id="smart-save" onclick="saveImportPreview().catch(showError)">Lưu bộ câu hỏi</button><button class="btn primary" onclick="saveImportPreview(true).catch(showError)">Lưu và luyện ngay</button></div>';}
function smartConfirmMarkup(q,index){return `<label class="confirm-answer"><input type="checkbox" data-confirm ${q.selectedForConfirmation?'checked':''}> Chọn xác nhận đáp án này</label><button class="btn" onclick="confirmSmartQuestion(${index})">Xác nhận riêng câu này</button>`;}
function smartSourceEligible(q){return q.selectedForConfirmation&&q.sourceEligible&&!q.edited&&!q.conflict&&smartComplete(q)&&Number.isInteger(q.sourceAnswerIndex);}
function renderSmartImportReview(data,page=1){
  state.pending=data.questions;const all=state.pending,filtered=all.map((question,index)=>({question,index})).filter(({question:q})=>smartReviewFilter==='all'||smartReviewFilter==='incomplete'&&(!smartComplete(q)||q.missingData)||smartReviewFilter==='conflict'&&q.conflict||smartReviewFilter==='review'&&!q.confirmed);
  const pages=Math.max(1,Math.ceil(filtered.length/25));importPreviewPage=Math.min(Math.max(1,page),pages);
  const preview=$('#import-preview');preview.hidden=false;
  const pagination=`<div class="preview-pagination"><button class="btn" ${importPreviewPage===1?'disabled':''} onclick="changeImportPreviewPage(${importPreviewPage-1})">Trang trước</button><span>Trang ${importPreviewPage}/${pages} · 25 câu/trang</span><button class="btn" ${importPreviewPage===pages?'disabled':''} onclick="changeImportPreviewPage(${importPreviewPage+1})">Trang sau</button></div>`;
  preview.innerHTML=`<h2>3. Kiểm tra và lưu · ${all.length} câu</h2><p id="import-message" role="status">${escapeHtml(state.smartDocumentNotice||'Đáp án chưa được xác nhận tự động. Kiểm tra nội dung trước khi lưu.')}</p>${retainedSmartMarkup()}<div class="import-review-tools"><button class="btn" onclick="showImportStep(1)">Đổi nơi lưu</button><button class="btn" onclick="showImportStep(2)">← Tài liệu & tiến độ</button><label>Lọc câu hỏi<select class="field" id="smart-review-filter" onchange="filterSmartReview(this.value)">${[['all','Tất cả'],['review','Chưa xác nhận'],['incomplete','Thiếu dữ kiện'],['conflict','Có mâu thuẫn']].map(([value,label])=>`<option value="${value}" ${smartReviewFilter===value?'selected':''}>${label}</option>`).join('')}</select></label><button class="btn" id="smart-confirm-sources" onclick="confirmSmartSources()">Xác nhận câu có đáp án nguồn rõ ràng</button>${smartTask?.canRetry?'<button class="btn" onclick="retrySmartImport()">Xử lý lại phần lỗi</button>':''}</div><button class="btn primary" onclick="confirmAllSmartAnswers()">${escapeHtml(document.documentElement.lang==='en'?'Confirm all':'Xác nhận tất cả')}</button><p id="smart-save-summary" role="status"></p>${pagination}${filtered.slice((importPreviewPage-1)*25,importPreviewPage*25).map(({question:q,index})=>`<div class="preview-question" data-preview-index="${index}" data-draft-id="${escapeHtml(q.id)}"><h4>Câu ${index+1}</h4><label>Nội dung câu hỏi<textarea data-prompt rows="2">${escapeHtml(q.prompt)}</textarea></label><div class="preview-options">${q.options.map((o,i)=>`<label>${letter(i)}<input data-option="${i}" value="${escapeHtml(o)}"></label>`).join('')}</div><div data-suggestion><p class="preview-status">Đáp án trong tài liệu: ${q.sourceAnswerIndex==null?'Chưa xác định rõ':letter(q.sourceAnswerIndex)}</p>${smartMarkingMarkup(q)}${smartResolutionMarkup(q)}${smartFailureMarkup(q)}${q.evidence?.length?`<details><summary>Bằng chứng trong tài liệu</summary><ul>${q.evidence.slice(0,20).map(e=>`<li>${letter(e.index)} · ${escapeHtml(e.strength==='explicit'?'Ghi rõ trong tài liệu':'Dấu/định dạng gợi ý')} · ${escapeHtml(e.rawText)}</li>`).join('')}</ul></details>`:''}${smartAISuggestionMarkup(q)}${q.conflict?'<p class="preview-error">Có bằng chứng mâu thuẫn. Hãy chọn đáp án sau khi đối chiếu tài liệu.</p>':''}${q.warning?`<p class="preview-status">${escapeHtml(q.warning)}</p>`:''}</div><label>Đáp án để xác nhận<select data-answer><option value="">Chưa chọn đáp án</option>${q.options.map((_,i)=>`<option value="${i}" ${i===(q.answerIndex??q.draftAnswerIndex)?'selected':''}>${letter(i)}</option>`).join('')}</select></label>${smartConfirmMarkup(q,index)}<p data-confirm-status class="preview-status">${q.confirmed?'Đã xác nhận':'Chưa xác nhận — chưa lưu vào thư viện'}</p><details><summary>Nội dung đề gốc</summary><pre>${escapeHtml(q.sourceText)}</pre></details></div>`).join('')}${!filtered.length?'<p>Không có câu phù hợp bộ lọc.</p>':''}${pagination}${smartReviewActions()}`;
  preview.querySelectorAll('.preview-question').forEach(row=>{
    updateFormulaPreview(row);const q=state.pending[Number(row.dataset.previewIndex)],confirm=row.querySelector('[data-confirm]');
    const update=()=>{row.querySelector('[data-confirm-status]').textContent=q.confirmed?'Đã xác nhận':confirm.checked?'Đã chọn — chưa xác nhận':'Chưa xác nhận — chưa lưu vào thư viện';updateSmartSaveSummary();};
    row.querySelectorAll('[data-prompt],[data-option]').forEach(input=>input.addEventListener('input',()=>{confirm.checked=false;q.confirmed=false;q.answerIndex=null;q.edited=true;q.sourceEligible=false;updateFormulaPreview(row);update();}));
    row.querySelector('[data-answer]').addEventListener('change',()=>{q.confirmed=false;q.answerIndex=null;q.manualAnswer=true;q.sourceEligible=false;q.conflictResolved=true;confirm.checked=row.querySelector('[data-answer]').value!=='';update();});confirm.addEventListener('change',()=>{q.selectionTouched=true;if(!confirm.checked){q.confirmed=false;q.answerIndex=null;}update();});
  });showImportStep(3);updateSmartSaveSummary();
}
function updateSmartSaveSummary(){const questions=collectPreview();const ready=questions.filter(smartReady).length,selected=questions.filter(q=>q.selectedForConfirmation&&!q.confirmed&&smartCanConfirm(q)).length;$('#smart-save-summary').textContent=`${selected} câu được chọn, chờ xác nhận · ${ready} câu đã xác nhận, đủ điều kiện lưu · ${questions.length-ready} câu chưa hoàn tất sẽ được giữ lại.`;}
function filterSmartReview(value){try{state.pending=collectPreview();smartReviewFilter=value;renderImportPreview({questions:state.pending});}catch(error){showError(error);}}
async function confirmSmartSources(){
  const epoch=accountEpoch;
  state.pending=collectPreview();const candidates=state.pending.filter(smartSourceEligible);if(!candidates.length)return toast('Chưa có câu đủ điều kiện xác nhận hàng loạt.');
  if(!await appConfirm(`Bạn đã kiểm tra và muốn xác nhận ${candidates.length} câu đầy đủ có đáp án nguồn rõ ràng? Không xác nhận đáp án AI hoặc câu mâu thuẫn.`,{title:'Xác nhận đáp án nguồn?',accept:'Xác nhận các câu nguồn'}))return;
  if(epoch!==accountEpoch)return;
  candidates.forEach(q=>{q.answerIndex=q.sourceAnswerIndex;q.draftAnswerIndex=q.sourceAnswerIndex;q.confirmed=true;q.selectedForConfirmation=true;q.answerStatus='confirmed';q.answerSource='user';});renderImportPreview({questions:state.pending},importPreviewPage);
}
async function confirmAllSmartAnswers(){
  if(state.importBusy)return;
  const epoch=accountEpoch;state.pending=collectPreview();
  const candidates=state.pending.filter(q=>q.selectedForConfirmation&&!q.confirmed&&smartCanConfirm(q));
  if(!candidates.length)return toast('Chưa có câu đầy đủ và đáp án hợp lệ được chọn để xác nhận.');
  if(!await appConfirm(`Xác nhận ${candidates.length} câu đã chọn trên tất cả các trang? Gồm đáp án nguồn, đề xuất AI hoặc đáp án bạn chọn.\n\n${smartSkippedSummary(state.pending)}`,{title:'Xác nhận tất cả đáp án đã chọn?',accept:`Xác nhận ${candidates.length} câu`}))return;
  if(epoch!==accountEpoch)return;
  candidates.forEach(q=>{q.confirmed=true;q.answerIndex=q.draftAnswerIndex??q.answerIndex;q.answerStatus='confirmed';q.answerSource='user';});renderImportPreview({questions:state.pending},importPreviewPage);
}
function smartSkippedSummary(questions){
  const skipped=questions.map((q,i)=>({q,number:i+1})).filter(({q})=>!smartCanConfirm(q));
  const unselected=questions.filter(q=>smartCanConfirm(q)&&!q.confirmed&&!q.selectedForConfirmation).length;
  const details=skipped.map(({q,number})=>{
    const reason=q.readerWarnings?.includes('IMAGE_NOT_EXTRACTED')?'Có hình ảnh chưa đọc được':q.readerWarnings?.includes('WORD_EQUATION_NOT_EXTRACTED')?'Công thức Word chưa đọc được':q.blockedData?'Thiếu dữ kiện':!smartComplete(q)?'Thiếu nội dung hoặc phương án':q.conflict&&!q.conflictResolved?'Đáp án mâu thuẫn':!smartValidIndex(q.draftAnswerIndex??q.answerIndex)?'Chưa có đáp án hợp lệ':'Cần kiểm tra dữ kiện';
    return `Câu ${number}: ${reason}`;
  });
  return `${skipped.length} câu chưa đủ điều kiện sẽ được bỏ qua trong lần nạp này, giữ lại để sửa sau.${details.length?'\n'+details.join('\n'):''}${unselected?'\n'+unselected+' câu bạn bỏ chọn cũng chưa được nạp.':''}`;
}
function confirmSmartQuestion(index){
  if(state.importBusy)return;state.pending=collectPreview();const q=state.pending[index];
  if(!q||!smartCanConfirm(q))return toast('Cần đủ dữ kiện, bốn phương án và đáp án hợp lệ trước khi xác nhận.');
  q.confirmed=true;q.selectedForConfirmation=true;q.answerIndex=q.draftAnswerIndex;q.answerStatus='confirmed';q.answerSource='user';renderImportPreview({questions:state.pending},importPreviewPage);
}
async function suggestSmartAnswers(){
  if(state.importBusy||!state.pending.length)return;
  state.pending=collectPreview();state.pending=state.pending.map(q=>q.edited||q.manualAnswer||q.selectionTouched||smartValidIndex(q.draftAnswerIndex)?q:fillSmartAnswer(q));
  renderImportPreview({questions:state.pending},importPreviewPage);
  if(smartTask?.canRetry)return retrySmartImport();
  toast('Đã điền các đáp án hợp lệ trên tất cả các trang. Câu chưa giải được vẫn được giữ để kiểm tra.');
}
async function saveSmartImport(start=false){
  if(state.importBusy)return;state.pending=collectPreview();
  const candidates=state.pending.filter(q=>!q.confirmed&&q.selectedForConfirmation&&smartCanConfirm(q));
  let questions=state.pending.filter(smartReady);
  if(!questions.length&&!candidates.length&&!smartSaveRequest){if(start&&smartPracticeIds.length){state.attempt=await api('/api/attempts',post({questionIds:smartPracticeIds}));await showQuiz();return;}throw Error('Chưa có câu được chọn đủ nội dung, bốn phương án và đáp án hợp lệ để nạp. Hãy kiểm tra các câu lỗi hoặc yêu cầu AI đề xuất đáp án.');}
  const epoch=accountEpoch;
  let destination;try{destination=importDestination();}catch(error){showImportStep(1);throw error;}
  if(!await appConfirm(smartSaveRequest?'Kiểm tra lại lần lưu trước chưa nhận được phản hồi. Hệ thống giữ nguyên nội dung và nơi lưu của lần đó để tránh lưu trùng.':`Bạn đồng ý xác nhận đáp án và nạp ${questions.length+candidates.length} câu đủ điều kiện vào nơi đã chọn${start?', sau đó bắt đầu luyện tập':''}? Áp dụng trên tất cả các trang.\n\n${smartSkippedSummary(state.pending)}\n\nChỉ nạp các câu hợp lệ; không xóa các câu chưa hoàn tất.`,{title:'Xác nhận nạp câu hỏi và bỏ qua câu lỗi?',accept:smartSaveRequest?'Kiểm tra lần lưu trước':`Xác nhận nạp ${questions.length+candidates.length} câu`}))return;
  if(epoch!==accountEpoch||state.importBusy)return;
  if(!smartSaveRequest){
    candidates.forEach(q=>{q.confirmed=true;q.answerIndex=q.draftAnswerIndex??q.answerIndex;q.answerStatus='confirmed';q.answerSource='user';});
    questions=state.pending.filter(smartReady);
  }
  setImportBusy(true);
  try{
    if(!smartSaveRequest)smartSaveRequest={...destination,questions,requestId:crypto.randomUUID()};
    rememberSmartTask();const request=smartSaveRequest;
    const result=await api('/api/questions/import',post(request));if(epoch!==accountEpoch)return;
    destination={setId:request.setId,newSet:request.newSet};const saved=new Set(request.questions.map(q=>q.id));saved.forEach(id=>smartSavedIds.add(id));smartSaveRequest=null;state.pending=state.pending.filter(q=>!saved.has(q.id));smartPracticeIds=result.imported.filter(q=>q.answerStatus==='confirmed').map(q=>q.id);rememberSmartTask();
    if(destination.newSet){state.importSetId=result.setId;await loadQuestionSets();$('#import-mode').value='existing';$('#import-set-target').value=String(result.setId);changeImportMode();}
    else await loadQuestionSets();await refreshHeader();renderImportPreview({questions:state.pending});toast(`Đã lưu ${result.imported.length} câu. ${state.pending.length} câu chưa lưu vẫn ở bản kiểm tra.`);
    if(start&&smartPracticeIds.length){state.attempt=await api('/api/attempts',post({questionIds:smartPracticeIds}));if(epoch===accountEpoch)await showQuiz();}
  }catch(error){if(epoch===accountEpoch&&$('#smart-save-summary'))$('#smart-save-summary').textContent=smartSaveRequest?'Chưa nhận được xác nhận lưu. Nhấn Lưu để kiểm tra lại cùng lần lưu, không tạo bản trùng.':'Câu hỏi đã lưu; nếu chưa mở được luyện tập, hãy nhấn Lưu và luyện ngay để thử mở lại.';throw error;
  }finally{setImportBusy(false);}
}
function resetSmartImport(){smartGeneration++;clearTimeout(smartPollTimer);smartPollTimer=null;smartTask=null;smartSavedIds.clear();smartRetryDraft=null;smartSaveRequest=null;smartPracticeIds=[];state.smartReview=false;state.smartRetainedContent=[];state.smartDocumentNotice='';smartReviewFilter='all';$('#smart-file-name').textContent='';$('#smart-status').textContent='';$('#smart-count').textContent='';$('#smart-progress').reset();$('#smart-process-status').hidden=true;$('#smart-start').disabled=false;$('#smart-file').disabled=false;$('#smart-file').value='';}
