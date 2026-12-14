import express from 'express';
import { randomUUID } from 'node:crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand
} from '@aws-sdk/client-s3';

const MAX_VIDEO_SIZE = 50 * 1024 * 1024;
let tableReady = null;
let s3Client = null;
const uploadRates = new Map();

function config() {
  const {
    WASABI_REGION,
    WASABI_ENDPOINT,
    WASABI_ACCESS_KEY_ID,
    WASABI_SECRET_ACCESS_KEY,
    WASABI_BUCKET_NAME
  } = process.env;

  if (!WASABI_REGION || !WASABI_ENDPOINT ||
      !WASABI_ACCESS_KEY_ID || !WASABI_SECRET_ACCESS_KEY ||
      !WASABI_BUCKET_NAME) return null;

  return {
    bucket: WASABI_BUCKET_NAME,
    client: s3Client ||= new S3Client({
      region: WASABI_REGION,
      endpoint: WASABI_ENDPOINT,
      forcePathStyle: true,
      credentials: {
        accessKeyId: WASABI_ACCESS_KEY_ID,
        secretAccessKey: WASABI_SECRET_ACCESS_KEY
      }
    })
  };
}

async function ensureTable(pool) {
  if (!tableReady) {
    tableReady = pool.query(`
      CREATE TABLE IF NOT EXISTS public.sk_world_cooking_videos (
        video_id UUID PRIMARY KEY,
        owner_id TEXT NOT NULL,
        object_key TEXT NOT NULL UNIQUE,
        file_name TEXT NOT NULL,
        size_bytes BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS sk_world_cooking_videos_owner
      ON public.sk_world_cooking_videos(owner_id, created_at DESC);
    `).then(() => true).catch(error => {
      tableReady = null;
      console.error('[World Cooking Video] DB setup:', error.message);
      return false;
    });
  }
  return tableReady;
}

function safeName(value) {
  let name = String(value || 'cooking-video.mp4');
  try { name = decodeURIComponent(name); } catch {}
  name = name.replace(/[\/\\]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim().slice(0, 150);
  return /\.mp4$/i.test(name) ? name : `${name}.mp4`;
}

function validMp4(buffer) {
  return Buffer.isBuffer(buffer) &&
    buffer.length >= 12 &&
    buffer.length <= MAX_VIDEO_SIZE &&
    buffer.toString('ascii', 4, 8) === 'ftyp';
}

function parseRange(value, size) {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return false;

  let start;
  let end;

  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!suffix) return false;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }

  if (!Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 || end < start || start >= size) return false;

  return { start, end: Math.min(end, size - 1) };
}

function setPrivateHeaders(res) {
  res.set({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes'
  });
}

export function registerWorldCookingVideoRoutes(app, pool, auth) {
  if (!pool || !auth?.requireAuth) {
    console.warn('[World Cooking Video] Auth/database unavailable.');
    return;
  }

  app.post(
    '/api/world-cooking/videos/upload',
    auth.requireAuth,
    express.raw({
      type: 'application/octet-stream',
      limit: '50mb'
    }),
    async (req, res) => {
      setPrivateHeaders(res);

      const storage = config();
      if (!storage) {
        return res.status(503).json({
          ok: false, message: 'Wasabi storage is not configured.'
        });
      }

      if (!validMp4(req.body)) {
        return res.status(400).json({
          ok: false,
          message: 'Valid MP4 file required. Maximum size is 50 MB.'
        });
      }

      const ownerId = String(req.authUser.id);
      const now = Date.now();
      const previous = uploadRates.get(ownerId);

      if (previous && now - previous.time < 60000 && previous.count >= 3) {
        return res.status(429).json({
          ok: false, message: 'Upload limit reached. Try again later.'
        });
      }

      if (!previous || now - previous.time >= 60000) {
        uploadRates.set(ownerId, { time: now, count: 1 });
      } else {
        previous.count++;
      }

      const videoId = randomUUID();
      const fileName = safeName(req.get('x-file-name'));
      const objectKey = `world-cooking/users/${ownerId}/${videoId}.mp4`;

      try {
        if (!await ensureTable(pool)) {
          return res.status(503).json({
            ok: false, message: 'Video database unavailable.'
          });
        }

        await storage.client.send(new PutObjectCommand({
          Bucket: storage.bucket,
          Key: objectKey,
          Body: req.body,
          ContentType: 'video/mp4'
        }));

        try {
          await pool.query(
            `INSERT INTO public.sk_world_cooking_videos
             (video_id, owner_id, object_key, file_name, size_bytes)
             VALUES ($1, $2, $3, $4, $5)`,
            [videoId, ownerId, objectKey, fileName, req.body.length]
          );
        } catch (error) {
          console.error('[World Cooking Video] Metadata insert:', error.message);
          throw error;
        }

        return res.status(201).json({
          ok: true,
          video: {
            id: videoId,
            name: fileName,
            size: req.body.length
          }
        });
      } catch (error) {
        console.error('[World Cooking Video] Upload:', error.message);
        return res.status(500).json({
          ok: false, message: 'Video upload failed.'
        });
      }
    }
  );

  app.get('/api/world-cooking/videos', auth.requireAuth, async (req, res) => {
    setPrivateHeaders(res);
    try {
      if (!await ensureTable(pool)) {
        return res.status(503).json({ ok: false, message: 'Database unavailable.' });
      }

      const result = await pool.query(
        `SELECT video_id, file_name, size_bytes, created_at
         FROM public.sk_world_cooking_videos
         WHERE owner_id = $1
         ORDER BY created_at DESC LIMIT 100`,
        [String(req.authUser.id)]
      );

      return res.json({ ok: true, videos: result.rows });
    } catch (error) {
      console.error('[World Cooking Video] List:', error.message);
      return res.status(500).json({ ok: false, message: 'Unable to list videos.' });
    }
  });

  async function serveVideo(req, res, download) {
    setPrivateHeaders(res);
    res.set('Content-Type', 'video/mp4');

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id)) {
      return res.status(400).json({ ok: false, message: 'Invalid video ID.' });
    }

    const storage = config();
    if (!storage) {
      return res.status(503).json({ ok: false, message: 'Wasabi unavailable.' });
    }

    try {
      if (!await ensureTable(pool)) {
        return res.status(503).json({ ok: false, message: 'Database unavailable.' });
      }

      const result = await pool.query(
        `SELECT object_key, file_name, size_bytes
         FROM public.sk_world_cooking_videos
         WHERE video_id = $1 AND owner_id = $2 LIMIT 1`,
        [req.params.id, String(req.authUser.id)]
      );

      if (!result.rows.length) {
        return res.status(404).json({ ok: false, message: 'Video not found.' });
      }

      const file = result.rows[0];
      const size = Number(file.size_bytes);

      if (download) {
        res.set('Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(file.file_name)}`);
      } else {
        res.set('Content-Disposition', 'inline');
      }

      const range = download ? null : parseRange(req.get('range'), size);

      if (range === false) {
        res.set('Content-Range', `bytes */${size}`);
        return res.status(416).end();
      }

      const command = {
        Bucket: storage.bucket,
        Key: file.object_key
      };

      if (range) {
        command.Range = `bytes=${range.start}-${range.end}`;
      }

      const object = await storage.client.send(new GetObjectCommand(command));

      if (range) {
        res.status(206);
        res.set('Content-Range',
          object.ContentRange || `bytes ${range.start}-${range.end}/${size}`);
      } else {
        res.status(200);
      }

      res.set('Content-Length', String(object.ContentLength ?? (
        range ? range.end - range.start + 1 : size
      )));

      object.Body.on('error', error => {
        console.error('[World Cooking Video] Stream:', error.message);
        if (!res.headersSent) res.status(500).end();
        else res.destroy(error);
      });
      object.Body.pipe(res);
    } catch (error) {
      console.error('[World Cooking Video] Delivery:', error.message);
      if (!res.headersSent) {
        return res.status(500).json({ ok: false, message: 'Video delivery failed.' });
      }
      res.destroy(error);
    }
  }

  app.get('/api/world-cooking/videos/:id/stream', auth.requireAuth,
    (req, res) => serveVideo(req, res, false));

  app.get('/api/world-cooking/videos/:id/download', auth.requireAuth,
    (req, res) => serveVideo(req, res, true));

  console.log('[World Cooking Video] Private MP4 routes registered.');
}
