#!/usr/bin/env node
/** Small moderation CLI for the shared Tree Hollow pilot. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
try { process.loadEnvFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '.env')); } catch (_) { /* remote usage can pass variables explicitly */ }
const args = process.argv.slice(2);
const baseUrl = String(process.env.PILOT_URL || `http://localhost:${process.env.PORT || 4173}`).replace(/\/$/, '');
const token = String(process.env.PILOT_ADMIN_TOKEN || '');

function usage() {
  console.log(`用法 / Usage:
  PILOT_URL=https://your-pilot.example PILOT_ADMIN_TOKEN=... node pilot-admin.mjs reports
  PILOT_URL=https://your-pilot.example PILOT_ADMIN_TOKEN=... node pilot-admin.mjs hide <postId>
  PILOT_URL=https://your-pilot.example PILOT_ADMIN_TOKEN=... node pilot-admin.mjs restore <postId>`);
}
if (!baseUrl || !token || !args.length) { usage(); process.exit(1); }

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers: { 'x-admin-token': token, 'content-type': 'application/json', ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${response.status} ${data.error || 'request_failed'}`);
  return data;
}

try {
  const command = args[0];
  if (command === 'reports') {
    const { reports } = await request('/api/admin/reports');
    if (!reports.length) console.log('没有举报记录。');
    for (const report of reports) {
      console.log(`\n[${report.status}] ${report.targetType} ${report.targetId} · ${report.reason} · ${report.createdAt}`);
      console.log(`举报人匿名代号: ${report.reporterAlias}`);
      console.log(`内容: ${report.content || '(已不存在)'}`);
      if (report.note) console.log(`补充: ${report.note}`);
    }
  } else if (command === 'hide' || command === 'restore') {
    if (!args[1]) { usage(); process.exit(1); }
    await request(`/api/admin/posts/${encodeURIComponent(args[1])}/moderate`, { method: 'POST', body: JSON.stringify({ action: command }) });
    console.log(command === 'hide' ? '帖子已隐藏。' : '帖子已恢复显示。');
  } else { usage(); process.exit(1); }
} catch (error) { console.error('操作失败:', error.message); process.exit(1); }
