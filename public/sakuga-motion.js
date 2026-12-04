/* Sakuga VFX — Copyright (c) 2026 Justin Finkelman. MIT License.
 * See /vendor/sakuga/LICENSE.txt. Components and sprite supplied in the reference demo. */

(() => {
  const fx=window.SakugaFX;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const animateClass=(el,name)=>{
    el.classList.remove(name);void el.offsetWidth;el.classList.add(name);
    el.addEventListener('animationend',function end(event){
      if(event.target!==el)return;
      el.classList.remove(name);el.removeEventListener('animationend',end);
    });
  };
  const limit=(x,low,high)=>Math.min(high,Math.max(low,x));
  function impact(el,kind){
    if(reduced.matches||!el)return;
    const b=el.getBoundingClientRect();
    if(!b.width||!b.height)return;
    const {x,y}=fx.at(el);
    const dx=limit(b.x+b.width/2,106,innerWidth-106)-(b.x+b.width/2);
    const dy=Math.max(0,92-b.top);
    if(kind==='small'){
      fx.ticks(x+Math.min(32,b.width*.27),y-b.height*.36,{dir:-.9,n:4,r:8,len:16,life:.4});
      fx.shards(x+11,y-6,{n:4,speed:125,size:4,life:.45});
      return;
    }
    if(kind==='wrong'){
      fx.slash(x+Math.min(b.width*.22,90),y+5,{len:Math.min(142,b.width*.5),ang:-.33,life:.47,col:'#ee71ae'});
      fx.puff(x-30,y+9,{n:4,size:10,vx:-26,life:.61});
      fx.sfx('kachi',x+dx+12,y-54+dy,{size:83,rot:.1,life:.78,col:'#ffd7eb'});
      return;
    }
    const win=kind==='correct';
    fx.burst(x,y,{r:win?92:65,spikes:16,life:.42});
    fx.shards(x,y,{n:win?17:9,speed:win?265:175,size:win?8:6,arc:6.28,grav:330,life:.9});
    for(const dir of [-1,1]){
      fx.puff(x+dir*Math.min(b.width*.44,87),y+9,{n:5,size:win?15:11,vx:dir*61,vy:-24,life:.82});
      fx.ticks(x+dir*75,y-20,{dir:dir===1?-.55:-2.59,n:3,r:8,len:23,life:.48});
      if(win)fx.kira(x+dir*70,y-55,{r:13,life:.85,col:'#ffc976'});
    }
    fx.sfx('don',x+dx,y-63+dy,{size:win?155:108,rot:-.13,life:win?1.17:.84});
    if(win)fx.later(200,()=>fx.donut(x+55,y-43,{r:21,vx:20,vy:-42,life:1.12}));
  }
  const small='.btn,.quick-card,.home-folder,.nav button,.chat-head-btn,.send-chat';
  document.addEventListener('click',event=>{
    if(reduced.matches)return;
    const button=event.target.closest(small);
    if(!button||button.disabled)return;
    const confirm=button.matches('.primary,.btn-primary,.btn-success')&&button.id!=='quiz-next-btn';
    animateClass(button,confirm?'ink-confirm':'ink-recoil');
    impact(button,confirm?'confirm':'small');
  },true);

  document.addEventListener('mochi:graded',()=>{
    const q=currentQuestion();
    if(!q)return;
    const answer=document.querySelector('#quiz-options-container [data-option-index="'+q.selectedIndex+'"]');
    impact(answer,q.selectedIndex===q.answerIndex?'correct':'wrong');
  });
  const order=['v-menu','v-list','v-paste','v-quiz','v-result','v-wrong','v-pdf','v-feedback','v-settings'];
  const originalView=setView;
  setView=function(view){
    const before=state.view;
    originalView(view);
    const page=document.getElementById(view);
    if(reduced.matches||before===view||!page)return;
    page.style.setProperty('--page-x',order.indexOf(view)<order.indexOf(before)?'-25px':'25px');
    animateClass(page,'ink-page');
  };
  let lastAttempt,lastQuestion,lastIndex;
  const originalRender=renderActiveQuestion;
  renderActiveQuestion=function(...args){
    originalRender(...args);
    const q=currentQuestion(),id=state.attempt?.id,index=state.attempt?.currentIndex;
    if(!q||reduced.matches||id===lastAttempt&&q.id===lastQuestion)return;
    const card=document.querySelector('.practice-card');
    card.style.setProperty('--question-x',id===lastAttempt&&index<lastIndex?'-21px':'21px');
    card.classList.remove('ink-question');void card.offsetWidth;card.classList.add('ink-question');
    setTimeout(()=>{if(lastAttempt===id&&lastQuestion===q.id)card.classList.remove('ink-question');},590);
    lastAttempt=id;lastQuestion=q.id;lastIndex=index;
  };
  const ratings=[...document.querySelectorAll('.ink-rating sakuga-rating')];
  const key='pro-quiz-experience-rating';
  let score=0;
  try{score=Math.max(0,Math.min(5,Number(localStorage.getItem(key))||0));}catch{}
  function showRating(){
    for(const r of ratings){
      if(r.value!==score)r.value=score;
      r.parentElement.querySelector('output').textContent=score?'Đã ghi nhận '+score+'/5 sao trên trình duyệt.':'Chọn từ 1 đến 5 sao.';
    }
  }
  ratings.forEach(r=>r.addEventListener('change',()=>{
    score=r.value;try{localStorage.setItem(key,String(score));}catch{}
    showRating();
  }));
  showRating();
})();



(() => {
  const fx=window.SakugaFX;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const sound=document.querySelector('#sound-toggle');
  const soundPanel=document.querySelector('#sound-panel');
  const volume=document.querySelector('#volume-slider');
  const mute=document.querySelector('#volume-mute');
  const setSoundPanel=open=>{
    soundPanel.hidden=!open;
    sound.setAttribute('aria-expanded',String(open));
    if(open){volume.value=quizSound.volume;mute.textContent=quizSound.enabled?'Tắt tiếng':'Bật tiếng';}
  };
  sound.addEventListener('click',()=>setSoundPanel(soundPanel.hidden));
  mute.addEventListener('click',()=>{
    quizSound.toggle();volume.value=quizSound.volume;mute.textContent=quizSound.enabled?'Tắt tiếng':'Bật tiếng';
  });
  volume.addEventListener('input',()=>{
    quizSound.setVolume(volume.valueAsNumber);
    mute.textContent=quizSound.enabled?'Tắt tiếng':'Bật tiếng';
  });
  volume.addEventListener('change',()=>quizSound.play('tap'));
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('#sound-settings'))setSoundPanel(false);});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!soundPanel.hidden){setSoundPanel(false);sound.focus();}});

  const tabs=document.querySelector('#sakuga-import-tabs');
  tabs.addEventListener('change',async e=>{
    try{await chooseImportMethod(e.detail.value==='smart');}
    finally{const selected=smartMode?1:0;if(tabs.selected!==selected)tabs.selected=selected;}
  });
  const syncImport=syncSmartImportStep;
  syncSmartImportStep=function(){
    syncImport();
    const selected=smartMode?1:0;
    if(tabs.selected!==selected)tabs.selected=selected;
  };

  // The native inputs remain the source of truth for selection and bulk actions.
  // These are the two crescents and debris used by Sakuga Checkbox.
  document.addEventListener('change',e=>{
    const input=e.target;
    if(reduced.matches||!input.matches?.('input[type=checkbox],input[type=radio]'))return;
    const c=fx.at(input);
    if(!input.checked){fx.puff(c.x,c.y,{size:7,n:3,life:.4});return;}
    fx.slash(c.x+8,c.y+2,{len:150,ang:-.42,thick:13,life:.5});
    fx.slash(c.x-6,c.y+12,{len:110,ang:2.72,thick:7,life:.55});
    fx.lines(c.x-34,c.y+26,{n:6,dir:2.75,len:60,spread:14});
    fx.shards(c.x,c.y,{n:6,speed:190,size:6,arc:6.28,grav:260});
    fx.later(380,()=>fx.kira(c.x+24,c.y-22,{r:9}));
    fx.sfx('zuza',c.x+30,c.y-62,{size:112,rot:-.12,...fx.dotted()});
  },true);

  // A spring slide on the existing sidebar, including keyboard navigation.
  let activeNav=document.querySelector('.nav button.active'), navAnimation;
  const watchNav=new MutationObserver(()=>{
    const next=document.querySelector('.nav button.active');
    if(!next||next===activeNav)return;
    const previous=activeNav;activeNav=next;
    if(reduced.matches||!previous)return;
    navAnimation?.cancel();
    const a=previous.getBoundingClientRect(),b=next.getBoundingClientRect();
    const shift=innerWidth<=760?{x:a.x-b.x,y:0}:{x:0,y:a.y-b.y};
    const rail=document.createElement('span');rail.className='sakuga-nav-rail';rail.setAttribute('aria-hidden','true');
    rail.style.cssText='position:fixed;pointer-events:none;z-index:101;left:'+b.x+'px;top:'+b.y+'px;width:'+b.width+'px;height:'+b.height+'px;border:1.5px solid var(--sk-ink);border-radius:11px;background:color-mix(in srgb,var(--sk-pri) 22%,transparent);';
    document.querySelector('.sidebar').append(rail);
    navAnimation=rail.animate([
      {transform:'translate('+shift.x+'px,'+shift.y+'px) scale(1.04,1.11)',opacity:.65},
      {transform:'translate(0,0) scale(.99,1.04)',opacity:.8,offset:.77},
      {transform:'none',opacity:0}
    ],{duration:440,easing:'cubic-bezier(.22,.82,.29,1)'});
    navAnimation.finished.then(()=>{rail.remove();if(activeNav!==next)return;const c=fx.at(next,.78,.3);fx.ticks(c.x,c.y,{n:3,len:14});fx.puff(c.x-27,c.y+9,{size:8,n:3,life:.57});},()=>rail.remove());
  });
  document.querySelectorAll('.nav button').forEach(b=>watchNav.observe(b,{attributes:true,attributeFilter:['class']}));

  const wait=document.querySelector('#ink-wait'), bar=document.querySelector('#ink-wait-bar');
  const waitTitle=document.querySelector('#ink-wait-title');
  let ticket=0,pending=0,hideTimer,failed=false;
  function begin(label,doneLabel='Hoàn tất'){
    if(!pending)failed=false;
    ticket++;pending++;
    clearTimeout(hideTimer);
    waitTitle.textContent=label;wait.hidden=false;bar.reset();
    bar.setAttribute('indeterminate','');bar.set(.3,true);
    return success=>{
      pending=Math.max(0,pending-1);
      if(!success)failed=true;
      if(pending>0)return;
      success=!failed;
      bar.removeAttribute('indeterminate');
      const done=ticket;
      if(success){bar.set(1);waitTitle.textContent=doneLabel;}
      else{bar.reset();waitTitle.textContent='Chưa hoàn tất';}
      hideTimer=setTimeout(()=>{if(done===ticket)wait.hidden=true;},success?1150:450);
    };
  }
  const originalApi=api;
  api=async function(url,options){
    const smartUpload=url==='/api/imports/smart'&&options?.method==='POST';
    const label=smartUpload?'Đang tải tài liệu…':url==='/api/questions'?'Đang tải câu hỏi…':url==='/api/questions/import'?'Đang lưu bộ câu hỏi…':/^\/api\/imports\/(preview|file|ai-preview)$/.test(url)?'Đang đọc tài liệu…':null;
    if(!label)return originalApi(url,options);
    const finish=begin(label,smartUpload?'Đã tiếp nhận tài liệu':'Hoàn tất');
    try{const value=await originalApi(url,options);finish(true);return value;}
    catch(error){finish(false);throw error;}
  };
  const filter=filterQuestionBank;
  let debounce,endFilter,resolveFilter;
  filterQuestionBank=function(){
    clearTimeout(debounce);
    resolveFilter?.(false);
    if(!endFilter)endFilter=begin('Đang lọc câu hỏi…');
    return new Promise(resolve=>{
      resolveFilter=resolve;
      debounce=setTimeout(()=>{
        const done=endFilter;endFilter=null;resolveFilter=null;
        try{filter();done(true);resolve(true);}catch(error){done(false);showError(error);resolve(false);}
      },360);
    });
  };
  const clearSearch=clearBankSearch;
  clearBankSearch=function(){
    clearTimeout(debounce);
    resolveFilter?.(false);resolveFilter=null;
    if(endFilter){endFilter(false);endFilter=null;}
    clearSearch();
  };
  const smart= document.querySelector('#smart-progress');
  const paint=paintSmartTask;
  paintSmartTask=function(task){
    const before=smartTask?.id;
    if(before!==task.id)smart.reset();
    smart.toggleAttribute('incomplete',task.status!=='completed');
    paint(task);
  };
  const reset=resetSmartImport;
  resetSmartImport=function(){reset();smart.reset();};
  const notify=document.querySelector('#app-toast');
  toast=function(message){
    notify.dataset.kind='success';notify.show(message);
  };
  showError=function(error){
    notify.dataset.kind='error';notify.show(error.message||String(error));
  };
})();
