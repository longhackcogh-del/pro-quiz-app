let receivedShareToken=null,receivedShareAccount;
async function openReceivedShare(){
  if(!receivedShareToken){
    receivedShareToken=location.pathname.match(/^\/share\/([A-Za-z0-9_-]{43})$/)?.[1]||null;
    if(!receivedShareToken)try{const pending=sessionStorage.getItem('quiz-share-return');receivedShareToken=pending?.match(/^(?:\/share\/)?([A-Za-z0-9_-]{43})$/)?.[1]||null;sessionStorage.removeItem('quiz-share-return');}catch{}
  }
  if(!receivedShareToken||receivedShareAccount===(authState.user?.id??'guest'))return;
  receivedShareAccount=authState.user?.id??'guest';
  const account=receivedShareAccount,epoch=accountEpoch,token=receivedShareToken;
  let dialog=document.getElementById('receive-share-dialog');
  if(!dialog){dialog=document.createElement('dialog');dialog.id='receive-share-dialog';dialog.setAttribute('aria-labelledby','receive-heading');dialog.innerHTML='<form id="receive-form"><div class="share-top"><p class="share-eyebrow">BẠN NHẬN ĐƯỢC MỘT CHIA SẺ</p><h2 id="receive-heading">Nhận bộ câu hỏi</h2><h3 id="receive-name"></h3><p id="receive-summary"></p></div><div class="share-body"><div class="share-contents" id="receive-sets"></div><div id="receive-destination"><label for="receive-folder">Lưu bộ vào thư mục</label><select id="receive-folder"><option value="new">＋ Tạo thư mục mới</option></select><label id="receive-name-field" for="receive-folder-name">Tên thư mục mới<input id="receive-folder-name" maxlength="100" placeholder="Ví dụ: Tiếng Anh học kỳ 1"></label></div><p class="share-receive-note" id="receive-note"></p><p id="receive-status" role="status">Đang kiểm tra link…</p><div class="receive-actions"><button type="button" class="btn" id="receive-cancel">Để sau</button><button type="button" class="btn primary" id="receive-login" hidden>Đăng nhập Google</button><button type="submit" class="btn primary" id="receive-confirm" disabled>Xác nhận nạp</button></div></div></form>';document.body.append(dialog);}
  const live=()=>account===receivedShareAccount&&epoch===accountEpoch&&dialog.open;
  $('#receive-cancel').onclick=()=>{dialog.close();history.replaceState(null,'','/');};
  $('#receive-form').onsubmit=event=>event.preventDefault();
  $('#receive-confirm').disabled=true;$('#receive-status').textContent='Đang kiểm tra link…';$('#receive-name').textContent='';$('#receive-sets').replaceChildren();$('#receive-folder-name').value='';
  $('#receive-destination').hidden=true;$('#receive-confirm').hidden=!authState.user;$('#receive-login').hidden=Boolean(authState.user);
  if(!dialog.open)dialog.showModal();
  $('#receive-login').onclick=()=>{if(!authState.configured){$('#receive-status').textContent='Đăng nhập Google chưa được cấu hình.';return;}try{sessionStorage.setItem('quiz-share-return',token);}catch{}location.href=authState.loginUrl;};
  try{
    const response=await fetch('/api/shared/'+token+'?summary=1',{cache:'no-store'}),share=await response.json();if(!live())return;
    if(!response.ok)throw Error(share.error||'Không mở được link chia sẻ.');
    $('#receive-heading').textContent=share.kind==='folder'?'Nhận thư mục được chia sẻ':'Nhận bộ câu hỏi được chia sẻ';
    $('#receive-name').textContent=share.name;$('#receive-summary').textContent=`${share.sets.length} bộ · ${share.questionCount} câu đã xác nhận`;
    $('#receive-sets').hidden=share.kind==='set';
    for(const set of share.sets){const chip=document.createElement('span');chip.className='share-chip';chip.textContent=`${set.name} · ${set.questionCount} câu`;$('#receive-sets').append(chip);}
    $('#receive-note').textContent=share.kind==='folder'?'Web sẽ tạo thư mục cùng tên và giữ các bộ bên trong. Bạn không cần tạo thư mục trước.':'Chọn thư mục có sẵn hoặc tạo thư mục mới. Bộ nhận được là bản sao riêng của bạn.';
    if(authState.user&&share.kind==='set'){
      const folders=await api('/api/question-folders');if(!live())return;
      $('#receive-folder').replaceChildren(new Option('＋ Tạo thư mục mới','new'));
      for(const folder of folders)$('#receive-folder').append(new Option(folder.name,String(folder.id)));
      $('#receive-destination').hidden=false;
      const change=()=>{const create=$('#receive-folder').value==='new';$('#receive-name-field').hidden=!create;$('#receive-folder-name').required=create;};$('#receive-folder').onchange=change;change();
    }else{$('#receive-folder-name').required=false;}
    $('#receive-confirm').disabled=!share.questionCount;$('#receive-status').textContent=!share.questionCount?'Chưa có câu đủ điều kiện để nạp.':authState.user?'Chỉ nạp sau khi bạn xác nhận.':'Đăng nhập để lưu chia sẻ vào thư viện của bạn.';
    let saving=false;
    $('#receive-form').onsubmit=async event=>{
      event.preventDefault();if(saving||!live()||!authState.user||!share.questionCount)return;
      const body=share.kind==='folder'?{}:$('#receive-folder').value==='new'?{newFolderName:$('#receive-folder-name').value.trim()}:{folderId:Number($('#receive-folder').value)};
      if(share.kind==='set'&&body.newFolderName===''){ $('#receive-folder-name').focus();return; }
      saving=true;$('#receive-confirm').disabled=true;$('#receive-cancel').disabled=true;$('#receive-status').textContent='Đang nạp vào thư viện…';
      try{
        const saved=await api('/api/shared/'+token+'/copy',post(body));if(!live())return;
        dialog.close();receivedShareToken=null;history.replaceState(null,'','/');await openViewQuestions();
        openQuestionFolder(saved.folderId??null);if(share.kind==='set')openLibrarySet(saved.setIds[0]);await refreshHeader();toast(saved.alreadyCopied?(share.kind==='set'?'Đã đặt bộ đã nhận vào thư mục bạn chọn, không nạp trùng câu hỏi.':'Đã mở thư mục bạn nhận trước đó.'):`Đã nạp ${saved.count} câu vào thư viện của bạn.`);
      }catch(error){if(live())$('#receive-status').textContent=error.message;}
      finally{saving=false;$('#receive-confirm').disabled=false;$('#receive-cancel').disabled=false;}
    };
  }catch(error){if(live())$('#receive-status').textContent=error.message;}
}
