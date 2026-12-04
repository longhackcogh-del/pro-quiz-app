const $ = selector => document.querySelector(selector);
let offset=0,nextOffset=null,token=null,busy=false;
const selected=new Set();
async function request(url,body){
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const result=await response.json();if(!response.ok)throw Error(result.error||'Yêu cầu chưa thành công.');return result;
}
function selection(){ $('#selected').textContent=`Đã chọn ${selected.size} tài khoản`;$('#preview').disabled=!selected.size||busy; }
async function load(){
  $('#status').textContent='Đang tải…';selected.clear();selection();
  try{
    const result=await request('/api/admin/users?offset='+offset+'&search='+encodeURIComponent($('#search').value));
    nextOffset=result.nextOffset;$('#users').replaceChildren();
    for(const user of result.users){
      const row=document.createElement('tr'),cell=document.createElement('td'),check=document.createElement('input');check.type='checkbox';check.disabled=user.protected;check.setAttribute('aria-label','Chọn '+user.email);
      check.onchange=()=>{if(check.checked&&selected.size>=20){check.checked=false;$('#status').textContent='Mỗi lần chọn tối đa 20 tài khoản.';return;}check.checked?selected.add(user.id):selected.delete(user.id);selection();};cell.append(check);row.append(cell);
      const name=document.createElement('td'),title=document.createElement('strong'),email=document.createElement('small');title.textContent=user.name;email.textContent=user.email;name.append(title,email);row.append(name);
      for(const value of [user.counts.question_sets,user.counts.questions,user.protected?'Quản trị viên':'Người dùng']){const td=document.createElement('td');td.textContent=value;row.append(td);}$('#users').append(row);
    }
    $('#previous').disabled=offset===0;$('#next').disabled=nextOffset===null;$('#status').textContent=result.users.length?'':'Không có tài khoản phù hợp.';
  }catch(error){$('#status').textContent=error.message;}
}
$('#search-form').onsubmit=event=>{event.preventDefault();offset=0;load();};
$('#previous').onclick=()=>{offset=Math.max(0,offset-50);load();};$('#next').onclick=()=>{if(nextOffset!==null){offset=nextOffset;load();}};
$('#clear').onclick=()=>{selected.clear();document.querySelectorAll('tbody input').forEach(input=>input.checked=false);selection();};
$('#preview').onclick=async()=>{
  busy=true;selection();
  try{const result=await request('/api/admin/users/preview-delete',{ids:[...selected]});token=result.token;$('#summary').replaceChildren();for(const user of result.users){const li=document.createElement('li');li.textContent=`${user.name} · ${user.email} — ${user.counts.question_sets} bộ, ${user.counts.questions} câu, ${user.counts.attempts} bài làm`;$('#summary').append(li);}$('#confirmation').value='';$('#delete').disabled=true;$('#delete-error').textContent='';$('#confirm').showModal();}
  catch(error){$('#status').textContent=error.message;}finally{busy=false;selection();}
};
$('#confirmation').oninput=()=>$('#delete').disabled=$('#confirmation').value!=='XÓA'||busy;
$('#cancel').onclick=()=>$('#confirm').close();$('#confirm').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
$('#delete').onclick=async()=>{
  if(busy)return;busy=true;$('#delete').disabled=true;$('#cancel').disabled=true;
  try{const result=await request('/api/admin/users/delete',{token,confirmation:$('#confirmation').value});$('#confirm').close();await load();$('#status').textContent=`Đã xóa ${result.deleted} tài khoản và dữ liệu liên quan.`;}
  catch(error){$('#delete-error').textContent=error.message;}
  finally{busy=false;$('#cancel').disabled=false;$('#delete').disabled=$('#confirmation').value!=='XÓA';selection();}
};
load();
