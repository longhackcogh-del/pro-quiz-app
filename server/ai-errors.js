function parseRetryAfter(value,now=Date.now()){
  if(typeof value!=='string'||!value.trim())return null;
  const milliseconds=/^\d+(?:\.\d+)?$/.test(value.trim())?Number(value)*1000:Date.parse(value)-now;
  return Number.isFinite(milliseconds)&&milliseconds<=Number.MAX_SAFE_INTEGER?Math.max(0,Math.ceil(milliseconds)):null;
}
function providerHTTPError(message,response){
  return Object.assign(new Error(message),{code:'PROVIDER_HTTP_ERROR',httpStatus:response.status,retryAfterMs:parseRetryAfter(response.headers.get('retry-after'))});
}
function providerNetworkError(message,error,signal){
  return Object.assign(new Error(message),{code:signal?.aborted?'AI_CANCELLED':error.name==='TimeoutError'||error.name==='AbortError'?'AI_TIMEOUT':'AI_NETWORK_ERROR'});
}
module.exports={parseRetryAfter,providerHTTPError,providerNetworkError};
