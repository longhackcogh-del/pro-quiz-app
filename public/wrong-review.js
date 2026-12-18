let wrongHistory=[],wrongFolder='all',wrongSet='all',wrongReviewBusy=false,wrongReviewScope=null;
const wrongSetKey=question=>question.setId==null?'none':String(question.setId);
function wrongScopeSets(){
  if(wrongSet!=='all')return [wrongSet];
  const sets=questionSets.filter(set=>wrongFolder==='all'||(wrongFolder==='loose'?set.folderId==null:String(set.folderId)===wrongFolder)).map(set=>String(set.id));
  if(wrongFolder==='all'||wrongFolder==='loose')sets.push('none');return sets;
}
function filteredWrongHistory(){const scope=new Set(wrongScopeSets());return wrongHistory.filter(question=>scope.has(wrongSetKey(question)));}
function wrongScopeFor(attempt){
  if(wrongReviewScope?.accountId===state.accountId&&wrongReviewScope.attemptId===attempt.id)return wrongReviewScope.sets;
  try{const saved=JSON.parse(sessionStorage.getItem(`quiz-review:${state.accountId}:${attempt.id}`));if(Array.isArray(saved)&&saved.every(id=>id==='none'||/^\d+$/.test(id)))return saved;}catch{}
  return [...new Set(attempt.questions.map(wrongSetKey))];
}
function rememberWrongScope(attempt,scope){wrongReviewScope={accountId:state.accountId,attemptId:attempt.id,sets:scope};try{sessionStorage.setItem(`quiz-review:${state.accountId}:${attempt.id}`,JSON.stringify(scope));}catch{}}
function renderWrongFilters(){
  const folder=$('#wrong-folder'),set=$('#wrong-set');
  folder.replaceChildren(new Option('Tất cả thư mục','all'),new Option('Ngoài thư mục','loose'));
  for(const item of questionFolders)folder.append(new Option(item.name,String(item.id)));
  if(![...folder.options].some(option=>option.value===wrongFolder))wrongFolder='all';folder.value=wrongFolder;
  set.replaceChildren(new Option('Tất cả bộ câu hỏi','all'));
  if(wrongFolder==='all'||wrongFolder==='loose')set.append(new Option('Câu chưa xếp bộ','none'));
  for(const item of questionSets.filter(item=>wrongFolder==='all'||(wrongFolder==='loose'?item.folderId==null:String(item.folderId)===wrongFolder)))set.append(new Option(item.name,String(item.id)));
  if(![...set.options].some(option=>option.value===wrongSet))wrongSet='all';set.value=wrongSet;
}
function renderWrongHistory(){
  const rows=filteredWrongHistory(),groups=new Map();
  for(const question of rows){const key=wrongSetKey(question);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(question);}
  const unique=new Set(rows.filter(question=>question.answerStatus==='confirmed').map(question=>question.id));
  $('#wrong-count').textContent=`${unique.size} câu cần ôn · ${rows.length} lần trả lời sai`;
  $('#wrong-start').disabled=!unique.size||wrongReviewBusy;
  $('#wrong-clear').disabled=!wrongHistory.length||wrongReviewBusy;
  $('#scroller-wrong-list').innerHTML=[...groups].map(([key,questions])=>{
    const set=questionSets.find(item=>String(item.id)===key),folder=questionFolders.find(item=>item.id===set?.folderId);let previous=null;
    const title=key==='none'?'Câu chưa xếp bộ':`${folder?folder.name+' / ':''}${set?.name||'Bộ không còn tồn tại'}`;
    return `<section class="wrong-group" data-wrong-set="${key}"><h2>${escapeHtml(title)}</h2>`+questions.map(question=>{
      const divider=question.attemptId!==previous?`<div class="turn-divider">LƯỢT LÀM BÀI THỨ ${question.attemptId}${question.attemptStatus==='in_progress'?' · ĐANG LÀM':''}</div>`:'';previous=question.attemptId;
      return `${divider}<article class="question-card data-row"><span class="tag warn">CẦN ÔN</span><p>${escapeHtml(question.prompt)}</p><div class="options">${question.options.map((option,index)=>`<div class="option ${index===question.answerIndex?'correct':''}">${letter(index)}. ${escapeHtml(option)}</div>`).join('')}</div><p class="small muted">Đáp án đúng: ${letter(question.answerIndex)} · Bạn chọn: ${letter(question.selectedIndex)} · ${formatQuizDate(question.wrongAt)}</p></article>`;
    }).join('')+'</section>';
  }).join('')||'<div class="empty">Chưa có câu sai trong thư mục/bộ đang chọn.</div>';
  renderFormulaContent($('#scroller-wrong-list'));
}
async function openScopedWrongHistory(){
  try{
    await loadQuestionSets();wrongHistory=await api('/api/wrong-answers');
    if(!$('#wrong-filters')){
      const panel=document.createElement('div');panel.id='wrong-filters';panel.className='panel wrong-filters';panel.innerHTML='<label for="wrong-folder">Thư mục<select id="wrong-folder"></select></label><label for="wrong-set">Bộ câu hỏi<select id="wrong-set"></select></label><p id="wrong-count" role="status"></p>';
      $('#scroller-wrong-list').before(panel);
      $('#wrong-folder').onchange=()=>{wrongFolder=$('#wrong-folder').value;wrongSet='all';renderWrongFilters();renderWrongHistory();};
      $('#wrong-set').onchange=()=>{wrongSet=$('#wrong-set').value;renderWrongHistory();};
    }
    renderWrongFilters();renderWrongHistory();setView('v-wrong');
  }catch(error){showError(error);}
}
async function startScopedWrongReview(){
  if(wrongReviewBusy)return;wrongReviewBusy=true;
  try{
    await loadQuestionSets();wrongHistory=await api('/api/wrong-answers');
    const scope=wrongScopeSets(),ids=[...new Set(filteredWrongHistory().filter(question=>question.answerStatus==='confirmed'&&Number.isInteger(question.answerIndex)).map(question=>question.id))];
    if(!ids.length)throw Error('Phạm vi đang chọn chưa có câu sai đủ điều kiện để ôn.');
    const attempt=await api('/api/attempts',post({questionIds:ids}));rememberWrongScope(attempt,scope);state.attempt=attempt;state.busy=false;await showQuiz();
  }catch(error){showError(error);}finally{wrongReviewBusy=false;if($('#wrong-start'))$('#wrong-start').disabled=!filteredWrongHistory().length;}
}
async function clearAllWrongHistory(){
  if(wrongReviewBusy||!wrongHistory.length)return;
  const epoch=accountEpoch;
  if(!await appConfirm('Xóa toàn bộ lịch sử câu sai trong tất cả thư mục và bộ của tài khoản này? Bộ đề, câu hỏi, điểm và bài làm được giữ nguyên. Các lỗi mới sau lần reset vẫn được ghi nhận.',{title:'Reset lịch sử câu sai?',accept:'Xóa toàn bộ lịch sử',danger:true})||epoch!==accountEpoch)return;
  wrongReviewBusy=true;$('#wrong-clear').disabled=true;$('#wrong-start').disabled=true;
  try{await api('/api/wrong-answers',{...post({confirm:true}),method:'DELETE'});if(epoch!==accountEpoch)return;wrongHistory=await api('/api/wrong-answers');renderWrongHistory();await refreshHeader();toast('Đã reset lịch sử câu sai của bạn.');}
  catch(error){showError(error);}finally{wrongReviewBusy=false;if(epoch===accountEpoch)renderWrongHistory();}
}
function updateWrongResultActions(){
  const wrong=state.attempt.questions.filter(question=>question.selectedIndex!==question.answerIndex);
  $('#btn-retest-incorrect-only').style.display='inline-flex';$('#btn-retest-incorrect-only').disabled=!wrong.length;
  $('#btn-retest-incorrect-only').textContent=wrong.length?`Ôn lại ${wrong.length} câu vẫn sai`:'Đã trả lời đúng tất cả';
}
async function redoAllScopedQuestions(repeatCurrent=false){
  if(wrongReviewBusy||!state.attempt)return;wrongReviewBusy=true;$('#btn-retest-all').disabled=true;
  try{
    const scope=wrongScopeFor(state.attempt),keys=new Set(scope),currentIds=new Set(state.attempt.questions.map(question=>question.id)),questions=await api('/api/questions');
    const ids=questions.filter(question=>(repeatCurrent?currentIds.has(question.id):keys.has(wrongSetKey(question)))&&question.answerStatus==='confirmed').map(question=>question.id);
    if(!ids.length)throw Error('Bộ/thư mục này không còn câu đã xác nhận để luyện.');
    const attempt=await api('/api/attempts',post({questionIds:ids}));rememberWrongScope(attempt,scope);state.attempt=attempt;state.busy=false;await showQuiz();
  }catch(error){showError(error);}finally{wrongReviewBusy=false;$('#btn-retest-all').disabled=false;}
}
function exportScopedWrongHistory(){
  const rows=filteredWrongHistory(),text=rows.map((question,index)=>`Lượt ${question.attemptId} · Câu ${index+1}: ${question.prompt}\n${question.options.map((option,i)=>letter(i)+'. '+option).join('\n')}\nBạn chọn: ${letter(question.selectedIndex)} · Đáp án đúng: ${letter(question.answerIndex)}`).join('\n\n');
  const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='pro-quiz-wrong-history.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function resetWrongReview(){wrongHistory=[];wrongFolder='all';wrongSet='all';wrongReviewBusy=false;wrongReviewScope=null;for(const id of ['wrong-folder','wrong-set'])$('#'+id)?.replaceChildren();if($('#wrong-count'))$('#wrong-count').textContent='';}
