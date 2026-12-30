import { DatabaseSync } from 'node:sqlite';
import { randomInt, randomUUID } from 'node:crypto';

const ALIASES = {
  zh: ['路过的云朵', '借宿的月光', '安静的银杏叶', '晚归的纸飞机', '趴在窗边的猫', '散步的晚风', '藏在书页里的花', '听湖水的石头', '守夜的小灯', '刚落下的小雨'],
  en: ['A passing cloud', 'Moonlight stopping by', 'A quiet ginkgo leaf', 'A paper plane heading home', 'A cat by the window', 'A wandering evening breeze', 'A flower between pages', 'A stone listening to the lake', 'A small night light', 'A gentle falling rain']
};

const nowIso = () => new Date().toISOString();

export function createPilotStore(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      alias TEXT NOT NULL,
      tone INTEGER NOT NULL,
      locale TEXT NOT NULL DEFAULT 'zh',
      role TEXT NOT NULL DEFAULT 'member',
      created_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      mood TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      hidden_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_posts_feed ON posts(deleted_at, hidden_at, created_at DESC);
    CREATE TABLE IF NOT EXISTS replies (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_replies_post ON replies(post_id, created_at);
    CREATE TABLE IF NOT EXISTS hugs (
      post_id TEXT NOT NULL REFERENCES posts(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      PRIMARY KEY (post_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL REFERENCES users(id),
      target_type TEXT NOT NULL CHECK(target_type IN ('post','reply')),
      target_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      UNIQUE(reporter_id, target_type, target_id)
    );
    CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at DESC);
  `);

  function uniqueAlias(locale) {
    const language = locale === 'en' ? 'en' : 'zh';
    const pool = ALIASES[language];
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const base = pool[randomInt(pool.length)];
      const suffix = language === 'zh' ? ` · ${randomInt(10, 100)}` : ` · ${randomInt(10, 100)}`;
      const candidate = base + suffix;
      const exists = db.prepare('SELECT 1 FROM users WHERE alias = ?').get(candidate);
      if (!exists) return candidate;
    }
    return `${language === 'en' ? 'Anonymous friend' : '匿名的同学'} · ${randomInt(1000, 10000)}`;
  }

  function createUser(tokenHash, locale = 'zh') {
    const language = locale === 'en' ? 'en' : 'zh';
    const user = { id: randomUUID(), alias: uniqueAlias(language), tone: randomInt(0, 6), locale: language, role: 'member', createdAt: nowIso() };
    db.prepare('INSERT INTO users (id, token_hash, alias, tone, locale, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(user.id, tokenHash, user.alias, user.tone, user.locale, user.role, user.createdAt);
    return user;
  }

  function findUserByTokenHash(tokenHash) {
    const row = db.prepare('SELECT id, alias, tone, locale, role, created_at AS createdAt FROM users WHERE token_hash = ? AND revoked_at IS NULL').get(tokenHash);
    return row || null;
  }

  function replyRows(postId, viewerId) {
    return db.prepare(`
      SELECT r.id, r.content, r.created_at AS createdAt, r.user_id AS userId, u.alias, u.tone
      FROM replies r JOIN users u ON u.id = r.user_id
      WHERE r.post_id = ? AND r.deleted_at IS NULL
      ORDER BY r.created_at ASC
    `).all(postId).map(row => ({ id: row.id, alias: row.alias, tone: row.tone, content: row.content, createdAt: row.createdAt, isMine: row.userId === viewerId }));
  }

  function listPosts(viewerId) {
    const rows = db.prepare(`
      SELECT p.id, p.mood, p.content, p.created_at AS createdAt, p.user_id AS userId, u.alias, u.tone,
        (SELECT COUNT(*) FROM hugs h WHERE h.post_id = p.id) AS hugCount,
        EXISTS(SELECT 1 FROM hugs h WHERE h.post_id = p.id AND h.user_id = ?) AS huggedByMe
      FROM posts p JOIN users u ON u.id = p.user_id
      WHERE p.deleted_at IS NULL AND p.hidden_at IS NULL
      ORDER BY p.created_at DESC
      LIMIT 200
    `).all(viewerId);
    return rows.map(row => ({ id: row.id, mood: row.mood, alias: row.alias, tone: row.tone, content: row.content, createdAt: row.createdAt, hugCount: Number(row.hugCount), huggedByMe: Boolean(row.huggedByMe), isMine: row.userId === viewerId, replies: replyRows(row.id, viewerId) }));
  }

  function activePost(postId) {
    return db.prepare('SELECT id, user_id AS userId FROM posts WHERE id = ? AND deleted_at IS NULL AND hidden_at IS NULL').get(postId) || null;
  }

  function createPost(userId, mood, content) {
    const id = randomUUID();
    const createdAt = nowIso();
    db.prepare('INSERT INTO posts (id, user_id, mood, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, userId, mood, content, createdAt, createdAt);
    return { id, createdAt };
  }

  function createReply(userId, postId, content) {
    const post = activePost(postId);
    if (!post) return { error: 'not_found' };
    if (post.userId === userId) return { error: 'cannot_reply_to_own' };
    const id = randomUUID();
    const createdAt = nowIso();
    db.prepare('INSERT INTO replies (id, post_id, user_id, content, created_at) VALUES (?, ?, ?, ?, ?)').run(id, postId, userId, content, createdAt);
    return { id, createdAt };
  }

  function addHug(userId, postId) {
    const post = activePost(postId);
    if (!post) return { error: 'not_found' };
    if (post.userId === userId) return { error: 'cannot_hug_own' };
    db.prepare('INSERT OR IGNORE INTO hugs (post_id, user_id, created_at) VALUES (?, ?, ?)').run(postId, userId, nowIso());
    const hugCount = Number(db.prepare('SELECT COUNT(*) AS count FROM hugs WHERE post_id = ?').get(postId).count);
    return { hugCount, huggedByMe: true };
  }

  function deletePost(userId, postId) {
    const result = db.prepare('UPDATE posts SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL').run(nowIso(), nowIso(), postId, userId);
    return result.changes > 0;
  }

  function deleteReply(userId, replyId) {
    const result = db.prepare('UPDATE replies SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL').run(nowIso(), replyId, userId);
    return result.changes > 0;
  }

  function addReport(userId, targetType, targetId, reason, note = '') {
    if (targetType === 'post') {
      const post = activePost(targetId);
      if (!post) return { error: 'not_found' };
      if (post.userId === userId) return { error: 'cannot_report_own' };
    } else {
      const reply = db.prepare('SELECT r.user_id AS userId FROM replies r JOIN posts p ON p.id = r.post_id WHERE r.id = ? AND r.deleted_at IS NULL AND p.deleted_at IS NULL AND p.hidden_at IS NULL').get(targetId);
      if (!reply) return { error: 'not_found' };
      if (reply.userId === userId) return { error: 'cannot_report_own' };
    }
    try {
      db.prepare('INSERT INTO reports (id, reporter_id, target_type, target_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(randomUUID(), userId, targetType, targetId, reason, note, nowIso());
      return { reported: true };
    } catch (error) {
      if (String(error.message || '').includes('UNIQUE')) return { reported: true, alreadyReported: true };
      throw error;
    }
  }

  function listReports() {
    return db.prepare(`
      SELECT r.id, r.target_type AS targetType, r.target_id AS targetId, r.reason, r.note, r.status, r.created_at AS createdAt,
        reporter.alias AS reporterAlias,
        CASE WHEN r.target_type = 'post' THEN p.content ELSE reply.content END AS content,
        CASE WHEN r.target_type = 'post' THEN p.hidden_at ELSE pp.hidden_at END AS hiddenAt
      FROM reports r
      JOIN users reporter ON reporter.id = r.reporter_id
      LEFT JOIN posts p ON r.target_type = 'post' AND p.id = r.target_id
      LEFT JOIN replies reply ON r.target_type = 'reply' AND reply.id = r.target_id
      LEFT JOIN posts pp ON pp.id = reply.post_id
      ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.created_at DESC
      LIMIT 200
    `).all();
  }

  function moderatePost(postId, action) {
    const value = action === 'hide' ? nowIso() : null;
    const result = action === 'hide' || action === 'restore'
      ? db.prepare('UPDATE posts SET hidden_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(value, nowIso(), postId)
      : { changes: 0 };
    return result.changes > 0;
  }

  function close() { db.close(); }
  return { db, createUser, findUserByTokenHash, listPosts, createPost, createReply, addHug, deletePost, deleteReply, addReport, listReports, moderatePost, close };
}
