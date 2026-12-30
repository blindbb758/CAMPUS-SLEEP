#!/usr/bin/env node
/** 校园睡 · zero-dependency static PWA + invite-only shared Tree Hollow API. */
import http from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createPilotStore } from './pilot-store.mjs';
import { handlePilotApiFactory } from './pilot-server.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(root, '.env')); }
catch (error) { if (!error || error.code !== 'ENOENT') console.warn('无法读取 .env，继续使用系统环境变量。'); }
const args = process.argv.slice(2);
const portIndex = args.indexOf('--port');
const port = Number(portIndex >= 0 ? args[portIndex + 1] : (process.env.PORT || 4173));
const host = process.env.HOST || '127.0.0.1';
const shouldOpen = !args.includes('--no-open') && ['127.0.0.1', 'localhost', '::1'].includes(host);
const dbPath = process.env.PILOT_DB_PATH || path.join(root, 'data', 'pilot.sqlite');
mkdirSync(path.dirname(dbPath), { recursive: true });

const inviteCodes = String(process.env.PILOT_INVITE_CODES || '').split(/[;,]/).map(value => value.trim()).filter(Boolean);
const adminToken = String(process.env.PILOT_ADMIN_TOKEN || '').trim();
const store = createPilotStore(dbPath);
const pilotApi = handlePilotApiFactory({ store, inviteCodes, adminToken });

const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8'
};
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
};

const server = http.createServer(async (req, res) => {
  try {
    if (await pilotApi(req, res)) return;
    if (!['GET', 'HEAD'].includes(req.method || '')) { res.writeHead(405, { Allow: 'GET, HEAD', ...securityHeaders }); res.end('Method Not Allowed'); return; }
    const url = new URL(req.url || '/', 'http://localhost');
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch (_) { res.writeHead(400, securityHeaders); res.end('Bad Request'); return; }
    if (pathname === '/') pathname = '/index.html';
    const segments = pathname.split('/').filter(Boolean);
    if (segments.some(segment => segment.startsWith('.')) || segments[0] === 'data' || segments[0] === 'node_modules') { res.writeHead(403, securityHeaders); res.end('Forbidden'); return; }
    const resolved = path.resolve(root, `.${pathname}`);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) { res.writeHead(403, securityHeaders); res.end('Forbidden'); return; }
    const info = await stat(resolved);
    if (!info.isFile()) { res.writeHead(404, securityHeaders); res.end('Not Found'); return; }
    const body = await readFile(resolved);
    res.writeHead(200, {
      'Content-Type': mime[path.extname(resolved).toLowerCase()] || 'application/octet-stream', 'Content-Length': body.length, 'Cache-Control': 'no-cache',
      'Service-Worker-Allowed': '/', ...securityHeaders
    });
    if (req.method === 'HEAD') res.end(); else res.end(body);
  } catch (error) {
    if (error && error.code === 'ENOENT') { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...securityHeaders }); res.end('Not Found'); }
    else { console.error(error); res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', ...securityHeaders }); res.end('Internal Server Error'); }
  }
});

server.on('error', error => {
  if (error.code === 'EADDRINUSE') console.error(`端口 ${port} 已被占用，请关闭占用它的程序，或运行：node server.mjs --port 4174`);
  else console.error(error);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  const displayHost = ['0.0.0.0', '::'].includes(host) ? 'localhost' : host;
  const url = `http://${displayHost}:${port}/`;
  console.log(`\n  校园睡试点服务已启动：${url}`);
  console.log(`  邀请制共享树洞：${inviteCodes.length ? `已配置 ${inviteCodes.length} 个邀请码` : '未配置（请设置 PILOT_INVITE_CODES）'}`);
  console.log(`  管理接口：${adminToken ? '已配置' : '未配置（请设置 PILOT_ADMIN_TOKEN）'}`);
  console.log('  按 Ctrl+C 停止服务。\n');
  if (shouldOpen) {
    try {
      if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
      else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
      else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    } catch (_) { /* URL is printed above for manual opening. */ }
  }
});

function shutdown() { server.close(() => { try { store.close(); } catch (_) { /* noop */ } process.exit(0); }); setTimeout(() => process.exit(1), 2500).unref(); }
process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
