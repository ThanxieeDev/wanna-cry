'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getAIConfig, extractAIText } = require('../src/ai-provider');

test('OpenRouter free text and vision defaults are selected', () => {
  const keys = ['AI_PROVIDER','AI_BASE_URL','AI_API_KEY','AI_MODEL','AI_VISION_MODEL','OPENROUTER_API_KEY','OPENAI_API_KEY']; const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try {
    delete process.env.AI_API_KEY; delete process.env.OPENROUTER_API_KEY; delete process.env.OPENAI_API_KEY;
    process.env.AI_PROVIDER = 'openrouter'; process.env.AI_BASE_URL = 'https://openrouter.ai/api/v1';
    process.env.AI_MODEL = 'openrouter/free'; process.env.AI_VISION_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
    process.env.AI_API_KEY = 'test-key';
    assert.equal(getAIConfig().model, 'openrouter/free');
    assert.equal(getAIConfig({ vision: true }).model, 'nvidia/nemotron-3.5-super-vl:free');
    assert.equal(getAIConfig().configured, true);
  } finally { for (const k of keys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
});

test('AI provider refuses non-HTTPS endpoints', () => {
  const keys = ['AI_PROVIDER','AI_BASE_URL','AI_API_KEY','AI_MODEL','AI_VISION_MODEL','OPENROUTER_API_KEY','OPENAI_API_KEY']; const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try {
    process.env.AI_API_KEY = 'test-key'; process.env.AI_BASE_URL = 'http://localhost:8080/v1'; process.env.AI_MODEL = 'openrouter/free';
    assert.equal(getAIConfig().configured, false);
  } finally { for (const k of keys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
});

test('Responses API text is extracted from both output_text and output content', () => {
  assert.equal(extractAIText({ output_text: ' hello ' }), 'hello');
  assert.equal(extractAIText({ output: [{ content: [{ text: 'first' }, { text: 'second' }] }] }), 'first\nsecond');
});


test('AI vision stays disabled until an explicit vision model is configured', () => {
  const keys = ['AI_PROVIDER','AI_BASE_URL','AI_API_KEY','AI_MODEL','AI_VISION_MODEL','OPENROUTER_API_KEY','OPENAI_API_KEY']; const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try {
    process.env.AI_PROVIDER = 'openrouter'; process.env.AI_BASE_URL = 'https://openrouter.ai/api/v1';
    process.env.AI_API_KEY = 'test-key'; process.env.AI_MODEL = 'openrouter/free'; delete process.env.AI_VISION_MODEL;
    assert.equal(getAIConfig().configured, true);
    assert.equal(getAIConfig({ vision: true }).configured, false);
  } finally { for (const k of keys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
});

test('Gemini provider selects its key and configurable text/vision models', () => {
  const keys = ['AI_PROVIDER','AI_BASE_URL','AI_API_KEY','AI_MODEL','AI_VISION_MODEL','GEMINI_API_KEY','GEMINI_MODEL','GEMINI_VISION_MODEL']; const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try {
    process.env.AI_PROVIDER = 'gemini'; process.env.GEMINI_API_KEY = 'gemini-test-key'; process.env.GEMINI_MODEL = 'gemini-test-text'; process.env.GEMINI_VISION_MODEL = 'gemini-test-vision';
    delete process.env.AI_API_KEY; delete process.env.AI_MODEL; delete process.env.AI_VISION_MODEL; delete process.env.AI_BASE_URL;
    assert.equal(getAIConfig().provider, 'gemini'); assert.equal(getAIConfig().model, 'gemini-test-text');
    assert.equal(getAIConfig().baseUrl, 'https://generativelanguage.googleapis.com/v1beta'); assert.equal(getAIConfig({ vision: true }).model, 'gemini-test-vision');
    assert.equal(getAIConfig().configured, true);
  } finally { for (const k of keys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
});

test('Gemini text and image inputs are converted to GenerateContent parts', () => {
  const { toGeminiContents, extractGeminiText } = require('../src/ai-provider');
  const contents = toGeminiContents([{ role: 'user', content: [{ type: 'input_text', text: 'What is shown?' }, { type: 'input_image', image_url: 'data:image/png;base64,aGVsbG8=' }] }]);
  assert.deepEqual(contents, [{ role: 'user', parts: [{ text: 'What is shown?' }, { inlineData: { mimeType: 'image/png', data: 'aGVsbG8=' } }] }]);
  assert.equal(extractGeminiText({ candidates: [{ content: { parts: [{ text: 'Gemini ' }, { text: 'answer' }] } }] }), 'Gemini \nanswer');
});

test('Gemini adapter rejects non-data image URLs instead of silently dropping them', () => {
  const { toGeminiContents } = require('../src/ai-provider');
  assert.throws(() => toGeminiContents([{ role: 'user', content: [{ type: 'input_image', image_url: 'https://example.com/image.jpg' }] }]), /base64 data URL/);
});

test('Gemini-specific settings take priority over retained OpenRouter defaults', () => {
  const keys = ['AI_PROVIDER','AI_BASE_URL','AI_API_KEY','AI_MODEL','AI_VISION_MODEL','GEMINI_API_KEY','GEMINI_MODEL','GEMINI_VISION_MODEL']; const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try {
    process.env.AI_PROVIDER = 'gemini'; process.env.AI_BASE_URL = 'https://openrouter.ai/api/v1'; process.env.AI_API_KEY = 'old-openrouter-key';
    process.env.AI_MODEL = 'openrouter/free'; process.env.GEMINI_API_KEY = 'gemini-private-key'; process.env.GEMINI_MODEL = 'gemini-flash-configured';
    delete process.env.GEMINI_VISION_MODEL; delete process.env.AI_VISION_MODEL;
    const config = getAIConfig();
    assert.equal(config.apiKey, 'gemini-private-key'); assert.equal(config.baseUrl, 'https://generativelanguage.googleapis.com/v1beta');
    assert.equal(config.model, 'gemini-flash-configured'); assert.equal(getAIConfig({ vision: true }).configured, false);
  } finally { for (const k of keys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
});
