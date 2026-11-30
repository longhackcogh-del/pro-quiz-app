const path=require('node:path');
const {TextDecoder}=require('node:util');
const {extractDocument}=require('../document-reader');
const {normalizeText}=require('./normalize');
const {detectQuestions}=require('./detect');
const {parseQuestion}=require('./parse');
const MAX_FILE_BYTES=10*1024*1024,MAX_TEXT_BYTES=12*1024*1024;

function processText(originalText) {
  if(typeof originalText!=='string')throw new TypeError('QuizAI cần văn bản dạng chuỗi.');
  if(Buffer.byteLength(originalText,'utf8')>MAX_TEXT_BYTES)throw new RangeError('Văn bản vượt 12 MB. Hãy chia nhỏ tài liệu.');
  const {preamble,blocks}=detectQuestions(originalText);
  const questions=blocks.map((block,index)=>parseQuestion(originalText,block,index));
  const seen=new Set();
  for(const question of questions)if(question.sourceNumber!==null){
    if(seen.has(question.sourceNumber))question.issues.push({code:'REPEATED_QUESTION_NUMBER',number:question.sourceNumber});
    seen.add(question.sourceNumber);
  }
  return {version:1,originalText,normalizedText:normalizeText(originalText),preamble,questions,issues:questions.length?[]:[{code:'EMPTY_DOCUMENT'}],stats:{totalQuestions:questions.length,completeQuestions:questions.filter(question=>question.completeness==='complete').length,incompleteQuestions:questions.filter(question=>question.completeness==='incomplete').length,ambiguousQuestions:questions.filter(question=>question.completeness==='ambiguous').length,missingAnswerQuestions:questions.filter(question=>question.issues.some(issue=>issue.code==='MISSING_ANSWER')).length}};
}

async function processDocument({buffer,fileName}) {
  if(!Buffer.isBuffer(buffer)||typeof fileName!=='string')throw new TypeError('Cần buffer của file và fileName.');
  const extension=path.extname(fileName).toLowerCase();
  if(!['.txt','.docx','.pdf'].includes(extension))throw new TypeError('Chỉ hỗ trợ TXT UTF-8, DOCX và PDF có văn bản.');
  if(buffer.length>MAX_FILE_BYTES)throw new RangeError('File vượt 10 MB. Hãy chia nhỏ tài liệu.');
  const text=extension==='.txt'?new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer):await extractDocument(buffer,extension);
  return {...processText(text),source:{fileName,extension,byteLength:buffer.length}};
}

module.exports={processText,processDocument,runAI:require('./ai-engine').runAI,createLargeDocumentProcessor:require('./large-document').createLargeDocumentProcessor};

Object.assign(module.exports,require("./smart-document"));
