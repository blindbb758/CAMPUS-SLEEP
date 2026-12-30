import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const MOODS = new Set(['hug', 'study', 'friend', 'night', 'home', 'joy']);
const REPORT_REASONS = new Set(['harassment', 'spam', 'self_harm', 'privacy', 'other']);

export class ApiError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

const sha256 = value => createHash('sha256').update(String(value), 'utf8').digest();
const sha256Hex = value => createHash('sha256').update(String(value), 'utf8').digest('hex');
const hexToBuffer = value => Buffer.from(String(value), 'hex');

function sameHash(leftBuffer, rightHex) {
  try {
    const right = hexToBuffer(rightHex);
    return leftBuffer.length === right.length && timingSafeEqual(leftBuffer, right);
  } catch (_) { return false; }
}

function sendJson(res, status, data, headers = {}) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

async function readJson(req, maxBytes = 32768) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new ApiError(413, 'payload_too_large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch (_) { throw new ApiError(400, 'invalid_json'); }
}

function createRateLimiter() {
  const buckets = new Map();
  return function allow(key, limit, windowMs) {
    const now = Date.now();
    const recent = (buckets.get(key) || []).filter(timestamp => now - timestamp < windowMs);
    if (recent.length >= limit) { buckets.set(key, recent); return false; }
    recent.push(now); buckets.set(key, recent);
    if (buckets.size > 5000) for (const [bucketKey, values] of buckets) if (!values.length || now - values[values.length - 1] > 3600000) buckets.delete(bucketKey);
    return true;
  };
}

export function handlePilotApiFactory({ store, inviteCodes = [], adminToken = '', limits = {} }) {
  const inviteHashes = inviteCodes.map(sha256Hex);
  const adminHash = adminToken ? sha256Hex(adminToken) : '';
  const allow = createRateLimiter();
  const lim = {
    join: limits.join || [10, 10 * 60_000], post: limits.post || [6, 60_000], reply: limits.reply || [12, 60_000],
    hug: limits.hug || [60, 60_000], report: limits.report || [10, 60 * 60_000], admin: limits.admin || [120, 60_000]
  };

  function enforce(bucket, limitPair) {
    if (!allow(bucket, limitPair[0], limitPair[1])) throw new ApiError(429, 'rate_limited');
  }
  function authUser(req) {
    const header = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) throw new ApiError(401, 'unauthorized');
    const user = store.findUserByTokenHash(sha256Hex(match[1].trim()));
    if (!user) throw new ApiError(401, 'unauthorized');
    return user;
  }
  function authAdmin(req) {
    if (!adminHash) throw new ApiError(503, 'admin_not_configured');
    const supplied = req.headers['x-admin-token'] || '';
    if (!supplied || !sameHash(sha256(String(supplied)), adminHash)) throw new ApiError(401, 'unauthorized');
  }

  return async function handlePilotApi(req, res) {
    let pathname;
    try { pathname = new URL(req.url || '/', 'http://localhost').pathname; } catch (_) { return false; }
    if (!pathname.startsWith('/api/')) return false;
    const method = req.method || 'GET';
    const ip = req.socket.remoteAddress || 'unknown';
    try {
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, { ok: true, service: 'campus-sleep-pilot', sharedTree: true, inviteConfigured: inviteHashes.length > 0, time: new Date().toISOString() });
        return true;
      }

      if (pathname === '/api/tree/join' && method === 'POST') {
        enforce(`join:${ip}`, lim.join);
        if (!inviteHashes.length) throw new ApiError(503, 'pilot_not_configured');
        const body = await readJson(req);
        const suppliedCode = typeof body.inviteCode === 'string' ? body.inviteCode.trim() : '';
        if (!suppliedCode || suppliedCode.length > 200) throw new ApiError(403, 'invalid_invite');
        const suppliedHash = sha256(suppliedCode);
        if (!inviteHashes.some(hash => sameHash(suppliedHash, hash))) throw new ApiError(403, 'invalid_invite');
        const token = randomBytes(32).toString('base64url');
        const user = store.createUser(sha256Hex(token), body.locale === 'en' ? 'en' : 'zh');
        sendJson(res, 201, { ok: true, token, user });
        return true;
      }

      if (pathname === '/api/tree/me' && method === 'GET') {
        const user = authUser(req);
        sendJson(res, 200, { user });
        return true;
      }

      if (pathname === '/api/tree/posts' && method === 'GET') {
        const user = authUser(req);
        sendJson(res, 200, { posts: store.listPosts(user.id), serverTime: new Date().toISOString() });
        return true;
      }

      if (pathname === '/api/tree/posts' && method === 'POST') {
        const user = authUser(req);
        enforce(`post:${user.id}`, lim.post);
        const body = await readJson(req);
        const content = typeof body.content === 'string' ? body.content.trim() : '';
        const mood = typeof body.mood === 'string' ? body.mood : '';
        if (!MOODS.has(mood)) throw new ApiError(400, 'invalid_mood');
        if (content.length < 2 || content.length > 500) throw new ApiError(400, 'invalid_content_length');
        const post = store.createPost(user.id, mood, content);
        sendJson(res, 201, { ok: true, post });
        return true;
      }

      let match = /^\/api\/tree\/posts\/([a-f0-9-]+)\/replies$/.exec(pathname);
      if (match && method === 'POST') {
        const user = authUser(req); enforce(`reply:${user.id}`, lim.reply);
        const body = await readJson(req);
        const content = typeof body.content === 'string' ? body.content.trim() : '';
        if (content.length < 2 || content.length > 300) throw new ApiError(400, 'invalid_content_length');
        const result = store.createReply(user.id, match[1], content);
        if (result.error === 'not_found') throw new ApiError(404, 'not_found');
        if (result.error === 'cannot_reply_to_own') throw new ApiError(409, 'cannot_reply_to_own');
        sendJson(res, 201, { ok: true, reply: result });
        return true;
      }

      match = /^\/api\/tree\/posts\/([a-f0-9-]+)\/hugs$/.exec(pathname);
      if (match && method === 'POST') {
        const user = authUser(req); enforce(`hug:${user.id}`, lim.hug);
        const result = store.addHug(user.id, match[1]);
        if (result.error === 'not_found') throw new ApiError(404, 'not_found');
        if (result.error === 'cannot_hug_own') throw new ApiError(409, 'cannot_hug_own');
        sendJson(res, 200, { ok: true, ...result });
        return true;
      }

      match = /^\/api\/tree\/posts\/([a-f0-9-]+)$/.exec(pathname);
      if (match && method === 'DELETE') {
        const user = authUser(req);
        if (!store.deletePost(user.id, match[1])) throw new ApiError(404, 'not_found');
        sendJson(res, 200, { ok: true });
        return true;
      }

      match = /^\/api\/tree\/replies\/([a-f0-9-]+)$/.exec(pathname);
      if (match && method === 'DELETE') {
        const user = authUser(req);
        if (!store.deleteReply(user.id, match[1])) throw new ApiError(404, 'not_found');
        sendJson(res, 200, { ok: true });
        return true;
      }

      match = /^\/api\/tree\/posts\/([a-f0-9-]+)\/report$/.exec(pathname);
      if (match && method === 'POST') {
        const user = authUser(req); enforce(`report:${user.id}`, lim.report);
        const body = await readJson(req);
        const targetType = body.targetType === 'reply' ? 'reply' : 'post';
        const targetId = targetType === 'reply' && typeof body.replyId === 'string' ? body.replyId : match[1];
        if (!/^[a-f0-9-]+$/.test(targetId)) throw new ApiError(400, 'invalid_target');
        const reason = REPORT_REASONS.has(body.reason) ? body.reason : 'other';
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';
        const result = store.addReport(user.id, targetType, targetId, reason, note);
        if (result.error === 'not_found') throw new ApiError(404, 'not_found');
        if (result.error === 'cannot_report_own') throw new ApiError(409, 'cannot_report_own');
        sendJson(res, 201, { ok: true, ...result });
        return true;
      }

      if (pathname === '/api/admin/reports' && method === 'GET') {
        authAdmin(req); enforce(`admin:${ip}`, lim.admin);
        sendJson(res, 200, { reports: store.listReports() });
        return true;
      }

      match = /^\/api\/admin\/posts\/([a-f0-9-]+)\/moderate$/.exec(pathname);
      if (match && method === 'POST') {
        authAdmin(req); enforce(`admin:${ip}`, lim.admin);
        const body = await readJson(req);
        if (!['hide', 'restore'].includes(body.action)) throw new ApiError(400, 'invalid_action');
        if (!store.moderatePost(match[1], body.action)) throw new ApiError(404, 'not_found');
        sendJson(res, 200, { ok: true });
        return true;
      }

      throw new ApiError(404, 'not_found');
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 500;
      const code = error instanceof ApiError ? error.code : 'internal_error';
      if (status >= 500) console.error('Pilot API error:', error);
      sendJson(res, status, { ok: false, error: code });
      return true;
    }
  };
}
