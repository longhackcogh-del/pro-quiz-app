const {providerHTTPError,providerNetworkError}=require('./ai-errors');
async function generateGemini(config, messages, { jsonMode = false, maxTokens = 500, signal, onUsage, responseSchema, onDiagnostics, allowPartial=false } = {}) {
  const instructions = messages.filter(message => message.role === 'system').map(message => message.content).join('\n\n');
  const contents = messages.filter(message => message.role !== 'system').map(message => ({ role: message.role === 'assistant' ? 'model' : 'user', parts: [{ text: message.content }] }));
  let response;
  try {
    response = await fetch(config.url, { method: 'POST', signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000), headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.key }, body: JSON.stringify({ ...(instructions && { systemInstruction: { parts: [{ text: instructions }] } }), contents, generationConfig: { maxOutputTokens: Math.max(2048, maxTokens), ...(jsonMode && { responseMimeType: 'application/json' }),...(responseSchema&&{responseJsonSchema:responseSchema}) } }) });
  } catch (error) {
    throw providerNetworkError(error.name === 'TimeoutError' || error.name === 'AbortError' ? 'Gemini quá thời gian phản hồi. Hãy thử lại.' : 'Không thể kết nối Gemini. Kiểm tra mạng của backend rồi thử lại.',error,signal);
  }
  if (!response.ok) {
    const reasons = { 400: 'Kiểm tra khóa, model và định dạng yêu cầu Gemini.', 401: 'Khóa Gemini không hợp lệ.', 403: 'Khóa hoặc project chưa có quyền dùng Gemini.', 404: 'Model Gemini không tồn tại hoặc không còn khả dụng cho project. Kiểm tra model trong AI Studio.', 429: 'Đã đạt hạn mức Gemini hoặc giới hạn tần suất. Kiểm tra quota trong AI Studio và thử lại sau.' };
    throw providerHTTPError(`Gemini trả HTTP ${response.status}. ${reasons[response.status] || 'Dịch vụ chưa sẵn sàng. Hãy thử lại sau.'}`,response);
  }
  let data;
  try { data = await response.json(); } catch { throw Object.assign(new Error('Gemini trả phản hồi không hợp lệ. Hãy thử lại.'),{code:'AI_JSON_INVALID'}); }
  const candidate = data?.candidates?.[0];
  const usage={inputTokens:data.usageMetadata?.promptTokenCount??null,outputTokens:data.usageMetadata?.candidatesTokenCount??null,totalTokens:data.usageMetadata?.totalTokenCount??null};
  onUsage?.(usage);onDiagnostics?.({httpStatus:response.status,finishReason:candidate?.finishReason??null});
  if (data?.promptFeedback?.blockReason || (candidate?.finishReason && candidate.finishReason !== 'STOP' && candidate.finishReason !== 'MAX_TOKENS')) throw new Error('Gemini không thể xử lý nội dung này. Hãy kiểm tra lại đề.');
  if (candidate?.finishReason === 'MAX_TOKENS'&&!allowPartial) throw Object.assign(new Error('Phản hồi Gemini bị cắt do giới hạn token. Hãy chia nhỏ đề và thử lại.'),{code:'AI_OUTPUT_TRUNCATED',finishReason:'MAX_TOKENS',usage});
  const text = candidate?.content?.parts?.filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join('').trim();
  if (!text) throw Object.assign(new Error('Gemini trả nội dung rỗng. Hãy thử lại.'),{code:candidate?.finishReason==='MAX_TOKENS'?'AI_OUTPUT_TRUNCATED':'AI_RESPONSE_EMPTY',finishReason:candidate?.finishReason,usage});
  return text;
}
module.exports = { generateGemini };
