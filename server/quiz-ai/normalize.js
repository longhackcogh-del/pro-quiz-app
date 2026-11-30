// Masking preserves UTF-16 offsets; protected math/code is never rewritten.
const PROTECTED = /```[\s\S]*?```|`[^`\r\n]+`|\\{1,2}\((?:(?!\\{1,2}\()[\s\S])*?\\{1,2}\)|\\{1,2}\[(?:(?!\\{1,2}\[)[\s\S])*?\\{1,2}\]|\$\$[\s\S]*?\$\$|(?<!\\)\$(?!\s)(?:\\.|[^$\r\n])+?(?<!\s)\$(?!\d)/g;

function maskProtected(text) {
  return text.replace(PROTECTED, value => value.replace(/[^\r\n]/g, '\u0001'));
}

function cleanPlainText(text) {
  return text.normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000\t]/g, ' ')
    .replace(/[\u200b\ufeff\u00ad]/g, '')
    .replace(/(?<![\p{L}\p{N}_])(\*\*|__)(?=\S)([^\n]+?)\1(?![\p{L}\p{N}_])/gu, '$2')
    .replace(/^[ ]*(?:#{1,6}|[•▪◦])[ ]*/gm, '')
    .replace(/^[ ]*[-*][ ]+(?=(?:Câu|Cau|Question|Đáp|Dap|Answer)\b|[A-Ha-h][.):])/gmu, '')
    .replace(/ {2,}/g, ' ')
    .replace(/^ +| +$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
}

function normalizeText(text) {
  let prefix='\0QUIZAI_';
  while(text.includes(prefix))prefix+='_';
  const values=[];
  const protectedText=text.replace(PROTECTED,value=>`${prefix}${values.push(value)-1}\0`);
  return cleanPlainText(protectedText).trim().replace(new RegExp(prefix+'(\\d+)\0','g'),(_match,index)=>values[Number(index)]);
}

module.exports={normalizeText,maskProtected};
