# 校园睡 · 双语可安装 PWA + 邀请制共享树洞试点

面向大学生和外国留学生的浏览器应用原型：睡眠打卡、睡前提醒、匿名树洞、私密日记、校园睡眠概览，以及中英双语切换。

当前仓库包含两种运行状态：

- **纯静态演示**：只有静态文件服务时，树洞使用本机模拟数据，没有朋友之间的真实互动。
- **邀请制试点版**：运行 `server.mjs` 后，睡眠记录、提醒和私密日记仍只保存在各自设备，树洞的帖子、回信、抱抱和举报则同步到 SQLite 后端，只对持有邀请码的朋友开放。

## 本地启动邀请制试点

需要 Node.js 24 或更高版本，无需安装 npm 依赖。

1. 将 `.env.example` 复制为 `.env`。
2. 修改 `.env` 中的 `PILOT_INVITE_CODES` 与 `PILOT_ADMIN_TOKEN`，换成足够长的随机字符串。
3. 双击 `start.cmd`，或运行：

   ```powershell
   node server.mjs
   ```

4. 打开 `http://localhost:4173/`，进入“树洞”，输入邀请码即可匿名加入。

同一个 `node server.mjs` 同时提供静态 PWA 和 `/api/*` 后端。默认只监听 `127.0.0.1`，仅本机可访问。`data/pilot.sqlite` 保存试点云端数据，已被 `.gitignore` 排除。

可用 PowerShell 生成随机值：

```powershell
node -e "const c=require('node:crypto'); console.log('INVITE='+c.randomBytes(18).toString('base64url')); console.log('ADMIN='+c.randomBytes(32).toString('base64url'))"
```

### 让同一 Wi-Fi 下的朋友临时访问

在 `.env` 中设置 `HOST=0.0.0.0`，启动后查看电脑局域网 IP（如 `192.168.1.20`），朋友访问 `http://192.168.1.20:4173/`，并允许 Windows 防火墙放行 Node。此方式是明文 HTTP，仅适合可信局域网联调；PWA 安装、离线缓存、通知和正式邀请都应使用 HTTPS。

## 小范围公开发布

推荐用 Docker 部署到带持久化磁盘的云主机或容器平台。

### Docker Compose

```bash
cp .env.example .env
# 修改 .env 的邀请码与管理令牌
docker compose up -d --build
```

数据保存在命名卷 `campus-sleep-data`。公网使用需要在容器前配置带 HTTPS 的反向代理（Caddy、Nginx + Let's Encrypt 或云平台负载均衡）。

### 单容器

```bash
docker build -t campus-sleep-pilot .
docker run -d --name campus-sleep-pilot \
  -p 127.0.0.1:4173:4173 \
  -v campus-sleep-data:/app/data \
  -e PILOT_INVITE_CODES='替换为随机邀请码' \
  -e PILOT_ADMIN_TOKEN='替换为随机管理令牌' \
  campus-sleep-pilot
```

仓库附带 `render.yaml`，可在 Render 等支持 Docker 与持久化磁盘的平台部署；`Dockerfile` 也可用于 Railway、Fly.io、国内云容器或自己的 VPS。部署后把 `https://...` 链接和邀请码发给朋友即可。**公开链接必须由你的托管账号或服务器完成最后发布，代码本身不能替你创建公网入口。**

### 环境变量

| 变量 | 必需 | 作用 |
| --- | --- | --- |
| `PILOT_INVITE_CODES` | 是 | 好友加入树洞使用的邀请码；多个邀请码用英文逗号或分号分隔 |
| `PILOT_ADMIN_TOKEN` | 建议 | 查看举报、隐藏/恢复帖子的管理员令牌 |
| `HOST` | 否 | 监听地址；本机默认 `127.0.0.1`，Docker 默认 `0.0.0.0` |
| `PORT` | 否 | 默认 `4173` |
| `PILOT_DB_PATH` | 否 | SQLite 位置，默认 `./data/pilot.sqlite`，容器内 `/app/data/pilot.sqlite` |

## 朋友怎么使用

1. 打开你发出的 HTTPS 链接。
2. Android 在 Chrome / Edge 菜单选择“安装应用 / 添加到主屏幕”；iPhone 用 Safari“分享 → 添加到主屏幕”；电脑使用 Edge / Chrome 安装图标。
3. 进入“树洞”，点击“输入邀请码，加入树洞”，输入邀请码。服务器会生成随机匿名化名，并把不可见 token 保存在当前浏览器。
4. 朋友们发帖、送抱抱、写匿名回信后，其他人点击“刷新”或重新打开页面即可看到。

目前同一邀请码可供多位朋友使用。每位朋友首次兑换时生成一个匿名身份；“退出此设备”只会删除该浏览器里的 token，服务器上的旧匿名身份不会再次登录。不要把邀请码发到公开群或公网。

## 数据与隐私边界

- **上传到共享后端的只有树洞**：随机化名、帖子正文/心情、回信正文、抱抱关系、举报原因与补充说明；不包含真实姓名、学院、年级、睡眠记录或日记。
- **睡眠记录、提醒目标、语言偏好**继续保存在浏览器 `localStorage`。
- **私密日记正文和照片**继续保存在浏览器独立的 IndexedDB，从不上传。
- 设备 token 在客户端只发送给本站 API；服务器数据库仅存 token 的 SHA-256 哈希。邀请码和管理员令牌只从环境变量读取，数据库不保存明文。
- 树洞 API 响应、HTML 和脚本禁止被 Service Worker 缓存；离线时仍可打开应用外壳和使用本机睡眠/日记，树洞同步需要联网。
- 这是小范围试点，不是经过安全审计的生产系统。当前没有邮箱/手机号找回、多设备身份合并、端到端加密、自动内容识别或完整管理后台；管理员隐藏/恢复依赖令牌与受信设备。
- HTTPS 由反向代理或云平台提供。不要在公网使用明文 HTTP 发送邀请码或树洞内容。

## 树洞的审核与限流

受邀用户可以在心事详情里举报帖子或回信。举报不会通知作者，也不会自动公开举报人。管理员可查看举报并隐藏/恢复帖子：

```powershell
$env:PILOT_URL='https://你的试点域名'
$env:PILOT_ADMIN_TOKEN='与服务器一致的管理员令牌'
node pilot-admin.mjs reports
node pilot-admin.mjs hide <帖子ID>
node pilot-admin.mjs restore <帖子ID>
```

API 内置基础限流：加入、发帖、回信、抱抱、举报和管理员查询都有每身份/IP 的时间窗口上限。帖子正文 2–500 字，回信 2–300 字，仅允许六种心情；用户只能删除自己的帖子和回信。

## 双语

首次打开跟随浏览器语言：中文环境显示简体中文，其他语言回退到 English。右上角地球按钮或“提醒设置 → 语言与地区”可随时切换“跟随系统 / 简体中文 / English”，无需刷新并保存在当前设备。界面翻译位于 `i18n.js`；用户写下的树洞内容与私密日记保持原文。

## 其他已有功能

- **今晚**：睡前打卡、我醒了、目标、提醒倒计时和近 7 晚趋势。
- **睡眠记录**：实时打卡、补记、编辑、删除，以及个人四项统计。
- **全校睡眠**：模拟的匿名汇总、年级筛选、分布、学院排行与洞察；试点阶段仍明确标注为演示数据。
- **私密日记**：可选标题/心情/正文、最多 6 张本机压缩图片、阅读、大图、编辑、删除和清空。
- **提醒**：站内预览与浏览器通知；关闭页面后的准点推送仍需后续原生封装或推送服务。

## 测试

```powershell
node --test tests/*.test.mjs
```

测试覆盖匿名用户创建、发帖、真实跨用户回信、抱抱幂等、举报、管理员隐藏/恢复、本人删除权限和软删除。

## 文件

| 文件 | 作用 |
| --- | --- |
| `index.html` / `styles.css` / `app.js` / `i18n.js` | 双语 PWA 前端 |
| `manifest.webmanifest` / `sw.js` / `icons/` | 可安装、离线外壳与图标 |
| `server.mjs` | 静态文件、安全响应头、共享树洞 API 入口 |
| `pilot-store.mjs` | Node 内置 SQLite 数据层 |
| `pilot-server.mjs` | 邀请码、token 鉴权、限流、API 路由 |
| `pilot-admin.mjs` | 举报查看与帖子隐藏/恢复命令行 |
| `tests/pilot.test.mjs` | 后端数据层测试 |
| `Dockerfile` / `docker-compose.yml` / `render.yaml` | 部署配置 |
| `.env.example` | 环境变量模板 |
| `start.cmd` | Windows 本地启动脚本 |
