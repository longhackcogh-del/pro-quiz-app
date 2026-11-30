const {maskProtected}=require('./normalize');
const canonical=text=>text.normalize('NFC').replace(/\s+/g,' ').trim();
const protectedParts=text=>[...maskProtected(text).matchAll(/\u0001+/g)].map(match=>text.slice(match.index,match.index+match[0].length));
const numbers=text=>text.match(/[+-]?\p{N}+(?:[.,]\p{N}+)*(?:[eE][+-]?\p{N}+)?/gu)||[];
const hasVietnamese=text=>/[đĐ]|[A-Za-z][\u0300-\u036f]/u.test(text.normalize('NFD'));
// Accent-free glosses are ambiguous. Accept only short, closed-vocabulary Vietnamese
// phrases with at least two distinctive words, never arbitrary English parentheses.
const vietnameseWords=new Set('khuyen khich kich thue nhap khau xuat nguoi nuoc ngoai nghiep luong thong truong phuong phap chuong trinh tuyen khien kien thuc'.split(' '));
const glossWords=new Set([...vietnameseWords,...'su viec cua va la cho de cac nhung mot trong voi duoc tu thu lao dong luc gia tang giam hap dan uu dai dau doanh kinh te'.split(' ')]);
function vietnameseGloss(quote){
  if(hasVietnamese(quote))return true;
  const plain=quote.slice(1,-1).trim().replace(/\s+/g,' ');
  if(!/^[a-z]+(?: [a-z]+){1,7}$/.test(plain))return false;
  const words=plain.split(' ');return words.every(word=>glossWords.has(word))&&new Set(words.filter(word=>vietnameseWords.has(word))).size>=2;
}
const looksLikeCode=text=>/(?:^|\n)\s*(?:def\s+|class\s+|import\s+|from\s+\w+\s+import|(?:if|for|while)\s+.+:|\w+\s*=(?!=))|#include\b|\b(?:int|double|float|char|bool|auto|void)\s+\w+|std::|\b(?:cout\s*<<|cin\s*>>|printf\s*\(|print\s*\(|return\b)/m.test(text);

function checkEdit(before,after,edit,context) {
  if(!edit)return 'UNDECLARED_EDIT';
  if(typeof after!=='string'||!after.trim())return 'EMPTY_REPLACEMENT';
  if(before!==null){
    if(looksLikeCode(before)&&before!==after)return 'CODE_CHANGED';
    const parts=protectedParts(before);
    if(JSON.stringify(parts)!==JSON.stringify(protectedParts(after)))return 'PROTECTED_CONTENT_CHANGED';
    const available=numbers(after);
    for(const number of numbers(before)){const index=available.indexOf(number);if(index<0)return 'NUMERIC_DATA_CHANGED';available.splice(index,1);}
    if(edit.kind!=='reconstruction'&&available.length)return 'NUMERIC_DATA_CHANGED';
  }
  if(edit.kind==='formatting')return before!==null&&canonical(before)===canonical(after)?null:'UNSAFE_FORMATTING';
  if(edit.kind==='translation_removal'){
    if(before===null||!edit.evidenceQuotes.length||hasVietnamese(after))return 'UNSAFE_TRANSLATION_REMOVAL';
    let cleaned=before;
    for(const quote of edit.evidenceQuotes){
      const folded=quote.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d');
      const qualified=hasVietnamese(quote)?/(?<!\p{L})(?:không|chưa|nếu|trừ|chỉ|đúng|sai)(?!\p{L})/iu.test(quote):/(?<!\p{L})(?:khong|chua|neu|tru|chi|dung|sai)(?!\p{L})/iu.test(folded);
      if(!/^\([^()]+\)$/.test(quote)||!vietnameseGloss(quote)||numbers(quote).length||protectedParts(quote).length||/[=<>/≤≥±∞√∑∫^_*{}\[\]\\]|\p{Script=Greek}|(?:[A-Z][a-z]?){2,}/u.test(quote)||qualified||!cleaned.includes(quote))return 'UNSAFE_TRANSLATION_REMOVAL';
      cleaned=cleaned.replace(quote,'');
    }
    return canonical(cleaned)===canonical(after)?null:'UNSAFE_TRANSLATION_REMOVAL';
  }
  if(edit.kind==='reconstruction'){
    if(before&&(!after.startsWith(before)||after===before))return 'RECONSTRUCTION_NOT_EXTENSION';
    return edit.evidenceQuotes.some(quote=>context.includes(quote)&&quote.includes(after))?null:'UNSUPPORTED_RECONSTRUCTION';
  }
  return 'UNKNOWN_EDIT_KIND';
}

function normalizeProposal(original,proposal,preamble) {
  const changes=[],errors=[];
  const context=original.sourceText+'\n'+preamble;
  for(const field of ['prompt','options.0','options.1','options.2','options.3']){
    const before=field==='prompt'?original.prompt:original.options[Number(field.at(-1))];
    const after=field==='prompt'?proposal.prompt:proposal.options[Number(field.at(-1))];
    const edits=proposal.edits.filter(edit=>edit.field===field);
    if(edits.length>1){errors.push({code:'DUPLICATE_EDIT',field});continue;}
    if(before===after){if(edits.length)errors.push({code:'UNNECESSARY_EDIT',field});continue;}
    const edit=edits[0];
    const code=checkEdit(before,after,edit,context);
    if(code)errors.push({code,field});
    else changes.push({field,before,after,origin:'ai',kind:edit.kind,reason:edit.reason,evidenceQuotes:[...edit.evidenceQuotes]});
  }
  return {errors,changes,proposal:{prompt:proposal.prompt,options:[...proposal.options]}};
}
module.exports={normalizeProposal,vietnameseGloss};
