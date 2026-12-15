function syncLibraryShareButtons(){
  for(const card of document.querySelectorAll('#folder-library [data-folder-id]')){
    const button=document.createElement('button');button.className='btn';button.type='button';button.textContent='Chia sẻ thư mục';button.onclick=event=>{event.stopPropagation();openLibraryShare('folder',Number(card.dataset.folderId));};card.querySelector('.library-card-actions').append(button);
  }
  for(const card of document.querySelectorAll('#folder-library [data-set-id]')){
    const button=document.createElement('button');button.className='btn';button.textContent='Chia sẻ';button.onclick=()=>openLibraryShare('set',Number(card.dataset.setId));card.querySelector('.library-card-actions').append(button);
  }
  let button=document.getElementById('folder-share');
  if(!button){button=document.createElement('button');button.id='folder-share';button.className='btn';button.textContent='Chia sẻ thư mục';button.onclick=()=>openLibraryShare('folder',bankFolder);document.querySelector('.library-tools').append(button);}
  button.hidden=bankFolder===null;
}
let shareDialogVersion=0;
async function openLibraryShare(kind,id){
  const epoch=accountEpoch,item=(kind==='set'?questionSets:questionFolders).find(item=>item.id===id);if(!item)return;
  let dialog=document.getElementById('share-dialog');
  if(dialog?.open)return;
  const version=++shareDialogVersion;
  const linkIcon='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m10 13 4-4m-6 6-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 2 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 1)"/></svg>';
  const copyIcon='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="8" y="8" width="12" height="12" rx="3"/><path d="M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/></svg>';
  if(!dialog){dialog=document.createElement('dialog');dialog.id='share-dialog';dialog.setAttribute('aria-labelledby','share-heading');dialog.setAttribute('aria-describedby','share-description');dialog.innerHTML=`<div class="share-top"><button type="button" id="share-close" aria-label="Đóng chia sẻ">×</button><div class="share-topline"><span class="share-emblem">${linkIcon}</span><div><p class="share-eyebrow">HỌC CÙNG NHAU</p><h2 id="share-heading">Chia sẻ bằng link</h2></div></div><h3 id="share-title"></h3><p id="share-description"></p></div><div class="share-body"><div class="share-contents" id="share-contents"></div><label class="share-link-label" for="share-url">Link dành cho người nhận</label><div class="share-link-box">${linkIcon}<input id="share-url" readonly placeholder="Đang chuẩn bị link…" spellcheck="false"></div><div class="share-feedback"><span class="share-indicator" aria-hidden="true"></span><span id="share-status" role="status"></span></div><p class="share-local" id="share-local" hidden>Link localhost chỉ mở trên máy này. Tạo link trên web chính thức để gửi cho bạn bè.</p><button type="button" class="btn primary" id="share-copy">${copyIcon}<span>Sao chép link</span></button><div class="share-secondary"><button type="button" id="share-enable">Tạo lại link</button><button type="button" id="share-disable">Tắt chia sẻ</button></div><details class="share-details"><summary>Người nhận có thể làm gì?</summary><p>Xem câu đã xác nhận và lưu bản sao vào thư viện riêng, không sửa được bản gốc. Bộ mới thêm vào thư mục không tự được chia sẻ. Tạo lại link sẽ vô hiệu hóa link cũ; tắt link không xóa bản sao đã lưu.</p></details></div>`;document.body.append(dialog);}
  const children=kind==='set'?[item]:questionSets.filter(set=>set.folderId===id);
  $('#share-title').textContent=item.name;
  $('#share-description').textContent=kind==='folder'?`${children.length} bộ câu hỏi · Người có link có thể nạp thư mục vào thư viện riêng.`:'Gửi link để bạn bè nạp bộ câu hỏi và cùng luyện tập.';
  $('#share-contents').replaceChildren();
  if(kind==='folder')for(const set of children){const chip=document.createElement('span');chip.className='share-chip';chip.textContent=set.name;$('#share-contents').append(chip);}
  $('#share-contents').hidden=kind!=='folder';$('#share-local').hidden=!['localhost','127.0.0.1'].includes(location.hostname);
  dialog.querySelector('details').open=false;
  const query='?kind='+kind+'&id='+id;let busy=false;
  const current=()=>version===shareDialogVersion&&epoch===accountEpoch&&dialog.open;
  function feedback(state,message){dialog.dataset.state=state;$('#share-status').textContent=message;}
  function update(token){$('#share-url').value=token?location.origin+'/share/'+token:'';$('#share-enable').textContent=token?'Tạo lại link':'Bật lại chia sẻ';$('#share-copy').disabled=!token;$('#share-disable').disabled=!token;$('#share-copy').lastElementChild.textContent='Sao chép link';feedback(token?'ready':'off',token?'Link đã sẵn sàng để gửi.':'Đã tắt link. Chỉ bạn thấy nội dung gốc.');}
  async function close(){if(!dialog.open||dialog.dataset.closing)return;dialog.dataset.closing='true';if(!matchMedia('(prefers-reduced-motion: reduce)').matches)await dialog.animate([{opacity:1,transform:'translateY(0) scale(1)'},{opacity:0,transform:'translateY(8px) scale(.98)'}],{duration:140,easing:'ease-out'}).finished.catch(()=>{});dialog.close();delete dialog.dataset.closing;}
  dialog.oncancel=event=>{event.preventDefault();close();};$('#share-close').onclick=close;$('#share-url').onclick=()=>$('#share-url').select();$('#share-url').value='';feedback('loading','Đang chuẩn bị link chia sẻ…');
  for(const key of ['share-enable','share-copy','share-disable'])$('#'+key).disabled=true;
  dialog.showModal();
  try{let result=await api('/api/shares'+query);if(!current())return;if(!result.token)result=await api('/api/shares'+query,post({}));if(!current())return;update(result.token);$('#share-enable').disabled=false;}
  catch(error){if(current())feedback('error',error.message);return;}
  async function mutate(enable){
    if(busy||!current())return;busy=true;feedback('loading',enable?'Đang tạo link mới…':'Đang tắt link…');
    for(const key of ['share-enable','share-copy','share-disable'])$('#'+key).disabled=true;
    try{const result=await api('/api/shares'+query,{method:enable?'POST':'DELETE',headers:{'Content-Type':'application/json'},body:'{}'});if(current())update(enable?result.token:null);}
    catch(error){if(current())feedback('error',error.message);}
    finally{busy=false;if(current()){$('#share-enable').disabled=false;$('#share-copy').disabled=!$('#share-url').value;$('#share-disable').disabled=!$('#share-url').value;}}
  }
  $('#share-enable').onclick=()=>mutate(true);$('#share-disable').onclick=()=>mutate(false);
  $('#share-copy').onclick=async()=>{try{await navigator.clipboard.writeText($('#share-url').value);if(!current())return;$('#share-copy').lastElementChild.textContent='✓ Đã sao chép';feedback('copied','Sẵn sàng! Dán link vào cuộc trò chuyện để gửi.');window.quizSound?.play('tap');}catch{if(!current())return;$('#share-url').focus();$('#share-url').select();feedback('ready','Nhấn Ctrl+C hoặc giữ vào ô link để sao chép.');}};
}
