// Shared server-side proxy: the browser talks to /api/*, only this code talks to n8n.
// The n8n URL and secret live in Vercel Environment Variables and never reach the browser.

const hits = new Map(); // best-effort per-instance rate limit (resets when Vercel recycles the function)
const LIMIT = 30;        // requests
const WINDOW_MS = 60_000; // per minute, per IP

function rateLimited(ip) {
  const now = Date.now();
  const entry = hits.get(ip) || { count: 0, start: now };
  if (now - entry.start > WINDOW_MS) { entry.count = 0; entry.start = now; }
  entry.count += 1;
  hits.set(ip, entry);
  if (hits.size > 5000) hits.clear();
  return entry.count > LIMIT;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 10_000) throw new Error('too_large'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export function makeProxy({ webhookPath, allowedFields }) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return send(res, 405, { success: false, message: 'Method not allowed.' });
    }

    const base = (process.env.N8N_BASE_URL || '').replace(/\/+$/, '');
    const secret = process.env.N8N_WEBHOOK_SECRET;
    if (!base || !secret) {
      console.error('Missing N8N_BASE_URL or N8N_WEBHOOK_SECRET');
      return send(res, 500, { success: false, message: 'Service is not configured yet.' });
    }

    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
    if (rateLimited(ip)) return send(res, 429, { success: false, message: 'Too many requests. Please wait a minute and try again.' });

    let body;
    try { body = await readBody(req); } catch {
      return send(res, 400, { success: false, message: 'Invalid request body.' });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return send(res, 400, { success: false, message: 'Invalid request body.' });
    }

    // Forward only the fields this endpoint expects (n8n validates them fully).
    const clean = {};
    for (const k of allowedFields) if (body[k] !== undefined && body[k] !== null) clean[k] = body[k];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const r = await fetch(`${base}/webhook/${webhookPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-spendwise-key': secret,
          'ngrok-skip-browser-warning': 'true'
        },
        body: JSON.stringify(clean),
        signal: controller.signal
      });
      const text = await r.text();
      let data;
      try { data = JSON.parse(text); } catch { data = null; }

      if (!data || typeof data !== 'object') {
        console.error('n8n returned non-JSON', r.status, text.slice(0, 200));
        return send(res, 502, { success: false, message: 'The automation service returned an unexpected response.' });
      }
      if (r.status === 401 || r.status === 403) {
        console.error('n8n rejected the secret header');
        return send(res, 502, { success: false, message: 'The automation service rejected the request.' });
      }
      return send(res, r.ok || r.status === 400 ? r.status : 502, data);
    } catch (err) {
      const timeout = err.name === 'AbortError';
      console.error('n8n request failed', err.message);
      return send(res, timeout ? 504 : 502, {
        success: false,
        message: timeout ? 'The service took too long to respond. Please try again.' : 'We could not reach the service. Please try again shortly.'
      });
    } finally {
      clearTimeout(timer);
    }
  };
}
