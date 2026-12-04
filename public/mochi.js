
(() => {
  const launcher=document.querySelector('#study-chat-toggle');
  const panel=document.querySelector('#study-chat');
  const avatars=[launcher,panel.querySelector('.chat-avatar'),panel.querySelector('.mochi-stage')];
  const cats=avatars.map(host=>host.querySelector('svg'));
  const stageCopy=panel.querySelector('#mochi-caption');
  const cornerReply=document.querySelector('#mochi-corner-reply');
  const play=panel.querySelector('.mochi-stage-art');
  const idleScenes=[
    {pose:'yarn',duration:7200},
    {pose:'butterfly',duration:5600},
    {pose:'sleep',duration:0}
  ];
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const replyLines={
    happy:['Ngon lành! Mochi giơ cả hai chân khen bạn.','Chính xác! Mochi tặng bạn một cái đập chân.','Chuẩn rồi! Mochi chấm thêm một ngôi sao.'],
    tease:['Méo… Mochi suýt chọn giống bạn! Xem ô có dấu ✓ nhé.','Úi, Mochi bắt được một cú lừa. Đáp án đúng có dấu ✓ kìa.','Mochi nháy mắt một cái. Xem đáp án đúng rồi mình đi tiếp nhé.']
  };
  const reactions={happy:0,tease:0};
  let mood='awake',idleTimer=0,reactionTimer=0,gazeFrame=0,point=null;
  function setMood(next,line){
    const reacting=next==='happy'||next==='tease';
    if(reacting&&next===mood){
      avatars.forEach(host=>{host.dataset.mood='awake';});
      cornerReply.textContent='';
      void launcher.offsetWidth;
    }
    mood=next;
    avatars.forEach(host=>{host.dataset.mood=next;});
    cornerReply.dataset.mood=next;
    cornerReply.textContent=reacting&&line?'Mochi: '+line:'';

    const messages={awake:'Mình là Mochi. Chọn đáp án đi, mình cổ vũ cho!',sleep:'Khò… rê chuột qua hoặc chạm vào Mochi để đánh thức.',wake:'Meo! Mochi tỉnh rồi.',yarn:'Cuộn len lăn rồi. Để Mochi vồ một cái!',butterfly:'Có bướm kìa! Mochi rình… rồi chồm!'};
    stageCopy.textContent=line||messages[next]||'';
  }
  function runIdle(index){
    clearTimeout(idleTimer);
    const scene=idleScenes[index];
    setMood(scene.pose);
    if(scene.duration)idleTimer=setTimeout(()=>runIdle(index+1),scene.duration);
  }
  function scheduleSleep(){
    clearTimeout(idleTimer);
    idleTimer=setTimeout(()=>{
      if(panel.contains(document.activeElement)&&document.activeElement.matches('input,textarea')){
        scheduleSleep();return;
      }
      runIdle(reduced.matches?2:0);
    },9000);
  }
  function activity(event){
    const onCat=event.target instanceof Element&&avatars.some(host=>host.contains(event.target));
    if(mood==='sleep'){
      if(!onCat)return;
      clearTimeout(reactionTimer);setMood('wake');
      reactionTimer=setTimeout(()=>{if(mood==='wake')setMood('awake');},1050);
      scheduleSleep();
      return;
    }
    if(mood==='yarn'||mood==='butterfly'){
      if(onCat||event.type==='pointermove')return;
      setMood('awake');
    }
    scheduleSleep();
  }
  play.addEventListener('click',()=>{
    if(mood==='wake'||mood==='happy'||mood==='tease')return;
    if(mood==='sleep'){activity({target:play});return;}
    runIdle(mood==='yarn'?1:0);
  });
  avatars.forEach(host=>{
    for(const type of ['pointerenter','pointerdown','focusin'])host.addEventListener(type,activity);
  });
  for(const event of ['pointerdown','keydown'])document.addEventListener(event,activity,{passive:true});
  document.addEventListener('pointermove',event=>{
    activity(event);
    if(reduced.matches||['sleep','yarn','butterfly'].includes(mood)||event.pointerType==='touch')return;
    point={x:event.clientX,y:event.clientY};
    if(gazeFrame)return;
    gazeFrame=requestAnimationFrame(()=>{
      gazeFrame=0;
      for(const cat of cats){
        const r=cat.querySelector('.mochi-open-eyes').getBoundingClientRect();
        if(!r.width)continue;
        const dx=point.x-(r.left+r.width/2),dy=point.y-(r.top+r.height/2);
        const length=Math.max(45,Math.hypot(dx,dy));
        cat.style.setProperty('--gaze-x',4.2*dx/length+'px');
        cat.style.setProperty('--gaze-y',3.4*dy/length+'px');
        cat.style.setProperty('--cat-y',13*dx/length+'deg');
        cat.style.setProperty('--cat-x',-9*dy/length+'deg');
      }
    });
  },{passive:true});
  document.addEventListener('pointerleave',()=>{
    for(const cat of cats){cat.style.removeProperty('--gaze-x');cat.style.removeProperty('--gaze-y');cat.style.removeProperty('--cat-y');cat.style.removeProperty('--cat-x');}
  });
  const feedback=document.querySelector('#practiceFeedback');
  const options=document.querySelector('#quiz-options-container');
  function decorateAnswer(reveal){
    const q=currentQuestion();
    if(!q||!Number.isInteger(q.selectedIndex)||state.answerPending){
      feedback.removeAttribute('data-answer');
      return;
    }
    const correct=q.selectedIndex===q.answerIndex;
    feedback.dataset.answer=correct?'correct':'wrong';
    for(const option of options.querySelectorAll('[data-option-index]')){
      const index=Number(option.dataset.optionIndex);
      const flag=index===q.answerIndex?'✓':index===q.selectedIndex?'×':'';
      if(flag&&!option.querySelector('.mochi-result-mark')){
        const mark=document.createElement('span');mark.className='mochi-result-mark';mark.textContent=flag;mark.setAttribute('aria-hidden','true');option.append(mark);
      }
      if(reveal&&index===q.selectedIndex)option.classList.add(correct?'mochi-right':'mochi-miss');
      if(reveal&&!correct&&index===q.answerIndex)option.classList.add('mochi-reveal');
    }
    if(reveal){
      const next=correct?'happy':'tease';
      const lines=replyLines[next],line=lines[reactions[next]++%lines.length];
      clearTimeout(reactionTimer);setMood(next,line);scheduleSleep();
      reactionTimer=setTimeout(()=>{if(mood===next)setMood('awake');},4200);

    }
  }
  const originalRender=renderActiveQuestion;
  renderActiveQuestion=function(...args){originalRender(...args);decorateAnswer(false);};
  document.addEventListener('mochi:graded',()=>decorateAnswer(true));
  setMood('awake');scheduleSleep();
})();
