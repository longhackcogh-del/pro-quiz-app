// Detect explicit conclusion/option mismatches, without solving the subject.
const compact=text=>text.normalize('NFC').toLowerCase().replace(/\s+/g,' ').replace(/\s*([,:;=/])\s*/g,'$1').trim();
function conclusionConflict(options,index,reason){
  if(index===null)return false;
  const conclusions=[...reason.matchAll(/(?:hệ số đúng|tỷ lệ đúng|giá trị đúng|kết quả(?: cuối cùng)?|kết luận|đáp án đúng|phương án đúng|do đó|suy ra|vậy|therefore|thus|hence|in conclusion|the correct answer|the result)[^.!?\n]*(?:[.!?](?=\s|$)|$)/giu)];
  if(!conclusions.length)return false;
  const conclusion=compact(conclusions.at(-1)[0]);
  const matches=[];
  options.forEach((option,optionIndex)=>{
    if(!option)return;
    const value=compact(option);let start=conclusion.indexOf(value);
    while(start>=0){
      const before=conclusion.slice(0,start),after=conclusion.slice(start+value.length);
      const bounded=!/[\p{L}\p{N}_]$/u.test(before)&&!/^[\p{L}\p{N}_]/u.test(after);
      const negated=/(?:khôngphải|not|isnot|isn't)$/.test(before.replace(/\s+/g,''))||/^(?:khôngđúng|làsai|iswrong|isincorrect)/.test(after.replace(/\s+/g,''));
      if(bounded&&!negated){matches.push(optionIndex);break;}
      start=conclusion.indexOf(value,start+1);
    }
  });
  return matches.length===1&&matches[0]!==index;
}
module.exports={conclusionConflict};
