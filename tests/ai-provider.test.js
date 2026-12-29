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
