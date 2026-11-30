const {readAdvancedDocument,textLayout}=require('./advanced-reader');
const {buildStructuredInput}=require('./answer-extraction');
const {createLargeDocumentProcessor}=require('./large-document');
function processSmartText(text){
  if(typeof text!=='string')throw new TypeError('Cần văn bản.');return buildStructuredInput(textLayout(text));
}
async function processAdvancedDocument(options){
  const layout=await readAdvancedDocument(options);return {...buildStructuredInput(layout),source:{fileName:options.fileName,byteLength:options.buffer.length,reader:'quiz-ai-advanced'}};
}
function createSmartDocumentProcessor(options){return createLargeDocumentProcessor({...options,smartRouting:true});}
module.exports={processSmartText,processAdvancedDocument,createSmartDocumentProcessor};
