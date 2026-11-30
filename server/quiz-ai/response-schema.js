// Provider enforces the shape only; size/count/value guards remain in ai-validator.js.
const string={type:'string'},nullableString={type:['string','null']};
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const contentResponseSchema=object({questions:{type:'array',items:object({id:string,prompt:string,options:{type:'array',items:nullableString},edits:{type:'array',items:object({field:string,kind:string,reason:string,evidenceQuotes:{type:'array',items:string}})},warnings:{type:'array',items:string},answer:object({index:{type:['integer','null']},reason:string}),answerBasis:{type:'string',enum:['original']}})}});
module.exports={contentResponseSchema,responseSchema:contentResponseSchema};
