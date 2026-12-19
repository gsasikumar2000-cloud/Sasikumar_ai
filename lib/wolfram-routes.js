import { timingSafeEqual } from 'node:crypto';

const requestWindows = new Map();
const WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 20;
const MAX_INPUT_LENGTH = 300;
const REQUEST_TIMEOUT_MS = 12000;

function validBearerToken(req) {
  const expectedToken = String(process.env.SK_KNOWLEDGE_TOKEN || '').trim();
  const suppliedToken = String(req.get('authorization') || '')
    .match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '';

  if (!expectedToken || !suppliedToken) return false;

  const expected = Buffer.from(expectedToken, 'utf8');
  const supplied = Buffer.from(suppliedToken, 'utf8');

  return expected.length === supplied.length &&
    timingSafeEqual(expected, supplied);
}

function allowRequest(ip) {
  const now = Date.now();
  let entry = requestWindows.get(ip);

  if (!entry || now - entry.startedAt >= WINDOW_MS) {
    entry = { startedAt: now, count: 0 };
  }

  if (entry.count >= MAX_REQUESTS) {
    requestWindows.set(ip, entry);
    return false;
  }

  entry.count++;
  requestWindows.set(ip, entry);

  if (requestWindows.size > 10000) {
    for (const [key, value] of requestWindows) {
      if (now - value.startedAt >= WINDOW_MS) {
        requestWindows.delete(key);
      }
    }
  }

  return true;
}

export function registerWolframRoutes(app) {
  if (!app) throw new Error('Express app is required');

  app.post('/api/wolfram/query', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    if (!process.env.SK_KNOWLEDGE_TOKEN) {
      return res.status(503).json({
        ok: false,
        error: 'API authentication is not configured.'
      });
    }

    if (!validBearerToken(req)) {
      return res.status(401).json({
        ok: false,
        error: 'Unauthorized.'
      });
    }

    const appId = String(process.env.WOLFRAM_APP_ID || '').trim();

    if (!appId) {
      return res.status(503).json({
        ok: false,
        error: 'Wolfram API is not configured.'
      });
    }

    const input = String(req.body?.input || '').trim();

    if (!input) {
      return res.status(400).json({
        ok: false,
        error: 'Please provide an input.'
      });
    }

    if (input.length > MAX_INPUT_LENGTH) {
      return res.status(400).json({
        ok: false,
        error: `Input must not exceed ${MAX_INPUT_LENGTH} characters.`
      });
    }

    if (!allowRequest(req.ip || 'unknown')) {
      return res.status(429).json({
        ok: false,
        error: 'Rate limit exceeded. Try again later.'
      });
    }

    try {
      const params = new URLSearchParams({
        appid: appId,
        input,
        output: 'json'
      });

      const response = await fetch(
        'https://api.wolframalpha.com/v2/query?' + params.toString(),
        { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }
      );

      if (!response.ok) {
        return res.status(502).json({
          ok: false,
          error: 'Wolfram service returned an error.',
          upstreamStatus: response.status
        });
      }

      const data = await response.json();
      const result = data?.queryresult;

      if (!result) {
        return res.status(502).json({
          ok: false,
          error: 'Invalid response from Wolfram.'
        });
      }

      const pods = (result.pods || []).map(pod => ({
        title: String(pod.title || ''),
        text: (pod.subpods || [])
          .map(item => String(item.plaintext || ''))
          .filter(Boolean)
      }));

      return res.status(result.success ? 200 : 422).json({
        ok: Boolean(result.success),
        input,
        interpretation: result.didyoumeans?.[0]?.val || null,
        pods
      });
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' ||
        error?.name === 'AbortError';

      return res.status(timedOut ? 504 : 502).json({
        ok: false,
        error: timedOut
          ? 'Wolfram request timed out.'
          : 'Unable to contact Wolfram service.'
      });
    }
  });

  console.log('[Wolfram] Full Results API route registered');
}
