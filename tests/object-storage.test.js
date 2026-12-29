'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;

function loadWithSupabaseMock() {
  const calls = [];
  const previousLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === '@aws-sdk/client-s3' && parent?.filename?.endsWith('/src/storage/object-storage.js')) {
      class Command { constructor(input) { this.input = input; } }
      class S3Client { constructor(config) { calls.push(['s3Client', config]); } async send(command) { calls.push(['s3Send', command.constructor.name, command.input]); if (command.constructor.name === 'GetObjectCommand') return { Body: { transformToByteArray: async () => Buffer.from('backup-copy') } }; return {}; } }
      return { S3Client, PutObjectCommand: class PutObjectCommand extends Command {}, GetObjectCommand: class GetObjectCommand extends Command {}, DeleteObjectsCommand: class DeleteObjectsCommand extends Command {} };
    }
    if (request === '@supabase/supabase-js' && parent?.filename?.endsWith('/src/storage/object-storage.js')) {
      return {
        createClient: (url, key, options) => {
          calls.push(['createClient', url, key, options]);
          return {
            storage: {
              from(bucket) {
                return {
                  async upload(path, buffer, options) { calls.push(['upload', bucket, path, buffer.length, options]); return { error: null }; },
                  async download(path) { calls.push(['download', bucket, path]); return { data: null, error: { message: 'mock primary unavailable' } }; },
                  async createSignedUrl(path, ttl) { calls.push(['signedUrl', bucket, path, ttl]); return { data: { signedUrl: `https://storage.example/${path}?ttl=${ttl}` }, error: null }; },
                  async remove(paths) { calls.push(['remove', bucket, paths]); return { error: null }; }
                };
              }
            }
          };
        }
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  delete require.cache[require.resolve('../src/storage/object-storage')];
  const module = require('../src/storage/object-storage');
  return { ...module, calls, restore: () => { Module._load = previousLoad; } };
}

test('object storage scopes uploads and signed URLs to a paired WhatsApp session', async () => {
  const old = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-test-key';
  let restore;
  try {
    const loaded = loadWithSupabaseMock();
    const { createObjectStorage, calls } = loaded;
    restore = loaded.restore;
    const storage = createObjectStorage();
    const uploaded = await storage.upload('wa_account_123', 'saved/photo.png', Buffer.from('image'), 'image/png');
    assert.equal(uploaded.path, 'wa_account_123/saved/photo.png');
    const signed = await storage.signedUrl('wa_account_123', 'saved/photo.png', 3600);
    assert.equal(signed, 'https://storage.example/wa_account_123/saved/photo.png?ttl=3600');
    assert.deepEqual(calls.filter(row => row[0] === 'signedUrl')[0].slice(1), ['thanxiee-assets', 'wa_account_123/saved/photo.png', 3600]);
  } finally {
    restore?.();
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = old.key;
  }
});

test('object storage remove accepts a single path and batches while rejecting traversal', async () => {
  const old = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-test-key';
  let restore;
  try {
    const loaded = loadWithSupabaseMock();
    const { createObjectStorage, calls } = loaded;
    restore = loaded.restore;
    const storage = createObjectStorage();
    assert.equal(await storage.remove('wa_account_123', 'stickers/a.webp'), 1);
    assert.equal(await storage.remove('wa_account_123', ['stickers/b.webp', 'stickers/c.webp']), 2);
    await assert.rejects(() => storage.remove('wa_account_123', '../secrets.env'), /Invalid storage path segment/);
    const removes = calls.filter(row => row[0] === 'remove');
    assert.deepEqual(removes[0][2], ['wa_account_123/stickers/a.webp']);
    assert.deepEqual(removes[1][2], ['wa_account_123/stickers/b.webp', 'wa_account_123/stickers/c.webp']);
  } finally {
    restore?.();
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = old.key;
  }
});


test('optional Backblaze B2 mirror receives session-scoped object copies', async () => {
  const names = ['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','B2_ENDPOINT','B2_REGION','B2_BUCKET','B2_KEY_ID','B2_APPLICATION_KEY'];
  const old = Object.fromEntries(names.map(name => [name, process.env[name]]));
  Object.assign(process.env, {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key',
    B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
    B2_REGION: 'us-east-005', B2_BUCKET: 'thanxiee-test',
    B2_KEY_ID: 'test-key-id', B2_APPLICATION_KEY: 'test-application-key'
  });
  let restore;
  try {
    const loaded = loadWithSupabaseMock();
    const { createObjectStorage, calls } = loaded;
    restore = loaded.restore;
    const storage = createObjectStorage();
    assert.equal(storage.backupEnabled, true);
    const result = await storage.upload('wa_account_123', 'media/a.png', Buffer.from('image'), 'image/png');
    assert.equal(result.backupStatus, 'stored');
    assert.ok(calls.some(row => row[0] === 's3Send' && row[1] === 'PutObjectCommand' && row[2].Key === 'wa_account_123/media/a.png'));
    const downloaded = await storage.download('wa_account_123', 'media/a.png');
    assert.equal(downloaded.toString(), 'backup-copy');
    await storage.remove('wa_account_123', 'media/a.png');
    assert.ok(calls.some(row => row[0] === 's3Send' && row[1] === 'DeleteObjectsCommand'));
  } finally {
    restore?.();
    for (const name of names) { if (old[name] === undefined) delete process.env[name]; else process.env[name] = old[name]; }
  }
});
