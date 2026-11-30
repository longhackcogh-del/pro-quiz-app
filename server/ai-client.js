// Shared transport extracted from app.js; existing routes keep their behavior.
const {generateGemini}=require('./gemini');
const {providerHTTPError,providerNetworkError}=require('./ai-errors');

function aiConfig() {
  const nativeUrl = process.env.GEMINI_API_URL?.trim() || (process.env.OPENAI_API_URL?.includes(':generateContent') ? process.env.OPENAI_API_URL.trim() : '');
  if (process.env.GEMINI_API_KEY?.trim() || nativeUrl) {
    const key = process.env.GEMINI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim();
    const model = process.env.GEMINI_MODEL?.trim() || nativeUrl.match(/\/models\/([^/:?]+):generateContent/)?.[1] || 'gemini-3.5-flash-lite';
    if (key) return { provider: 'Gemini', key, model, url: nativeUrl || `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent` };
    return null;
  }
  const key = process.env.OPENAI_API_KEY?.trim();
  if (key) return { provider: 'OpenAI', key, model: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini' };
  return null;
}

let lastAIConnectionAt = null;
async function generateAI(messages, { jsonMode = false, maxTokens = 500, signal, onUsage, responseSchema, onDiagnostics, allowPartial=false } = {}) {
  if(messages.reduce((total,message)=>total+message.content.length,0)>120000)throw Object.assign(new Error('Nội dung gửi AI quá dài. Hãy chia nhỏ tài liệu hoặc bắt đầu lượt hỏi mới.'),{status:413});
  const config = aiConfig();
  if (!config) throw Object.assign(new Error('Chưa kết nối AI: hãy cấu hình GEMINI_API_KEY hoặc OPENAI_API_KEY trong .env rồi khởi động lại server.'),{code:'AI_NOT_CONFIGURED'});
  if (config.provider === 'Gemini') {
    const text = await generateGemini(config, messages, { jsonMode, maxTokens, signal, onUsage,responseSchema,onDiagnostics,allowPartial });
    lastAIConnectionAt = new Date().toISOString();
    return text;
  }
  let response;
  try {
    response = await fetch(process.env.OPENAI_API_URL || 'https://api.openai.com/v1/chat/completions', { method: 'POST', signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.key}` }, body: JSON.stringify({ model: config.model, messages, ...(jsonMode && { response_format: { type: 'json_object' } }), max_completion_tokens: maxTokens, store: false }) });
  } catch (error) {
    // Do not return raw network/provider errors: they can contain request details.
    throw providerNetworkError(error.name === 'TimeoutError' || error.name === 'AbortError' ? 'OpenAI quá thời gian phản hồi. Hãy thử lại.' : 'Không thể kết nối OpenAI. Kiểm tra mạng của backend rồi thử lại.',error,signal);
  }
  if (!response.ok) {
    const reasons = { 400: 'Kiểm tra OPENAI_MODEL và định dạng yêu cầu.', 401: 'OPENAI_API_KEY không hợp lệ.', 403: 'Khóa không có quyền truy cập model/project.', 404: 'Không tìm thấy model hoặc endpoint.', 429: 'Đã hết hạn mức hoặc bị giới hạn tần suất. Kiểm tra tài khoản OpenAI.' };
    throw providerHTTPError(`OpenAI trả HTTP ${response.status}. ${reasons[response.status] || 'Dịch vụ chưa sẵn sàng. Hãy thử lại sau.'}`,response);
  }
  let data;
  try { data = await response.json(); } catch { throw new Error('OpenAI trả phản hồi không hợp lệ. Hãy thử lại.'); }
  const choice = data?.choices?.[0];
  if (choice?.message?.refusal) throw new Error('OpenAI không thể xử lý nội dung này. Hãy kiểm tra lại đề.');
  if (choice?.finish_reason === 'length') throw new Error('Phản hồi OpenAI bị cắt do giới hạn token. Hãy chia nhỏ đề hoặc chọn model phù hợp.');
  const text = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : '';
  if (!text) throw new Error('OpenAI trả nội dung rỗng. Hãy kiểm tra model và thử lại.');
  onUsage?.({inputTokens:data.usage?.prompt_tokens??null,outputTokens:data.usage?.completion_tokens??null,totalTokens:data.usage?.total_tokens??null});
  lastAIConnectionAt = new Date().toISOString();
  return text;
}

module.exports={aiConfig,generateAI,getLastAIConnectionAt:()=>lastAIConnectionAt};
