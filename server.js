'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');

const TEXT_EXT = new Set(['.md', '.markdown', '.mdown', '.mkd', '.mkdn', '.mdx', '.txt']);
const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.bmp', '.ico', '.avif']);
const SHEET_EXT = new Set(['.csv', '.tsv', '.xlsx', '.xls']);
const MAX_TEXT = 8 * 1024 * 1024;
const MAX_BODY = 16 * 1024 * 1024;
const MAX_SHEET = 32 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
};

function normalizePath(p) {
  if (typeof p !== 'string') return null;
  p = p.trim();
  if (!p) return null;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) p = path.join(os.homedir(), p.slice(2));
  if (!path.isAbsolute(p)) p = path.resolve(process.cwd(), p);
  return path.normalize(p);
}

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function apiFileGet(req, res, url) {
  const p = normalizePath(url.searchParams.get('path'));
  if (!p) return sendJSON(res, 400, { ok: false, error: 'badpath', message: '缺少有效的文件路径' });
  const ext = path.extname(p).toLowerCase();
  if (!TEXT_EXT.has(ext)) {
    return sendJSON(res, 415, { ok: false, error: 'badtype', message: '仅支持打开 Markdown / 文本文件（.md .markdown .txt 等）' });
  }
  let stat;
  try {
    stat = await fsp.stat(p);
  } catch {
    return sendJSON(res, 404, { ok: false, error: 'notfound', message: `找不到文件：${p}` });
  }
  if (!stat.isFile()) return sendJSON(res, 404, { ok: false, error: 'notfound', message: `不是普通文件：${p}` });
  if (stat.size > MAX_TEXT) return sendJSON(res, 413, { ok: false, error: 'toobig', message: '文件过大（超过 8 MB）' });
  const content = await fsp.readFile(p, 'utf8');
  sendJSON(res, 200, {
    ok: true,
    path: p,
    name: path.basename(p),
    dir: path.dirname(p),
    content,
    mtime: stat.mtimeMs,
    size: stat.size
  });
}

async function apiFilePut(req, res) {
  let data;
  try {
    data = JSON.parse(await readBody(req));
  } catch {
    return sendJSON(res, 400, { ok: false, error: 'badbody', message: '请求体不是合法 JSON' });
  }
  const p = normalizePath(data.path);
  if (!p) return sendJSON(res, 400, { ok: false, error: 'badpath', message: '缺少有效的文件路径' });
  const ext = path.extname(p).toLowerCase();
  if (!TEXT_EXT.has(ext)) {
    return sendJSON(res, 415, { ok: false, error: 'badtype', message: '仅允许保存为 Markdown / 文本文件' });
  }
  if (typeof data.content !== 'string') return sendJSON(res, 400, { ok: false, error: 'badbody', message: 'content 必须是字符串' });
  if (Buffer.byteLength(data.content) > MAX_TEXT) return sendJSON(res, 413, { ok: false, error: 'toobig', message: '内容过大（超过 8 MB）' });

  let existing = null;
  try {
    existing = await fsp.stat(p);
  } catch { /* new file */ }

  if (existing && typeof data.baseMtime === 'number' && Math.abs(existing.mtimeMs - data.baseMtime) > 1500) {
    return sendJSON(res, 409, { ok: false, error: 'conflict', message: '文件在磁盘上已被其他程序修改', mtime: existing.mtimeMs });
  }
  if (existing && existing.isDirectory()) {
    return sendJSON(res, 409, { ok: false, error: 'isdir', message: '目标路径是一个目录' });
  }

  const dir = path.dirname(p);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(p)}.xpmd-${process.pid}-${Date.now()}.tmp`);
  await fsp.writeFile(tmp, data.content, 'utf8');
  await fsp.rename(tmp, p);
  const stat = await fsp.stat(p);
  sendJSON(res, 200, { ok: true, path: p, mtime: stat.mtimeMs, size: stat.size });
}

async function apiList(res, url) {
  const extSet = url.searchParams.get('kind') === 'sheet' ? SHEET_EXT : TEXT_EXT;
  let dir = normalizePath(url.searchParams.get('dir') || os.homedir());
  if (!dir) dir = os.homedir();
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return sendJSON(res, 404, { ok: false, error: 'notfound', message: `无法读取目录：${dir}` });
  }
  const dirs = [];
  const files = [];
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) dirs.push({ name: e.name, type: 'dir', path: full });
    else if (e.isFile() && extSet.has(path.extname(e.name).toLowerCase())) files.push({ name: e.name, type: 'file', path: full });
    if (dirs.length + files.length >= 800) break;
  }
  const cmp = (a, b) => a.name.localeCompare(b.name, 'zh-CN');
  dirs.sort(cmp);
  files.sort(cmp);
  const parent = path.dirname(dir);
  sendJSON(res, 200, {
    ok: true,
    dir,
    parent: parent !== dir ? parent : null,
    entries: [...dirs, ...files]
  });
}

async function apiRaw(res, url) {
  const p = normalizePath(url.searchParams.get('path'));
  if (!p) return sendJSON(res, 400, { ok: false, error: 'badpath', message: '缺少路径' });
  const ext = path.extname(p).toLowerCase();
  if (!IMG_EXT.has(ext)) return sendJSON(res, 415, { ok: false, error: 'badtype', message: '仅支持图片资源' });
  let stat;
  try {
    stat = await fsp.stat(p);
  } catch {
    return sendJSON(res, 404, { ok: false, error: 'notfound', message: '图片不存在' });
  }
  if (!stat.isFile() || stat.size > 32 * 1024 * 1024) return sendJSON(res, 404, { ok: false, error: 'notfound', message: '图片不可用' });
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  });
  fs.createReadStream(p).pipe(res);
}

async function apiSheetGet(req, res, url) {
  const p = normalizePath(url.searchParams.get('path'));
  if (!p) return sendJSON(res, 400, { ok: false, error: 'badpath', message: '缺少有效的文件路径' });
  const ext = path.extname(p).toLowerCase();
  if (!SHEET_EXT.has(ext)) {
    return sendJSON(res, 415, { ok: false, error: 'badtype', message: '仅支持打开表格文件（.csv .tsv .xlsx .xls）' });
  }
  let stat;
  try {
    stat = await fsp.stat(p);
  } catch {
    return sendJSON(res, 404, { ok: false, error: 'notfound', message: `找不到文件：${p}` });
  }
  if (!stat.isFile()) return sendJSON(res, 404, { ok: false, error: 'notfound', message: `不是普通文件：${p}` });
  if (stat.size > MAX_SHEET) return sendJSON(res, 413, { ok: false, error: 'toobig', message: '文件过大（超过 32 MB）' });
  const buf = await fsp.readFile(p);
  sendJSON(res, 200, {
    ok: true,
    path: p,
    name: path.basename(p),
    dir: path.dirname(p),
    ext,
    base64: buf.toString('base64'),
    mtime: stat.mtimeMs,
    size: stat.size
  });
}

async function apiSheetPut(req, res) {
  let data;
  try {
    data = JSON.parse(await readBody(req, MAX_SHEET * 2));
  } catch {
    return sendJSON(res, 400, { ok: false, error: 'badbody', message: '请求体不是合法 JSON' });
  }
  const p = normalizePath(data.path);
  if (!p) return sendJSON(res, 400, { ok: false, error: 'badpath', message: '缺少有效的文件路径' });
  const ext = path.extname(p).toLowerCase();
  if (!SHEET_EXT.has(ext)) {
    return sendJSON(res, 415, { ok: false, error: 'badtype', message: '仅允许保存为表格文件（.csv .tsv .xlsx .xls）' });
  }
  if (typeof data.base64 !== 'string') return sendJSON(res, 400, { ok: false, error: 'badbody', message: 'base64 必须是字符串' });
  const buf = Buffer.from(data.base64, 'base64');
  if (buf.length > MAX_SHEET) return sendJSON(res, 413, { ok: false, error: 'toobig', message: '内容过大（超过 32 MB）' });

  let existing = null;
  try {
    existing = await fsp.stat(p);
  } catch { /* new file */ }
  if (existing && typeof data.baseMtime === 'number' && Math.abs(existing.mtimeMs - data.baseMtime) > 1500) {
    return sendJSON(res, 409, { ok: false, error: 'conflict', message: '文件在磁盘上已被其他程序修改', mtime: existing.mtimeMs });
  }
  if (existing && existing.isDirectory()) {
    return sendJSON(res, 409, { ok: false, error: 'isdir', message: '目标路径是一个目录' });
  }
  const dir = path.dirname(p);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(p)}.xpsheet-${process.pid}-${Date.now()}.tmp`);
  await fsp.writeFile(tmp, buf);
  await fsp.rename(tmp, p);
  const stat = await fsp.stat(p);
  sendJSON(res, 200, { ok: true, path: p, mtime: stat.mtimeMs, size: stat.size });
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
    res.writeHead(403); return res.end('Forbidden');
  }
  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const ext = path.extname(filePath).toLowerCase();
  const isVendor = rel.startsWith('/vendor/');
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': isVendor ? 'public, max-age=86400' : 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath).pipe(res);
  return true;
}

async function serveShell(req, res, shell, base) {
  const filePath = path.join(PUBLIC_DIR, shell);
  let html;
  try {
    html = await fsp.readFile(filePath, 'utf8');
  } catch {
    return false;
  }
  // 静态注入 base：预加载扫描器在脚本执行前就会解析相对资源 URL
  html = html.replace('<head>', '<head>\n<base href="' + base + '">');
  const buf = Buffer.from(html, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  });
  if (req.method === 'HEAD') return res.end();
  res.end(buf);
  return true;
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400); return res.end('Bad Request');
  }
  const pathname = url.pathname;

  try {
    if (pathname.startsWith('/api/')) {
      if (pathname === '/api/file' && req.method === 'GET') return await apiFileGet(req, res, url);
      if (pathname === '/api/file' && (req.method === 'PUT' || req.method === 'POST')) return await apiFilePut(req, res);
      if (pathname === '/api/list' && req.method === 'GET') return await apiList(res, url);
      if (pathname === '/api/raw' && req.method === 'GET') return await apiRaw(res, url);
      if (pathname === '/api/sheet' && req.method === 'GET') return await apiSheetGet(req, res, url);
      if (pathname === '/api/sheet' && (req.method === 'PUT' || req.method === 'POST')) return await apiSheetPut(req, res);
      if (pathname === '/api/meta' && req.method === 'GET') {
        return sendJSON(res, 200, { ok: true, home: os.homedir(), cwd: process.cwd(), platform: process.platform, sep: path.sep });
      }
      return sendJSON(res, 404, { ok: false, error: 'notfound', message: '未知 API' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405); return res.end('Method Not Allowed');
    }

    if (await serveStatic(req, res, pathname)) return;

    // SPA: /sheets/{path}.csv|xlsx serves the sheets shell; /sheets/{path}.md、/md/{path} and others serve the docs shell
    if (pathname.startsWith('/sheets/') && SHEET_EXT.has(path.extname(pathname).toLowerCase())) {
      if (await serveShell(req, res, '/sheets/index.html', '/sheets/')) return;
      res.writeHead(500); return res.end('sheets index.html missing');
    }
    if (pathname.startsWith('/sheets/') && pathname.toLowerCase().endsWith('.md')) {
      const servedMd = await serveShell(req, res, '/index.html', '/');
      if (servedMd) return;
    }
    const served = await serveShell(req, res, '/index.html', '/');
    if (!served) { res.writeHead(500); res.end('index.html missing'); }
  } catch (err) {
    if (!res.headersSent) sendJSON(res, 500, { ok: false, error: 'internal', message: String(err && err.message || err) });
    else res.end();
  }
});

server.on('clientError', (err, socket) => {
  // 请求行含未编码的非 ASCII 字符时 llhttp 直接拒收，浏览器不会触发
  if (socket.writable) {
    socket.end('HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\nURL 含非法字符：请先对路径 percent-encode（浏览器地址栏会自动处理）');
  } else {
    socket.destroy();
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用（${HOST}:${PORT}）。`);
    console.error(`  · 可能已有一个「文」在运行，直接打开 http://${HOST}:${PORT}/ 即可；`);
    console.error('  · 或停止占用该端口的进程后重试；');
    console.error(`  · 或换一个端口启动：PORT=8899 npm start`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  console.log(`文 · 本地 Markdown 阅读器已启动:`);
  console.log(`  本机:   http://${HOST}:${PORT}/`);
  console.log(`  打开文档: http://${HOST}:${PORT}/md/Users/you/notes/README.md`);
  console.log(`  打开表格: http://${HOST}:${PORT}/sheets/Users/you/data/sales.csv`);
  console.log(`  线上映射: https://md.msqt.fun/md/{本地文件绝对路径}  → 反代到本服务即可`);
});