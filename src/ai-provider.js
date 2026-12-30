'use strict';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

function getAIConfig(options = {}) {
  const provider = String(process.env.AI_PROVIDER || 'openrouter').trim().toLowerCase();
  const isGemini = ['gemini', 'google', 'google-gemini'].includes(provider);
  const configuredBaseUrl = String(process.env.AI_BASE_URL || '').trim().replace(/\/+$/, '');
  const baseUrl = isGemini ? (configuredBaseUrl && configuredBaseUrl !== 'https://openrouter.ai/api/v1' ? configuredBaseUrl : GEMINI_BASE_URL) : (configuredBaseUrl || (provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1'));
  const apiKey = String(isGemini ? (process.env.GEMINI_API_KEY || process.env.AI_API_KEY) : (process.env.AI_API_KEY || (provider === 'openrouter' ? process.env.OPENROUTER_API_KEY : '') || (provider === 'openai' ? process.env.OPENAI_API_KEY : '')) || '').trim();
  const model = String(options.model || (isGemini ? (options.vision ? (process.env.GEMINI_VISION_MODEL || process.env.AI_VISION_MODEL) : (process.env.GEMINI_MODEL || process.env.AI_MODEL)) : (options.vision ? process.env.AI_VISION_MODEL : process.env.AI_MODEL)) || (provider === 'openrouter' ? (options.vision ? '' : 'openrouter/free') : isGemini ? (options.vision ? '' : 'gemini-2.5-flash') : '')).trim();
  if (!['openrouter', 'openai', 'gemini', 'google', 'google-gemini'].includes(provider)) return { configured: false, provider, baseUrl, model, error: 'Unsupported AI_PROVIDER. Use openrouter, openai or gemini.' };
  if (!apiKey) return { configured: false, provider, baseUrl, model };
  if (!model) return { configured: false, provider, baseUrl, model, error: options.vision ? 'AI_VISION_MODEL or GEMINI_VISION_MODEL is not configured.' : 'AI_MODEL or GEMINI_MODEL is not configured.' };
  let parsed;
  try { parsed = new URL(baseUrl); } catch { return { configured: false, provider, baseUrl, model, error: 'AI_BASE_URL must be a valid HTTPS URL.' }; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return { configured: false, provider, baseUrl, model, error: 'AI_BASE_URL must be a public HTTPS URL.' };
  return { configured: true, provider: isGemini ? 'gemini' : provider, baseUrl, apiKey, model };
}

function extractAIText(payload) {
  if (typeof payload?.output_text === 'string' && payload.output_text.trim()) return payload.output_text.trim();
  const parts = [];
  for (const item of Array.isArray(payload?.output) ? payload.output : []) {
    for (const content of Array.isArray(item?.content) ? item.content : []) if (typeof content?.text === 'string') parts.push(content.text);
  }
  return parts.join('\n').trim();
}

function extractGeminiText(payload) {
  return (Array.isArray(payload?.candidates) ? payload.candidates : []).flatMap(candidate => Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []).filter(part => typeof part?.text === 'string').map(part => part.text).join('\n').trim();
}

function toGeminiContents(input) {
  const messages = Array.isArray(input) ? input : [{ role: 'user', content: String(input ?? '') }];
  return messages.map(message => {
    const role = message?.role === 'assistant' || message?.role === 'model' ? 'model' : 'user';
    const source = message?.content ?? message?.text ?? '';
    const contentParts = Array.isArray(source) ? source : [{ type: 'input_text', text: String(source) }];
    const parts = contentParts.map(part => {
      if (typeof part === 'string') return { text: part };
      if (typeof part?.text === 'string') return { text: part.text };
      if (part?.type === 'input_image' || part?.type === 'image_url') {
        const imageUrl = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
        const match = typeof imageUrl === 'string' && imageUrl.match(/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i);
        if (!match) throw new Error('Gemini image input must be a base64 data URL.');
        return { inlineData: { mimeType: match[1], data: match[2].replace(/\s/g, '') } };
      }
      throw new Error('Unsupported Gemini input content. Use text or a base64 image data URL.');
    });
    return { role, parts };
  }).filter(message => message.parts.length);
}

async function requestAIResponse(options = {}) {
  const config = getAIConfig({ vision: options.vision, model: options.model });
  if (!config.configured) throw new Error(config.error || 'AI provider is not configured.');
  const timeout = Number(process.env.AI_REQUEST_TIMEOUT_MS || 30000);
  if (config.provider === 'gemini') {
    if (options.tools?.length) throw new Error('Gemini function tools are not yet supported by this adapter.');
    const url = new URL(config.baseUrl + '/models/' + encodeURIComponent(config.model) + ':generateContent');
    url.searchParams.set('key', config.apiKey);
    const body = { contents: toGeminiContents(options.input), generationConfig: { maxOutputTokens: Number(options.maxOutputTokens || 700) }, ...(options.instructions ? { systemInstruction: { parts: [{ text: String(options.instructions) }] } } : {}) };
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: options.signal || AbortSignal.timeout(timeout), redirect: 'error' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error?.message || payload.message || 'Gemini returned HTTP ' + response.status);
    return { payload, text: extractGeminiText(payload), model: config.model, provider: config.provider };
  }
  const headers = { authorization: 'Bearer ' + config.apiKey, 'content-type': 'application/json', accept: 'application/json' };
  if (config.provider === 'openrouter') {
    headers['HTTP-Referer'] = process.env.AI_HTTP_REFERER || process.env.WEBSITE_URL || 'https://wanna-cry-thanxiee.onrender.com';
    headers['X-Title'] = 'WANNA-CRY THANXIEE';
  }
  const response = await fetch(config.baseUrl + '/responses', { method: 'POST', headers, body: JSON.stringify({ model: config.model, ...(options.instructions ? { instructions: String(options.instructions) } : {}), input: options.input, max_output_tokens: Number(options.maxOutputTokens || 700), ...(options.tools ? { tools: options.tools } : {}), ...(options.safetyIdentifier ? { safety_identifier: options.safetyIdentifier } : {}) }), signal: options.signal || AbortSignal.timeout(timeout), redirect: 'error' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message || payload.message || 'AI provider returned HTTP ' + response.status);
  return { payload, text: extractAIText(payload), model: config.model, provider: config.provider };
}

function isAIConfigured(options = {}) { return getAIConfig(options).configured; }
module.exports = { getAIConfig, extractAIText, extractGeminiText, toGeminiContents, requestAIResponse, isAIConfigured };
