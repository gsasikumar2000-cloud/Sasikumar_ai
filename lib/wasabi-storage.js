import express from 'express';
import { randomUUID } from 'node:crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand
} from '@aws-sdk/client-s3';

let tableReady = null;

let s3Client = null;

function getS3Client() {
  if (!s3Client) {
    s3Client = new S3Client({
      region: process.env.WASABI_REGION,
      endpoint: process.env.WASABI_ENDPOINT,
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.WASABI_ACCESS_KEY_ID,
        secretAccessKey: process.env.WASABI_SECRET_ACCESS_KEY
      }
    });
  }
  return s3Client;
}

function getConfig() {
  const bucket = process.env.WASABI_BUCKET_NAME;
  const ready = bucket &&
    process.env.WASABI_REGION &&
    process.env.WASABI_ENDPOINT &&
    process.env.WASABI_ACCESS_KEY_ID &&
    process.env.WASABI_SECRET_ACCESS_KEY;

  return ready ? { bucket } : null;
}

async function ensureStorageTable(pool) {
  if (!tableReady) {
    tableReady = pool.query(`
      CREATE TABLE IF NOT EXISTS public.sk_storage_files (
        file_id UUID PRIMARY KEY,
        owner_id TEXT NOT NULL,
        object_key TEXT NOT NULL UNIQUE,
        file_name TEXT NOT NULL,
        content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
        size_bytes BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS sk_storage_files_owner_lookup
      ON public.sk_storage_files (owner_id, created_at DESC);
    `).then(() => true).catch(error => {
      tableReady = null;
      console.error('[Wasabi Storage] Table setup failed:', error.message);
      return false;
    });
  }

  return tableReady;
}

function safeFileName(value) {
  let name = String(value || 'file').slice(0, 300);

  try {
    name = decodeURIComponent(name);
  } catch {}

  name = name
    .replace(/[\/\\]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 180);

  return name || 'file';
}

export function registerWasabiRoutes(app, pool, auth) {
  if (!pool || !auth?.requireAuth) {
    console.warn('[Wasabi Storage] Routes not registered: database/auth unavailable.');
    return;
  }

  app.post(
    '/api/storage/upload',
    auth.requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '10mb' }),
    async (req, res) => {
      res.set('Cache-Control', 'no-store');

      const config = getConfig();
      if (!config) {
        return res.status(503).json({
          ok: false,
          message: 'Wasabi storage is not configured.'
        });
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({
          ok: false,
          message: 'Send a non-empty file as application/octet-stream.'
        });
      }

      const fileId = randomUUID();
      const ownerId = String(req.authUser.id);
      const fileName = safeFileName(req.get('x-file-name'));
      const objectKey = `users/${ownerId}/${fileId}`;

      try {
        if (!await ensureStorageTable(pool)) {
          return res.status(503).json({
            ok: false,
            message: 'Storage database is unavailable.'
          });
        }

        await getS3Client().send(new PutObjectCommand({
          Bucket: config.bucket,
          Key: objectKey,
          Body: req.body,
          ContentType: 'application/octet-stream'
        }));

        try {
          await pool.query(
            `INSERT INTO public.sk_storage_files
             (file_id, owner_id, object_key, file_name, content_type, size_bytes)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              fileId,
              ownerId,
              objectKey,
              fileName,
              'application/octet-stream',
              req.body.length
            ]
          );
        } catch (dbError) {
          await getS3Client().send(new DeleteObjectCommand({
            Bucket: config.bucket,
            Key: objectKey
          })).catch(() => {});
          throw dbError;
        }

        return res.status(201).json({
          ok: true,
          file: {
            id: fileId,
            name: fileName,
            size: req.body.length
          }
        });
      } catch (error) {
        console.error('[Wasabi Storage] Upload failed:', error.message);
        return res.status(500).json({
          ok: false,
          message: 'File upload failed.'
        });
      }
    }
  );

  app.get('/api/storage/files', auth.requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
      if (!await ensureStorageTable(pool)) {
        return res.status(503).json({ ok: false, message: 'Storage database unavailable.' });
      }

      const result = await pool.query(
        `SELECT file_id, file_name, size_bytes, created_at
         FROM public.sk_storage_files
         WHERE owner_id = $1
         ORDER BY created_at DESC
         LIMIT 100`,
        [String(req.authUser.id)]
      );

      return res.json({ ok: true, files: result.rows });
    } catch (error) {
      console.error('[Wasabi Storage] List failed:', error.message);
      return res.status(500).json({ ok: false, message: 'Unable to list files.' });
    }
  });

  app.get('/api/storage/:fileId', auth.requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');

    const config = getConfig();
    if (!config) {
      return res.status(503).json({ ok: false, message: 'Wasabi storage is not configured.' });
    }

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.fileId)) {
      return res.status(400).json({ ok: false, message: 'Invalid file ID.' });
    }

    try {
      if (!await ensureStorageTable(pool)) {
        return res.status(503).json({ ok: false, message: 'Storage database unavailable.' });
      }

      const result = await pool.query(
        `SELECT object_key, file_name, size_bytes
         FROM public.sk_storage_files
         WHERE file_id = $1 AND owner_id = $2
         LIMIT 1`,
        [req.params.fileId, String(req.authUser.id)]
      );

      if (!result.rows.length) {
        return res.status(404).json({ ok: false, message: 'File not found.' });
      }

      const file = result.rows[0];
      const object = await getS3Client().send(new GetObjectCommand({
        Bucket: config.bucket,
        Key: file.object_key
      }));

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(file.file_name)}`
      );
      res.setHeader('Content-Length', String(file.size_bytes));

      object.Body.pipe(res);
    } catch (error) {
      console.error('[Wasabi Storage] Download failed:', error.message);
      if (!res.headersSent) {
        return res.status(500).json({ ok: false, message: 'File download failed.' });
      }
      res.destroy(error);
    }
  });

  console.log('[Wasabi Storage] Private storage routes registered.');
}
