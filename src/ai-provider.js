'use strict';

function getAIConfig(options = {}) {
  const provider = String(process.env.AI_PROVIDER || 'openrouter').trim().toLowerCase();
  const baseUrl = String(process.env.AI_BASE_URL || (provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1')).trim().replace(/\/+$/, '');
  const apiKey = String(process.env.AI_API_KEY || (provider === 'openrouter' ? process.env.OPENROUTER_API_KEY : '') || (provider === 'openai' ? process.env.OPENAI_API_KEY : '') || '').trim();
  const model = String(options.model || (options.vision ? process.env.AI_VISION_MODEL : process.env.AI_MODEL) || (provider === 'openrouter' ? (options.vision ? '' : 'openrouter/free') : '')).trim();
  if (!apiKey) return { configured: false, provider, baseUrl, model };
  if (!model) return { configured: false, provider, baseUrl, model, error: 'AI_MODEL is not configured.' };
  let parsed;
  try { parsed = new URL(baseUrl); } catch { return { configured: false, provider, baseUrl, model, error: 'AI_BASE_URL must be a valid HTTPS URL.' }; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return { configured: false, provider, baseUrl, model, error: 'AI_BASE_URL must be a public HTTPS URL.' };
  return { configured: true, provider, baseUrl, apiKey, model };
}

function extractAIText(payload) {
  if (typeof payload?.output_text === 'string' && payload.output_text.trim()) return payload.output_text.trim();
  const parts = [];
  for (const item of Array.isArray(payload?.output) ? payload.output : []) {
    for (const content of Array.isArray(item?.content) ? item.content : []) {
      if (typeof content?.text === 'string') parts.push(content.text);
    }
  }
  return parts.join('\n').trim();
}

async function requestAIResponse(options = {}) {
  const config = getAIConfig({ vision: options.vision, model: options.model });
  if (!config.configured) throw new Error(config.error || 'AI provider is not configured.');
  const headers = { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json', accept: 'application/json' };
  if (config.provider === 'openrouter') {
    headers['HTTP-Referer'] = process.env.AI_HTTP_REFERER || process.env.WEBSITE_URL || 'https://wanna-cry-thanxiee.onrender.com';
    headers['X-Title'] = 'WANNA-CRY THANXIEE';
  }
  const response = await fetch(`${config.baseUrl}/responses`, {
    method: 'POST', headers,
    body: JSON.stringify({
      model: config.model,
      ...(options.instructions ? { instructions: String(options.instructions) } : {}),
      input: options.input,
      max_output_tokens: Number(options.maxOutputTokens || 700),
      ...(options.tools ? { tools: options.tools } : {}),
      ...(options.safetyIdentifier ? { safety_identifier: options.safetyIdentifier } : {})
    }),
    signal: options.signal || AbortSignal.timeout(Number(process.env.AI_REQUEST_TIMEOUT_MS || 30_000)),
    redirect: 'error'
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message || payload.message || `AI provider returned HTTP ${response.status}`);
  return { payload, text: extractAIText(payload), model: config.model, provider: config.provider };
}

function isAIConfigured(options = {}) { return getAIConfig(options).configured; }

module.exports = { getAIConfig, extractAIText, requestAIResponse, isAIConfigured };
