'use strict';

const { createClient } = require('@supabase/supabase-js');

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
function safeSegment(value) {
  const segment = String(value || '').trim();
  if (!segment || segment === '.' || segment === '..' || !/^[a-zA-Z0-9._-]{1,120}$/.test(segment)) {
    throw new Error('Invalid storage path segment.');
  }
  return segment;
}
function hasAnyB2Setting() {
  return ['B2_ENDPOINT', 'B2_REGION', 'B2_BUCKET', 'B2_KEY_ID', 'B2_APPLICATION_KEY']
    .some(name => Boolean(process.env[name]));
}
function createB2Backup() {
  if (!hasAnyB2Setting()) return null;
  const endpoint = required('B2_ENDPOINT');
  const region = required('B2_REGION');
  const bucket = required('B2_BUCKET');
  const accessKeyId = required('B2_KEY_ID');
  const secretAccessKey = required('B2_APPLICATION_KEY');
  const parsed = new URL(endpoint);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('B2_ENDPOINT must be a plain HTTPS S3 endpoint URL.');
  }
  const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey }
  });
  return { client, bucket, PutObjectCommand, GetObjectCommand, DeleteObjectsCommand };
}
async function bodyToBuffer(body) {
  if (body && typeof body.transformToByteArray === 'function') return Buffer.from(await body.transformToByteArray());
  const chunks = [];
  for await (const chunk of body || []) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}
function createObjectStorage({ logger = null } = {}) {
  const db = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'thanxiee-assets';
  const backup = createB2Backup();
  const logBackupFailure = (operation, error) => {
    // Never log credentials or request payloads. Provider error messages can
    // include request metadata, so report only the operation and safe code.
    logger?.warn?.({ operation, code: error?.Code || error?.code || error?.name || 'unknown' }, 'Optional B2 object backup operation failed');
  };
  const objectPath = (sessionId, relativePath) => {
    const session = safeSegment(sessionId);
    const parts = String(relativePath || '').replace(/\\/g, '/').split('/').map(safeSegment);
    if (parts.length > 8) throw new Error('Storage paths may contain at most eight segments.');
    return `${session}/${parts.join('/')}`;
  };
  return {
    async upload(sessionId, relativePath, buffer, contentType, { upsert = false } = {}) {
      if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > 50 * 1024 * 1024) throw new Error('Upload must be a non-empty Buffer no larger than 50 MB.');
      if (!/^[\w.+-]+\/[\w.+-]+$/.test(String(contentType || ''))) throw new Error('A valid MIME content type is required.');
      const path = objectPath(sessionId, relativePath);
      const { error } = await db.storage.from(bucket).upload(path, buffer, { contentType, upsert, cacheControl: '3600' });
      if (error) throw new Error(`Supabase Storage upload failed: ${error.message}`);
      let backupStatus = backup ? 'pending' : 'not_configured';
      if (backup) {
        try {
          await backup.client.send(new backup.PutObjectCommand({ Bucket: backup.bucket, Key: path, Body: buffer, ContentType: contentType }));
          backupStatus = 'stored';
        } catch (error) { backupStatus = 'failed'; logBackupFailure('upload', error); }
      }
      return { bucket, path, size: buffer.length, contentType, backupStatus };
    },
    async download(sessionId, relativePath) {
      const path = objectPath(sessionId, relativePath);
      const { data, error } = await db.storage.from(bucket).download(path);
      if (!error && data) return Buffer.from(await data.arrayBuffer());
      if (backup) {
        try {
          const result = await backup.client.send(new backup.GetObjectCommand({ Bucket: backup.bucket, Key: path }));
          return await bodyToBuffer(result.Body);
        } catch (backupError) { logBackupFailure('download_fallback', backupError); }
      }
      throw new Error(`Supabase Storage download failed: ${error?.message || 'Object not found'}`);
    },
    async signedUrl(sessionId, relativePath, expiresIn = 300) {
      const path = objectPath(sessionId, relativePath);
      const ttl = Math.max(30, Math.min(Number(expiresIn) || 300, 3600));
      const { data, error } = await db.storage.from(bucket).createSignedUrl(path, ttl);
      if (error) throw new Error(`Supabase Storage signed URL failed: ${error.message}`);
      return data.signedUrl;
    },
    async remove(sessionId, relativePaths) {
      const requestedPaths = Array.isArray(relativePaths) ? relativePaths : [relativePaths];
      if (!requestedPaths.length || requestedPaths.length > 100 || requestedPaths.some(path => typeof path !== 'string')) throw new Error('Provide between 1 and 100 object paths to remove.');
      const paths = requestedPaths.map(path => objectPath(sessionId, path));
      const { error } = await db.storage.from(bucket).remove(paths);
      if (error) throw new Error(`Supabase Storage delete failed: ${error.message}`);
      if (backup) {
        try {
          await backup.client.send(new backup.DeleteObjectsCommand({
            Bucket: backup.bucket,
            Delete: { Objects: paths.map(Key => ({ Key })), Quiet: true }
          }));
        } catch (backupError) { logBackupFailure('delete', backupError); }
      }
      return paths.length;
    },
    backupEnabled: Boolean(backup)
  };
}

module.exports = { createObjectStorage, safeSegment };
