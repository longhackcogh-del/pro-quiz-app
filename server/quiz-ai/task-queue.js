const queueError=code=>Object.assign(new Error(code),{code});

function createTaskQueue({concurrency=3,maxJobs=64,maxBytes=16*1024*1024,minIntervalMs=0}={}){
  for(const [name,value] of Object.entries({concurrency,maxJobs,maxBytes}))if(!Number.isSafeInteger(value)||value<1)throw new TypeError(name+' không hợp lệ.');
  if(concurrency>16||!Number.isSafeInteger(minIntervalMs)||minIntervalMs<0)throw new TypeError('Giới hạn hàng đợi không hợp lệ.');
  const pending=[];let active=0,bytes=0,timer,nextStart=0,pausedUntil=0,blockedUntil=0,peakActive=0;
  function cleanup(task){task.signal?.removeEventListener('abort',task.onAbort);bytes-=task.bytes;task.finishDrain();}
  function rejectPending(task,code){const index=pending.indexOf(task);if(index<0)return;pending.splice(index,1);task.reject(queueError(code));cleanup(task);}
  function pump(){
    clearTimeout(timer);
    while(pending.length&&active<concurrency){
      const task=pending[0];if(task.signal?.aborted){rejectPending(task,'QUEUE_CANCELLED');continue;}
      const wait=Math.max(pausedUntil,nextStart)-Date.now();
      if(wait>0){timer=setTimeout(pump,Math.min(wait,2147483647));return;}
      pending.shift();task.signal?.removeEventListener('abort',task.onAbort);active++;peakActive=Math.max(peakActive,active);nextStart=Date.now()+minIntervalMs;
      Promise.resolve().then(task.work).then(async result=>{
        task.resolve(result.value);
        // Do not free a slot merely because runAI stopped waiting for a provider.
        await result.holdUntil;
      }).catch(task.reject).finally(()=>{active--;cleanup(task);pump();});
    }
  }
  return {
    enqueue(work,{signal,bytes:weight=0}={}){
      if(signal?.aborted)throw queueError('QUEUE_CANCELLED');
      if(Date.now()<blockedUntil)throw queueError('PROVIDER_COOLDOWN');
      if(active+pending.length>=maxJobs)throw queueError('QUEUE_TASK_LIMIT');
      if(!Number.isSafeInteger(weight)||weight<0||bytes+weight>maxBytes)throw queueError('QUEUE_MEMORY_LIMIT');
      let resolve,reject,finishDrain;
      const result=new Promise((yes,no)=>{resolve=yes;reject=no;}),drained=new Promise(yes=>{finishDrain=yes;});
      const task={work,signal,bytes:weight,resolve,reject,finishDrain};
      task.onAbort=()=>{rejectPending(task,'QUEUE_CANCELLED');pump();};
      bytes+=weight;pending.push(task);signal?.addEventListener('abort',task.onAbort,{once:true});queueMicrotask(pump);
      return {result,drained};
    },
    pause(ms,{failFast=false}={}){
      if(!Number.isFinite(ms)||ms<0)return;
      pausedUntil=Math.max(pausedUntil,Date.now()+ms);
      if(failFast){blockedUntil=pausedUntil;for(const task of [...pending])rejectPending(task,'PROVIDER_COOLDOWN');}
      pump();
    },
    // Count spacing from actual provider dispatch, not from its earlier queue reservation.
    requestStarted(){nextStart=Math.max(nextStart,Date.now()+minIntervalMs);},
    stats(){return {active,waiting:pending.length,reservedBytes:bytes,peakActive,concurrency,cooldownUntil:Math.max(0,pausedUntil-Date.now())};}
  };
}
module.exports={createTaskQueue};
